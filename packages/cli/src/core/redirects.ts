import { existsSync } from "node:fs";
import { join } from "node:path";
import { readConfigText, safeOutputFile } from "./files.js";
import { outputFile } from "./urls.js";

export interface RedirectRule { source: string; target: string; status: 301 | 302 | 303 | 307 | 308 }
const STATUSES = new Set([301, 302, 303, 307, 308]);

function path(value: unknown): string {
  if (typeof value !== "string" || !/^\/[A-Za-z0-9/._~!$&'()+,;=@-]*$/.test(value) || value.includes("//") || value.split("/").some(part => part === "." || part === "..")) throw new Error("Redirects require exact root-relative ASCII paths without encoding, queries, fragments, wildcards or traversal.");
  return value;
}
function routeKey(value: string): string { return value.replace(/\/index\.html$/, "/").replace(/\.html$/, "").replace(/\/$/, "") || "/"; }

export function validateRedirects(value: unknown): RedirectRule[] {
  if (!Array.isArray(value)) throw new Error("redirects.json must be an array of source, target and status objects.");
  const sources = new Set<string>();
  const rules = value.map((value: unknown): RedirectRule => {
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !["source", "target", "status"].includes(key))) throw new Error("Redirect rules accept only source, target and status.");
    const item = value as Record<string, unknown>, source = path(item.source), target = path(item.target), status = item.status === undefined ? 301 : item.status;
    if (typeof status !== "number" || !STATUSES.has(status)) throw new Error("Redirect status must be 301, 302, 303, 307 or 308.");
    if (sources.has(source)) throw new Error(`Duplicate redirect source: ${source}`);
    sources.add(source);
    if (routeKey(source) === routeKey(target)) throw new Error(`Redirect source and target resolve to the same route: ${source}`);
    return { source, target, status: status as RedirectRule["status"] };
  });
  const routeSources = new Set(rules.map(rule => routeKey(rule.source)));
  for (const rule of rules) if (routeSources.has(routeKey(rule.target))) throw new Error(`Redirect chains and loops are not allowed: ${rule.source} targets another redirect.`);
  return rules.sort((a, b) => a.source < b.source ? -1 : a.source > b.source ? 1 : 0);
}

export function loadRedirects(root: string): RedirectRule[] {
  const text = readConfigText(join(root, "redirects.json"));
  if (text === undefined) return [];
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error("redirects.json must contain valid JSON."); }
  return validateRedirects(value);
}

export function validateRedirectTargets(rules: RedirectRule[], paths: Iterable<string>): void {
  const known = new Set(paths), routes = new Set([...known].map(routeKey));
  for (const rule of rules) {
    if (routes.has(routeKey(rule.source))) throw new Error(`Redirect source collides with published content: ${rule.source}`);
    if (!known.has(rule.target)) throw new Error(`Redirect target is not a retained canonical page or asset: ${rule.target}`);
  }
}

export function checkRedirectOutput(rules: RedirectRule[], out: string, trailingSlash = true, included?: Set<string>): void {
  for (const rule of rules) {
    const target = safeOutputFile(outputFile(out, rule.target, trailingSlash));
    if (!existsSync(target) || included && !included.has(target)) throw new Error(`Redirect target is missing or excluded from the built output: ${rule.target}`);
    for (const slash of [true, false]) {
      const source = safeOutputFile(outputFile(out, rule.source, slash));
      if (existsSync(source) && (!included || included.has(source))) throw new Error(`Redirect source collides with a built file: ${rule.source}`);
    }
  }
}

export function cloudflareRedirects(rules: RedirectRule[]): string {
  if (rules.length > 2000) throw new Error("Cloudflare supports at most 2,000 static redirects per deployment.");
  const lines = rules.map(rule => `${rule.source} ${rule.target} ${rule.status}`);
  if (lines.some(line => line.length > 1000)) throw new Error("Cloudflare redirect rules must not exceed 1,000 characters.");
  return lines.length ? `${lines.join("\n")}\n` : "";
}

export function redirectForRequest(rules: RedirectRule[], requestUrl: string): { location: string; status: RedirectRule["status"] } | undefined {
  let pathname: string;
  try { pathname = path(requestUrl.split(/[?#]/, 1)[0] ?? "/"); } catch { return undefined; }
  const rule = rules.find(rule => rule.source === pathname);
  if (!rule) return undefined;
  const query = requestUrl.includes("?") ? requestUrl.slice(requestUrl.indexOf("?")).split("#", 1)[0] : "";
  if (/[\u0000-\u0020\u007f]/.test(query ?? "")) return undefined;
  return { location: `${rule.target}${query}`, status: rule.status };
}
