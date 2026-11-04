// autopilot.json: what the autopilot writes about, for whom, in what voice, and how it decides
// to publish. Everything else (topics, research, drafts, checks) is derived from the site's own
// data on each run. The profile below is the compact picture of the site every prompt gets.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readConfigText, writeConfigText } from "./files.js";
import { jsonPrompt, type Usage, type Writer } from "./ai-models.js";
import { inferBriefPrompt } from "./autopilot-prompts.js";
import type { Site } from "./site.js";
import { canonicalPath, pagePath } from "./urls.js";

export interface AutopilotConfig {
  version: 1;
  audience: string;
  offer: string;
  offerUrl: string;
  voice: string;
  avoid: string[];
  publish: "auto" | "draft";
  postsPerRun: number;
  maxPostsPerWeek: number;
  minWords: number;
  writer: string;
  images: boolean;
  imageStyle: string;
  excludeDomains: string[];
  researchSeeds: string[];
  howMade: string;
  voiceSample: string;
}

export const DEFAULT_VOICE = "Plain, specific and confident. Short sentences, concrete examples, numbers with their source. Write like a practitioner explaining to a peer: no hype, no filler, one caveat where it matters.";
export const DEFAULT_IMAGE_STYLE = "Editorial photograph, natural light, a real-world scene that shows the subject in use; calm composition with space around the subject; no text, no logos, no screens with readable words.";
export const DEFAULT_HOW_MADE = "Researched from {sources} sources{data}, with every figure checked against its source.";

const KEYS = ["version", "audience", "offer", "offerUrl", "voice", "avoid", "publish", "postsPerRun", "maxPostsPerWeek", "minWords", "writer", "images", "imageStyle", "excludeDomains", "researchSeeds", "howMade", "voiceSample"];

function fail(message: string): never { throw new Error(`autopilot.json: ${message}`); }
function text(raw: Record<string, unknown>, key: string, limit: number, fallback: string): string {
  const value = raw[key];
  if (value === undefined) return fallback;
  if (typeof value !== "string" || value.length > limit) fail(`${key} must be a string of at most ${limit} characters.`);
  return value.trim();
}
function texts(raw: Record<string, unknown>, key: string, count: number, limit: number): string[] {
  const value = raw[key];
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > count || value.some(item => typeof item !== "string" || item.length > limit || !item.trim())) fail(`${key} must be an array of at most ${count} nonempty strings.`);
  return (value as string[]).map(item => item.trim());
}
function whole(raw: Record<string, unknown>, key: string, min: number, max: number, fallback: number): number {
  const value = raw[key];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) fail(`${key} must be a whole number from ${min} to ${max}.`);
  return value;
}

export function validateAutopilot(value: unknown): AutopilotConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("must be a JSON object.");
  const raw = value as Record<string, unknown>;
  for (const key of Object.keys(raw)) if (!KEYS.includes(key)) fail(`unknown field ${key}.`);
  if (raw.version !== 1) fail("version must be 1.");
  const publish = text(raw, "publish", 10, "auto");
  if (publish !== "auto" && publish !== "draft") fail("publish must be auto or draft.");
  if (raw.images !== undefined && typeof raw.images !== "boolean") fail("images must be true or false.");
  const offerUrl = text(raw, "offerUrl", 500, "");
  if (offerUrl && !/^(\/|https?:\/\/)/.test(offerUrl)) fail("offerUrl must be a site path (/pricing) or an http(s) URL.");
  const excludeDomains = texts(raw, "excludeDomains", 100, 200);
  if (excludeDomains.some(domain => !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain))) fail("excludeDomains are bare domains like example.com.");
  return {
    version: 1,
    audience: text(raw, "audience", 1000, ""),
    offer: text(raw, "offer", 1000, ""),
    offerUrl,
    voice: text(raw, "voice", 2000, DEFAULT_VOICE) || DEFAULT_VOICE,
    avoid: texts(raw, "avoid", 50, 300),
    publish,
    postsPerRun: whole(raw, "postsPerRun", 1, 20, 1),
    maxPostsPerWeek: whole(raw, "maxPostsPerWeek", 1, 50, 3),
    minWords: whole(raw, "minWords", 300, 5000, 900),
    writer: text(raw, "writer", 200, "auto") || "auto",
    images: raw.images === undefined ? true : raw.images as boolean,
    imageStyle: text(raw, "imageStyle", 1000, DEFAULT_IMAGE_STYLE) || DEFAULT_IMAGE_STYLE,
    excludeDomains,
    researchSeeds: texts(raw, "researchSeeds", 30, 300),
    howMade: text(raw, "howMade", 500, DEFAULT_HOW_MADE) || DEFAULT_HOW_MADE,
    voiceSample: text(raw, "voiceSample", 255, ""),
  };
}

export function autopilotFile(root: string): string { return join(root, "autopilot.json"); }

export function readAutopilot(root: string): AutopilotConfig {
  const source = readConfigText(autopilotFile(root));
  if (source === undefined) fail("missing; run blogdawg autopilot init first.");
  let raw: unknown;
  try { raw = JSON.parse(source); } catch { fail("cannot parse JSON."); }
  return validateAutopilot(raw);
}

export function writeAutopilot(root: string, config: AutopilotConfig): void {
  writeConfigText(autopilotFile(root), `${JSON.stringify(validateAutopilot(config), null, 2)}\n`);
}

export function seedAutopilot(site: Site): AutopilotConfig {
  const offerLink = site.config.navLinks.find(link => link.href.startsWith("/") && !link.href.startsWith(site.config.basePath || "/blog"));
  return validateAutopilot({
    version: 1,
    audience: `Readers of ${site.config.siteName}: ${site.config.description}`.slice(0, 1000),
    offer: `${site.config.siteName}${site.config.description ? ` — ${site.config.description}` : ""}`.slice(0, 1000),
    offerUrl: offerLink?.href ?? "",
  });
}

// ---------------------------------------------------------------- site profile

export interface LinkTarget { path: string; title: string; kind: "post" | "hub" | "page" }
export interface DatasetSummary { file: string; rows: number; fields: string[]; sample: string; bytes: number }
export interface SiteProfile {
  name: string; description: string; origin: string; basePath: string; domain: string;
  audience: string; offer: string; offerUrl: string; voice: string; avoid: string[];
  hubs: { key: string; name: string; blurb: string }[];
  posts: { slug: string; title: string; description: string; path: string; date: string }[];
  links: LinkTarget[];
  datasets: DatasetSummary[];
}

function datasetSummaries(root: string): DatasetSummary[] {
  const dir = join(root, "content", "data");
  if (!existsSync(dir)) return [];
  const out: DatasetSummary[] = [];
  for (const name of readdirSync(dir).filter(file => file.endsWith(".json")).sort()) {
    const file = join(dir, name);
    try {
      const bytes = statSync(file).size;
      if (bytes > 20 * 1024 * 1024) continue;
      const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
      const rows = Array.isArray(parsed) ? parsed : Array.isArray((parsed as Record<string, unknown>)?.rows) ? (parsed as { rows: unknown[] }).rows : [];
      const fields = [...new Set(rows.slice(0, 50).flatMap(row => row && typeof row === "object" ? Object.keys(row as object) : []))].slice(0, 40);
      out.push({ file: `content/data/${name}`, rows: rows.length, fields, sample: JSON.stringify(rows.slice(0, 2)).slice(0, 900), bytes });
    } catch { /* not a dataset */ }
  }
  return out;
}

export function siteProfile(site: Site, autopilot: AutopilotConfig): SiteProfile {
  const config = site.config;
  const posts = site.posts.filter(post => !post.draft && !post.noindex).map(post => ({ slug: post.slug, title: post.title, description: post.description, path: canonicalPath(config, pagePath(config, post.slug)), date: post.date }));
  const hubs = config.hubs.filter(hub => hub.published).map(hub => ({ key: hub.key, name: hub.name, blurb: hub.blurb }));
  const links: LinkTarget[] = [
    ...posts.map(post => ({ path: post.path, title: post.title, kind: "post" as const })),
    ...hubs.map(hub => ({ path: canonicalPath(config, pagePath(config, hub.key)), title: hub.name, kind: "hub" as const })),
    ...config.navLinks.filter(link => link.href.startsWith("/")).map(link => ({ path: link.href, title: link.label, kind: "page" as const })),
  ];
  if (autopilot.offerUrl.startsWith("/") && !links.some(link => link.path === autopilot.offerUrl)) links.push({ path: autopilot.offerUrl, title: autopilot.offer.slice(0, 80), kind: "page" });
  let domain = "";
  try { domain = new URL(config.origin).hostname.replace(/^www\./, ""); } catch { /* origin validated by config */ }
  return {
    name: config.siteName, description: config.description, origin: config.origin, basePath: config.basePath, domain,
    audience: autopilot.audience, offer: autopilot.offer, offerUrl: autopilot.offerUrl, voice: autopilot.voice, avoid: autopilot.avoid,
    hubs, posts, links: [...new Map(links.map(link => [link.path, link])).values()], datasets: datasetSummaries(site.root),
  };
}


// Draft audience, offer and topics to avoid from what the site already says about itself, so a
// new autopilot is aimed at the right reader without the owner writing a brief.
export async function inferAutopilot(site: Site, seed: AutopilotConfig, writer: Writer, usage: Usage): Promise<AutopilotConfig> {
  const config = site.config;
  const facts = [
    `Name: ${config.siteName}`, `Origin: ${config.origin}${config.basePath}`, `Description: ${config.description}`, config.headline ? `Headline: ${config.headline}` : "",
    `Navigation: ${config.navLinks.map(link => `${link.label} (${link.href})`).join("; ")}`,
    config.hubs.length ? `Topic hubs: ${config.hubs.map(hub => `${hub.name}: ${hub.blurb}`).join(" | ").slice(0, 3000)}` : "",
    site.posts.length ? `Posts: ${site.posts.slice(0, 40).map(post => post.title).join(" | ")}` : "",
  ].filter(Boolean).join("\n");
  const reply = await jsonPrompt(writer, inferBriefPrompt(facts), usage, "high");
  const offerUrl = typeof reply.offerUrl === "string" && config.navLinks.some(link => link.href === reply.offerUrl) ? reply.offerUrl : seed.offerUrl;
  return validateAutopilot({
    ...seed,
    audience: typeof reply.audience === "string" && reply.audience.trim() ? reply.audience.trim().slice(0, 1000) : seed.audience,
    offer: typeof reply.offer === "string" && reply.offer.trim() ? reply.offer.trim().slice(0, 1000) : seed.offer,
    offerUrl,
    avoid: (Array.isArray(reply.avoid) ? reply.avoid : []).filter((item): item is string => typeof item === "string" && item.trim() !== "").map(item => item.trim().slice(0, 300)).slice(0, 4),
  });
}
