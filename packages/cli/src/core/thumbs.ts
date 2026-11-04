import { safeOutputFile } from "./files.js";

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { imageSize, localCoverFile } from "./cover.js";
import type { Site } from "./site.js";

export const CARD_WIDTH = 240;
export const TILE_WIDTH = 320;

const RETINA = 2;
const QUALITY = 78;
const BATCH = 8;
const FETCH_TIMEOUT_MS = 30_000;
const TAGGED_IMG = /<img\b[^>]*\sdata-thumb="(\d+)"[^>]*>/g;
const MARKER = /\sdata-thumb="\d+"/;
const SRC = /\ssrc="([^"]*)"/;

export function thumbAttr(displayWidth: number): string {
  return `data-thumb="${displayWidth}"`;
}

export function stripThumbAttrs(html: string): string {
  return html.replace(/\sdata-thumb="\d+"/g, "");
}

interface Job {
  src: string;
  display: number;
}

interface Thumb {
  url: string;
  width: number;
  height: number;
}

export interface ThumbResult {
  pages: Map<string, string>;
  files: string[];
  warnings: string[];
  pending: { path: string; bytes: Buffer }[];
}

function sha(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function unescapeAttr(value: string): string {
  return value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

function writeFile(file: string, bytes: Buffer): void {
  safeOutputFile(file);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

async function fetchOnce(url: string, cached: string): Promise<Buffer> {
  if (existsSync(cached)) return readFileSync(cached);
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  writeFile(cached, bytes);
  return bytes;
}

async function readSource(site: Site, src: string, cache: string): Promise<Buffer> {
  if (/^https?:\/\//.test(src)) return fetchOnce(src, join(cache, "originals", sha(src)));
  const file = localCoverFile(site, src);
  if (file === "" || !existsSync(file)) throw new Error("not a file under static/ and not a remote URL");
  return readFileSync(file);
}

async function encodeWebp(bytes: Buffer, width: number, cached: string): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  const webp = await sharp(bytes).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: QUALITY }).toBuffer();
  writeFile(cached, webp);
  return webp;
}

async function makeThumb(site: Site, job: Job, cache: string, thumbDir: string, pending?: { path: string; bytes: Buffer }[]): Promise<Thumb> {
  const bytes = await readSource(site, job.src, cache);
  const name = `${sha(bytes).slice(0, 16)}-${job.display * RETINA}.webp`;
  const cached = join(cache, "thumbs", name);
  const webp = existsSync(cached) ? readFileSync(cached) : await encodeWebp(bytes, job.display * RETINA, cached);
  const size = imageSize(webp);
  if (!size) throw new Error("encoded thumbnail is not a readable WebP");
  if (pending) pending.push({ path: join(thumbDir, name), bytes: webp });
  else writeFile(join(thumbDir, name), webp);
  const base = site.config.basePath;
  return { url: `${base}/thumbs/${name}`, ...size };
}

function withAttr(tag: string, name: string, value: number): string {
  const bare = tag.replace(new RegExp(`\\s${name}="[^"]*"`), "");
  return bare.replace(/\s*\/?>$/, ` ${name}="${value}">`);
}

function rewriteTag(tag: string, thumb: Thumb | undefined): string {
  const plain = tag.replace(MARKER, "");
  if (!thumb) return plain;
  return withAttr(withAttr(plain.replace(SRC, ` src="${thumb.url}"`), "width", thumb.width), "height", thumb.height);
}

function jobKey(job: Job): string {
  return `${job.display}|${job.src}`;
}

function tagJob(tag: string, display: string): Job {
  return { src: unescapeAttr(SRC.exec(tag)?.[1] ?? ""), display: Number(display) };
}

function collectJobs(pages: Map<string, string>): Job[] {
  const jobs = new Map<string, Job>();
  for (const html of pages.values()) {
    for (const [tag, display] of html.matchAll(TAGGED_IMG)) {
      const job = tagJob(tag, display ?? "");
      if (job.src !== "") jobs.set(jobKey(job), job);
    }
  }
  return [...jobs.values()];
}

async function runJob(site: Site, job: Job, cache: string, thumbDir: string, done: Map<string, Thumb>, warnings: string[], pending?: { path: string; bytes: Buffer }[]): Promise<void> {
  try {
    done.set(jobKey(job), await makeThumb(site, job, cache, thumbDir, pending));
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    warnings.push(`THUMB ${job.src}: ${why}; serving the original`);
  }
}

function ensureCache(cache: string): void {
  mkdirSync(cache, { recursive: true });
  const ignore = join(cache, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "*\n");
}

export async function thumbnailPages(site: Site, pages: Map<string, string>, outDir: string, deferWrites = false): Promise<ThumbResult> {
  const jobs = collectJobs(pages);
  const done = new Map<string, Thumb>();
  const warnings: string[] = [];
  const pending: { path: string; bytes: Buffer }[] = [];
  const cache = join(site.root, ".cache");
  const thumbDir = join(outDir, site.config.basePath, "thumbs");
  if (jobs.length > 0) ensureCache(cache);
  for (let at = 0; at < jobs.length; at += BATCH) {
    await Promise.all(jobs.slice(at, at + BATCH).map((job) => runJob(site, job, cache, thumbDir, done, warnings, deferWrites ? pending : undefined)));
  }
  const out = new Map<string, string>();
  for (const [path, html] of pages) {
    out.set(path, html.replace(TAGGED_IMG, (tag, display: string) => rewriteTag(tag, done.get(jobKey(tagJob(tag, display))))));
  }
  const files = [...new Set([...done.values()].map((thumb) => join(thumbDir, thumb.url.split("/").pop() ?? "")))];
  return { pages: out, files, warnings, pending };
}
