import { readConfigText, writeConfigText } from "./files.js";

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { imageSize } from "./cover.js";
import { growthLocalAssetPath, safeGrowthUrl, validateGrowthTarget, type GrowthScope } from "./growth.js";
import { escapeAttr, escapeHtml } from "./util.js";
import type { BlogConfig, GateIssue, Post } from "./types.js";

export interface ArticleImage {
  id: string;
  scope: GrowthScope;
  key: string;
  slot: "mid-article";
  src: string;
  alt: string;
  caption: string;
  enabled: boolean;
}
export interface ImageConfig { version: 1; images: ArticleImage[] }
function fail(message: string): never { throw new Error(`images.json: ${message}`); }
function object(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail(`${field} must be an object.`);
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, allowed: string[], field: string): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(`unknown ${field}.${key}.`);
}
function text(value: unknown, field: string, maximum = 1000, optional = false): string {
  if (value === undefined && optional) return "";
  if (typeof value !== "string" || (!optional && !value.trim()) || value.length > maximum) fail(`${field} must be ${optional ? "a" : "a nonempty"} string no longer than ${maximum} characters.`);
  return value;
}
function parseImage(value: unknown): ArticleImage {
  const raw = object(value, "image");
  keys(raw, ["id", "scope", "key", "slot", "src", "alt", "caption", "enabled"], "image");
  const id = text(raw.id, "image.id", 100);
  if (!/^[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?$/.test(id)) fail("image.id must be a lowercase hyphenated identifier.");
  const target = validateGrowthTarget(text(raw.scope, "image.scope"), text(raw.key, "image.key", 1000, true));
  if (raw.slot !== "mid-article") fail("image.slot must be mid-article.");
  if (typeof raw.enabled !== "boolean") fail("image.enabled must be true or false.");
  return { id, ...target, slot: "mid-article", src: safeGrowthUrl(text(raw.src, "image.src", 4000), "image.src"), alt: text(raw.alt, "image.alt", 500), caption: text(raw.caption, "image.caption", 1000, true), enabled: raw.enabled };
}
export function validateImages(value: unknown): ImageConfig {
  const raw = object(value, "root");
  keys(raw, ["version", "images"], "root");
  if (raw.version !== 1 || !Array.isArray(raw.images)) fail("version must be 1 and images must be an array.");
  const images = raw.images.map(parseImage);
  if (new Set(images.map((item) => item.id)).size !== images.length) fail("image ids must be unique.");
  if (new Set(images.map((item) => `${item.scope}:${item.key}:${item.slot}`)).size !== images.length) fail("each target and slot can have only one image.");
  return { version: 1, images };
}
export function readImages(root: string): ImageConfig {
  const file = join(root, "images.json");
  const text = readConfigText(file);
  if (text === undefined) return { version: 1, images: [] };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { fail("cannot parse JSON."); }
  return validateImages(raw);
}
export function writeImages(root: string, value: ImageConfig): void {
  const parsed = validateImages(value), file = join(root, "images.json");
  writeConfigText(file, `${JSON.stringify(parsed, null, 2)}\n`);
}
export function resolveImage(config: ImageConfig, post: Post): ArticleImage | null {
  const targets: { scope: GrowthScope; key: string }[] = [
    { scope: "post", key: post.slug },
    ...[...new Set([post.cluster, ...post.hubs].filter(Boolean))].map((key) => ({ scope: "category" as const, key })),
    { scope: "site", key: "" },
  ];
  for (const target of targets) {
    const item = config.images.find((image) => image.scope === target.scope && image.key === target.key);
    if (item) return item.enabled ? item : null;
  }
  return null;
}
export function renderImageSlot(root: string, config: BlogConfig, post: Post): string {
  const image = resolveImage(readImages(root), post);
  if (!image) return "";
  let size = { width: 1200, height: 675 };
  const file = image.src.startsWith("/") ? growthLocalAssetPath(root, config, image.src) : null;
  if (file) {
    try { size = imageSize(readFileSync(file)) ?? size; } catch {                                                                                        }
  }
  return `<figure class="bk-image-slot" data-image="${escapeAttr(image.id)}" data-slot="mid-article"><img src="${escapeAttr(image.src)}" alt="${escapeAttr(image.alt)}" width="${size.width}" height="${size.height}" loading="lazy" decoding="async">${image.caption ? `<figcaption>${escapeHtml(image.caption)}</figcaption>` : ""}</figure>`;
}
export function imageAssetPaths(root: string): string[] {
  return [...new Set(readImages(root).images.filter((item) => item.enabled && item.src.startsWith("/")).map((item) => item.src))];
}
export function imageIssues(root: string, config: BlogConfig): GateIssue[] {
  let images: ImageConfig;
  try { images = readImages(root); } catch (error) { return [{ code: "image-config", path: "images.json", message: error instanceof Error ? error.message : "Invalid images.json" }]; }
  const issues: GateIssue[] = [];
  for (const image of images.images) {
    if (!image.enabled || !image.src.startsWith("/")) continue;
    let exists = false;
    try { exists = growthLocalAssetPath(root, config, image.src) !== null; } catch {                                                       }
    if (!exists) issues.push({ code: "image-asset", path: "images.json", message: `Image ${image.id}: local asset ${image.src} must exist under static/.` });
  }
  return issues;
}
