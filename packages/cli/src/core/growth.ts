import { readConfigText, writeConfigText } from "./files.js";

import { existsSync, lstatSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { escapeAttr, escapeHtml } from "./util.js";
import type { BlogConfig, GateIssue, Post } from "./types.js";

export type CampaignSlot = "after-intro" | "mid-article" | "article-end";
export type GrowthScope = "site" | "category" | "post";
export interface GrowthTarget { scope: GrowthScope; key: string }
export interface Campaign { id: string; title: string; body: string; href: string; label: string; image: string; eyebrow?: string }
export interface CampaignAssignment extends GrowthTarget { slot: CampaignSlot; campaign: string; enabled: boolean }
export interface Optin extends GrowthTarget {
  enabled: boolean; title: string; body: string; button: string; privacy: string; endpoint: string; resource: string; image: string; eyebrow?: string; imageCaption?: string; consentText?: string; assurance?: string; benefits?: string[];
}
export interface GrowthConfig { version: 1; campaigns: Campaign[]; placements: CampaignAssignment[]; optins: Optin[] }
export const CAMPAIGN_SLOTS: CampaignSlot[] = ["after-intro", "mid-article", "article-end"];
export const LOCAL_LEAD_ENDPOINT = "/__blogdawg/leads";
// Configs saved before the rename use this path; it reads as the local endpoint.
const LEGACY_LOCAL_LEAD_ENDPOINT = "/__blogkit/leads";
const ID = /^[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?$/;
const KEY = /^[a-z0-9]+(?:[a-z0-9/-]*[a-z0-9])?$/;

function fail(message: string): never { throw new Error(`growth.json: ${message}`); }
function object(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail(`${field} must be an object.`);
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, allowed: string[], field: string): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(`unknown ${field}.${key}.`);
}
function string(value: unknown, field: string, optional = false): string {
  if (value === undefined && optional) return "";
  if (typeof value !== "string" || (!optional && value.trim() === "") || value.length > 4000) fail(`${field} must be ${optional ? "a" : "a nonempty"} string under 4001 characters.`);
  return value;
}
function bool(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") fail(`${field} must be true or false.`);
  return value;
}
function list(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) fail(`${field} must be an array.`);
  return value;
}
export function validateGrowthTarget(scope: string, key: string): GrowthTarget {
  if (scope !== "site" && scope !== "category" && scope !== "post") fail("scope must be site, category or post.");
  if (scope === "site" && key !== "") fail("site scope has an empty key.");
  if (scope !== "site" && (!KEY.test(key) || key.includes("//") || key.split("/").some((part) => part === ".." || part === "."))) fail("post/category key must be a lowercase slug or slash-separated category key.");
  return { scope, key };
}
export function validateCampaignSlot(value: string): CampaignSlot {
  if (!CAMPAIGN_SLOTS.includes(value as CampaignSlot)) fail("slot must be after-intro, mid-article or article-end.");
  return value as CampaignSlot;
}

export function safeGrowthUrl(value: string, field = "URL", allowLocalEndpoint = false): string {
  if (allowLocalEndpoint && (value === LOCAL_LEAD_ENDPOINT || value === LEGACY_LOCAL_LEAD_ENDPOINT)) return LOCAL_LEAD_ENDPOINT;
  if (/[\u0000-\u0020\\]/.test(value)) fail(`${field} contains whitespace, a control character or a backslash.`);
  if (value.startsWith("/") && !value.startsWith("//")) {
    let decoded: string;
    try { decoded = decodeURIComponent(value.split(/[?#]/)[0] ?? ""); } catch { fail(`${field} has malformed URL encoding.`); }
    if (decoded.includes("\\") || decoded.includes("%") || decoded.includes("\0") || decoded.startsWith("//") || decoded.split("/").some((part) => part === "." || part === "..")) fail(`${field} contains a traversal or encoded path.`);
    return value;
  }
  let url: URL;
  try { url = new URL(value); } catch { fail(`${field} must be HTTPS or a root-relative path.`); }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) fail(`${field} must be HTTPS without credentials.`);
  return value;
}
function campaign(value: unknown): Campaign {
  const raw = object(value, "campaign");
  keys(raw, ["id", "title", "body", "href", "label", "image", "eyebrow"], "campaign");
  const id = string(raw.id, "campaign.id");
  if (!ID.test(id)) fail("campaign.id must be a lowercase hyphenated identifier.");
  const image = string(raw.image, "campaign.image", true);
  return { id, eyebrow: string(raw.eyebrow, "campaign.eyebrow", true), title: string(raw.title, "campaign.title"), body: string(raw.body, "campaign.body", true), href: safeGrowthUrl(string(raw.href, "campaign.href")), label: string(raw.label, "campaign.label"), image: image ? safeGrowthUrl(image, "campaign.image") : "" };
}
function target(raw: Record<string, unknown>): GrowthTarget { return validateGrowthTarget(string(raw.scope, "scope"), string(raw.key, "key", true)); }
function placement(value: unknown): CampaignAssignment {
  const raw = object(value, "placement");
  keys(raw, ["scope", "key", "slot", "campaign", "enabled"], "placement");
  return { ...target(raw), slot: validateCampaignSlot(string(raw.slot, "slot")), campaign: string(raw.campaign, "campaign"), enabled: bool(raw.enabled, "enabled") };
}
function optin(value: unknown): Optin {
  const raw = object(value, "optin");
  keys(raw, ["scope", "key", "enabled", "title", "body", "button", "privacy", "endpoint", "resource", "image", "eyebrow", "imageCaption", "consentText", "assurance", "benefits"], "optin");
  const benefits = raw.benefits === undefined ? [] : list(raw.benefits, "benefits").map(value => string(value, "benefit"));
  if (benefits.length > 4 || benefits.some(value => value.length > 160)) fail("benefits allows up to four items of 160 characters.");
  const resource = string(raw.resource, "resource", true);
  const image = string(raw.image, "image", true);
  return { ...target(raw), benefits, consentText: string(raw.consentText, "consentText", true), assurance: string(raw.assurance, "assurance", true), eyebrow: string(raw.eyebrow, "eyebrow", true), imageCaption: string(raw.imageCaption, "imageCaption", true), enabled: bool(raw.enabled, "enabled"), title: string(raw.title, "title"), body: string(raw.body, "body", true), button: string(raw.button, "button"), privacy: safeGrowthUrl(string(raw.privacy, "privacy")), endpoint: safeGrowthUrl(string(raw.endpoint, "endpoint"), "endpoint", true), resource: resource ? safeGrowthUrl(resource, "resource") : "", image: image ? safeGrowthUrl(image, "image") : "" };
}
function unique(values: string[], field: string): void { if (new Set(values).size !== values.length) fail(`${field} contains duplicate identifiers.`); }
export function validateGrowth(value: unknown): GrowthConfig {
  const raw = object(value, "root");
  keys(raw, ["version", "campaigns", "placements", "optins"], "root");
  if (raw.version !== 1) fail("version must be 1.");
  const config: GrowthConfig = { version: 1, campaigns: list(raw.campaigns, "campaigns").map(campaign), placements: list(raw.placements, "placements").map(placement), optins: list(raw.optins, "optins").map(optin) };
  unique(config.campaigns.map((entry) => entry.id), "campaigns");
  unique(config.placements.map((entry) => `${entry.scope}:${entry.key}:${entry.slot}`), "placements");
  unique(config.optins.map((entry) => `${entry.scope}:${entry.key}`), "optins");
  for (const entry of config.placements) if (!config.campaigns.some((item) => item.id === entry.campaign)) fail(`placement refers to missing campaign ${entry.campaign}.`);
  return config;
}
export function readGrowth(root: string): GrowthConfig {
  const path = join(root, "growth.json");
  const text = readConfigText(path);
  if (text === undefined) return { version: 1, campaigns: [], placements: [], optins: [] };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { fail("cannot parse JSON."); }
  return validateGrowth(raw);
}
export function writeGrowth(root: string, value: GrowthConfig): void {
  const config = validateGrowth(value);
  const path = join(root, "growth.json");
  writeConfigText(path, `${JSON.stringify(config, null, 2)}\n`);
}
function targets(post: Post): GrowthTarget[] {
  const categories = [...new Set([post.cluster, ...post.hubs].filter(Boolean))];
  return [{ scope: "post", key: post.slug }, ...categories.map((key): GrowthTarget => ({ scope: "category", key })), { scope: "site", key: "" }];
}
function sameTarget(a: GrowthTarget, b: GrowthTarget): boolean { return a.scope === b.scope && a.key === b.key; }
export function resolveCampaign(growth: GrowthConfig, post: Post, slot: CampaignSlot): (Campaign & { assignment: CampaignAssignment }) | null {
  for (const target of targets(post)) {
    const assignment = growth.placements.find((entry) => entry.slot === slot && sameTarget(entry, target));
    if (!assignment) continue;
    if (!assignment.enabled) return null;
    const item = growth.campaigns.find((entry) => entry.id === assignment.campaign);
    return item ? { ...item, assignment } : null;
  }
  return null;
}
export function resolveOptin(growth: GrowthConfig, post: Post): Optin | null {
  for (const target of targets(post)) {
    const item = growth.optins.find((entry) => sameTarget(entry, target));
    if (item) return item.enabled ? item : null;
  }
  return null;
}
export function renderCampaign(root: string, _config: BlogConfig, post: Post, slot: CampaignSlot): string {
  const item = resolveCampaign(readGrowth(root), post, slot);
  if (!item) return "";
  const e = escapeHtml, a = escapeAttr;
  if (slot === "mid-article" && item.image) {
    return `<aside class="bk-campaign bk-campaign-banner" aria-label="Advertisement" data-slot="${slot}" data-campaign="${a(item.id)}"><p class="bk-banner-label">Advertisement</p><a class="bk-banner-media" href="${a(item.href)}" rel="sponsored"><img src="${a(item.image)}" alt="${a(item.title)}" width="970" height="320" loading="lazy"></a><div class="bk-banner-caption"><span>${e(item.body)}</span><a href="${a(item.href)}" rel="sponsored">${e(item.label)} <span aria-hidden="true">↗</span></a></div></aside>`;
  }
  const image = item.image ? `<div class="bk-campaign-art"><img src="${a(item.image)}" alt="" width="300" height="380" loading="lazy"></div>` : "";
  return `<aside class="bk-campaign bk-campaign-resource${item.image ? " bk-campaign-with-art" : ""}" aria-label="Featured resource" data-slot="${slot}" data-campaign="${a(item.id)}">${image}<div class="bk-campaign-copy"><p class="bk-campaign-label">${e(item.eyebrow || "Featured resource")}</p><h2 class="bk-campaign-title">${e(item.title)}</h2>${item.body ? `<p class="bk-campaign-body">${e(item.body)}</p>` : ""}<a class="bk-campaign-link" href="${a(item.href)}" rel="sponsored">${e(item.label)} <span aria-hidden="true">↗</span></a></div></aside>`;
}
export function renderOptin(root: string, _config: BlogConfig, post: Post): string {
  const item = resolveOptin(readGrowth(root), post);
  if (!item) return "";
  const local = item.endpoint === LOCAL_LEAD_ENDPOINT;
  const id = `bk-optin-${post.slug.replace(/[^a-z0-9-]/gi, "-")}`;
  const e = escapeHtml, a = escapeAttr;
  const benefits = item.benefits?.length ? `<ul class="bk-optin-benefits">${item.benefits.map(benefit => `<li>${e(benefit)}</li>`).join("")}</ul>` : "";
  const consent = local ? "Save my email on this computer for this demo." : item.consentText || "Use my email to send me this resource.";
  const assurance = local ? (item.resource ? "Local demo · Your download is ready after submitting. No email is sent." : "Local demo · Saves your request on this computer. No subscription or email delivery.") : item.assurance || "Your request is submitted to the publication’s email service.";
  const art = item.image ? `<div class="bk-optin-art" aria-hidden="true"><img src="${a(item.image)}" alt="" width="520" height="640" loading="lazy">${item.imageCaption ? `<span>${e(item.imageCaption)}</span>` : ""}</div>` : "";
  return `<section id="reader-resource" class="bk-optin${item.image ? " bk-optin-with-art" : ""}" aria-labelledby="${id}">${art}<div class="bk-optin-content">${item.eyebrow ? `<p class="bk-optin-eyebrow">${e(item.eyebrow)}</p>` : ""}<h2 id="${id}">${e(item.title)}</h2><p class="bk-optin-description">${e(item.body)}</p>${benefits}<form class="bk-optin-form" method="post" action="${a(item.endpoint)}"><input type="hidden" name="post" value="${a(post.slug)}"><div class="bk-optin-field"><label for="${id}-email">Your email</label><input class="bk-optin-email" type="email" id="${id}-email" name="email" autocomplete="email" maxlength="254" required inputmode="email" autocapitalize="none" spellcheck="false" aria-describedby="${id}-status" placeholder="you@example.com"></div><label class="bk-optin-consent"><input type="checkbox" name="consent" value="yes" required><span>${e(consent)} <a href="${a(item.privacy)}">Privacy policy</a>.</span></label><button type="submit">${e(item.button)} <span aria-hidden="true">→</span></button><p id="${id}-status" class="bk-optin-status">${e(assurance)}</p></form></div></section>`;
}
export function growthAssetPaths(root: string, _config: BlogConfig): string[] {
  const growth = readGrowth(root);
  return [...new Set([...growth.campaigns.map((item) => item.image), ...growth.optins.flatMap((item) => [item.resource, item.image])].filter((url) => url.startsWith("/")))];
}
export function growthLocalAssetPath(root: string, config: BlogConfig, url: string): string | null {
  if (!url.startsWith("/")) return null;
  const pathname = decodeURIComponent(url.split(/[?#]/)[0] ?? "");
  const base = config.basePath.replace(/\/$/, "");
  const rel = base && pathname.startsWith(`${base}/`) ? pathname.slice(base.length + 1) : pathname.slice(1);
  const staticRoot = resolve(root, "static");
  const file = resolve(staticRoot, rel);
  if (!file.startsWith(`${staticRoot}${sep}`) || !existsSync(file)) return null;
  const real = realpathSync(file);
  if (!real.startsWith(`${realpathSync(staticRoot)}${sep}`) || !lstatSync(real).isFile()) return null;
  return file;
}
export function growthIssues(root: string, config: BlogConfig): GateIssue[] {
  let growth: GrowthConfig;
  try { growth = readGrowth(root); } catch (error) { return [{ code: "growth-config", message: error instanceof Error ? error.message : "Invalid growth.json", path: "growth.json" }]; }
  const issues: GateIssue[] = [];
  const assets = [...growth.campaigns.map((item) => item.image), ...growth.optins.flatMap((item) => [item.resource, item.image])].filter((url) => url.startsWith("/"));
  for (const url of new Set(assets)) if (!growthLocalAssetPath(root, config, url)) issues.push({ code: "growth-asset", message: `Local campaign image or resource ${url} must exist under static/.`, path: "growth.json" });
  return issues;
}
