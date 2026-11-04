// IndexNow: tell Bing, Yandex, Seznam, Naver and other participating engines which blog URLs
// changed, straight after a deploy. Google does not use IndexNow; it reads the sitemap.
// The key file lives in the blog's static/ folder, so it is served under the blog path and
// only URLs under that path can be submitted with it.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BlogConfig } from "./types.js";
import { stateDir } from "./state.js";

export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
const KEY_FILE = /^([a-f0-9]{32})\.txt$/;

export function findKey(root: string): string | null {
  const dir = join(root, "static");
  if (!existsSync(dir)) return null;
  for (const name of readdirSync(dir).sort()) {
    const match = KEY_FILE.exec(name);
    if (match && readFileSync(join(dir, name), "utf8").trim() === match[1]) return match[1]!;
  }
  return null;
}

export function createKey(root: string): { key: string; file: string; created: boolean } {
  const existing = findKey(root);
  if (existing) return { key: existing, file: join(root, "static", `${existing}.txt`), created: false };
  const key = randomUUID().replace(/-/g, ""), dir = join(root, "static");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${key}.txt`), key);
  return { key, file: join(dir, `${key}.txt`), created: true };
}

export function keyLocation(config: BlogConfig, key: string): string {
  return `${config.origin}${config.basePath}/${key}.txt`;
}

// Tests and staging can read the live files from another origin while submitting real URLs.
function fetchUrl(url: string, config: BlogConfig): string {
  const override = process.env.BLOGDAWG_FETCH_ORIGIN;
  return override && url.startsWith(config.origin) ? `${override.replace(/\/+$/, "")}${url.slice(config.origin.length)}` : url;
}

async function getText(url: string, config: BlogConfig): Promise<{ status: number; text: string }> {
  try {
    const response = await fetch(fetchUrl(url, config), { redirect: "follow", signal: AbortSignal.timeout(20000), headers: { "User-Agent": "BlogDawg-IndexNow/1" } });
    return { status: response.status, text: await response.text() };
  } catch (error) {
    return { status: 0, text: error instanceof Error ? error.message : String(error) };
  }
}

export async function keyIsLive(config: BlogConfig, key: string): Promise<{ ok: boolean; status: number; url: string }> {
  const url = keyLocation(config, key), got = await getText(url, config);
  return { ok: got.status === 200 && got.text.trim() === key, status: got.status, url };
}

export interface SitemapEntry { url: string; lastmod: string }

function tags(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map(match => match[1]!.trim().replace(/&amp;/g, "&"));
}

export async function liveSitemap(config: BlogConfig): Promise<{ entries: SitemapEntry[]; fetched: string[]; errors: string[] }> {
  const start = `${config.origin}${config.basePath}/sitemap.xml`, host = new URL(config.origin).host;
  const queue = [start], fetched: string[] = [], errors: string[] = [], entries = new Map<string, string>();
  while (queue.length && fetched.length < 60) {
    const url = queue.shift()!;
    const got = await getText(url, config);
    fetched.push(url);
    if (got.status !== 200) { errors.push(`${url} returned ${got.status || got.text}`); continue; }
    if (/<sitemapindex[\s>]/.test(got.text)) {
      for (const loc of tags(got.text, "loc")) if (new URL(loc, url).host === host && !fetched.includes(loc)) queue.push(loc);
      continue;
    }
    for (const block of got.text.match(/<url>[\s\S]*?<\/url>/g) ?? []) {
      const loc = tags(block, "loc")[0];
      if (loc) entries.set(loc, tags(block, "lastmod")[0] ?? "");
    }
  }
  return { entries: [...entries].map(([url, lastmod]) => ({ url, lastmod })), fetched, errors };
}

export function inScope(config: BlogConfig, url: string): boolean {
  try {
    const parsed = new URL(url), origin = new URL(config.origin);
    return parsed.host === origin.host && (parsed.pathname === config.basePath || parsed.pathname.startsWith(`${config.basePath}/`));
  } catch { return false; }
}

interface State { submitted: Record<string, string> }

export function statePath(root: string): string {
  return join(stateDir(root), "indexnow.json");
}

export function readState(root: string): State {
  try { return JSON.parse(readFileSync(statePath(root), "utf8")) as State; } catch { return { submitted: {} }; }
}

export function writeState(root: string, state: State): void {
  mkdirSync(stateDir(root), { recursive: true });
  writeFileSync(statePath(root), `${JSON.stringify(state, null, 2)}\n`);
}

export function changedUrls(entries: SitemapEntry[], state: State, all: boolean): { changed: string[]; removed: string[] } {
  const live = new Map(entries.map(entry => [entry.url, entry.lastmod]));
  const changed = entries.filter(entry => all || state.submitted[entry.url] === undefined || state.submitted[entry.url] !== entry.lastmod).map(entry => entry.url);
  const removed = Object.keys(state.submitted).filter(url => !live.has(url));
  return { changed, removed };
}

const MEANING: Record<number, string> = {
  200: "accepted", 202: "received; the engine is still validating the key", 400: "bad request", 403: "key not valid: the key file is missing or does not match",
  422: "URLs do not belong to this host or the key does not match the protocol", 429: "too many requests; try later",
};

export async function submit(config: BlogConfig, key: string, urls: string[]): Promise<{ status: number; meaning: string; count: number }[]> {
  const endpoint = process.env.BLOGDAWG_INDEXNOW_ENDPOINT || INDEXNOW_ENDPOINT, results = [];
  for (let start = 0; start < urls.length; start += 10000) {
    const batch = urls.slice(start, start + 10000);
    let status = 0, meaning = "";
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" }, signal: AbortSignal.timeout(30000),
        body: JSON.stringify({ host: new URL(config.origin).host, key, keyLocation: keyLocation(config, key), urlList: batch }),
      });
      status = response.status;
      meaning = MEANING[status] ?? `unexpected response ${(await response.text()).slice(0, 200)}`;
    } catch (error) {
      meaning = error instanceof Error ? error.message : String(error);
    }
    results.push({ status, meaning, count: batch.length });
  }
  return results;
}
