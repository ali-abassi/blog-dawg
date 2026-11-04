import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import type { RenderedSite } from "./build.js";
import type { Site } from "./site.js";

const MAX_BODY = 1024 * 1024;
export type HealthStatus = "available" | "http-error" | "inaccessible" | "unknown";
export interface SourcePlan { id: string; url: string; slugs: string[]; eligible: boolean }
export interface SourceResult extends SourcePlan { status: HealthStatus; httpStatus: number | null; finalUrl: string | null; redirects: number; sha256: string | null; change: "new" | "unchanged" | "changed-review" | "not-comparable"; note: string }
export interface SourceReceipt { version: 1; family: string; origin: string; checkedAt: string; results: SourceResult[]; omitted: number; limitation: string }
export type Probe = (url: string, timeoutMs: number) => Promise<{ status: HealthStatus; httpStatus: number | null; finalUrl: string | null; redirects: number; sha256: string | null; note: string }>;
function hash(value: string | Buffer): string { return createHash("sha256").update(value).digest("hex"); }
function fail(message: string): never { throw new Error(`Source health: ${message}`); }
function publicUrl(raw: string): { label: string; eligible: boolean } {
  let url: URL; try { url = new URL(raw); } catch { return { label: "Invalid URL", eligible: false }; }
  if (url.protocol !== "https:" || url.username || url.password) return { label: "Invalid or credential-bearing URL", eligible: false };
  const query = !!url.search || !!url.hash;
  url.search = ""; url.hash = "";
  return { label: `${url.href}${query ? "?[redacted]" : ""}`, eligible: !query && (!url.port || url.port === "443") };
}
export function sourcePlan(site: Site, rendered: RenderedSite, family: string, limit: number): { sources: SourcePlan[]; omitted: number } {
  if (!site.config.directories?.some(directory => directory.family === family)) fail(`unknown directory ${family}.`);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) fail("limit must be 1–50.");
  const byId = new Map<string, SourcePlan>();
  for (const row of rendered.kept.rows) {
    if (row.family !== family || row.draft || row.noindex) continue;
    for (const raw of row.sources) {
      const value = publicUrl(raw), id = hash(value.eligible ? value.label : raw), found = byId.get(id);
      if (found) { if (!found.slugs.includes(row.slug)) found.slugs.push(row.slug); continue; }
      byId.set(id, { id, url: value.label, slugs: [row.slug], eligible: value.eligible });
    }
  }
  const sources = [...byId.values()].sort((a, b) => a.url.localeCompare(b.url) || a.id.localeCompare(b.id));
  return { sources: sources.slice(0, limit), omitted: Math.max(0, sources.length - limit) };
}
function globalIpv4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const p = address.split(".").map(Number), a = p[0]!, b = p[1]!, c = p[2]!;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127 || a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) || a === 192 && (b === 0 || b === 88 && c === 99) || a === 203 && b === 0 && c === 113);
}
function bounded<T>(promise: Promise<T>, deadline: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), Math.max(1, deadline - Date.now()));
    promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}
interface Response { status: number; location: string; body: Buffer | null }
async function get(url: URL, deadline: number): Promise<Response> {
  const addresses = isIP(url.hostname) ? [{ address: url.hostname }] : await bounded(lookup(url.hostname, { family: 4, all: true }), deadline);
  if (!addresses.length || addresses.some(entry => !globalIpv4(entry.address))) throw new Error("unsafe or unavailable address");
  const address = addresses[0]!.address;
  return await new Promise((resolve, reject) => {
    let done = false; const finish = (error?: Error, result?: Response): void => { if (done) return; done = true; clearTimeout(timer); if (error) reject(error); else resolve(result!); };
    const req = request({ hostname: address, port: 443, servername: url.hostname, path: `${url.pathname}`, method: "GET", headers: { host: url.host, accept: "text/html,application/xhtml+xml,application/json,text/plain;q=0.8,*/*;q=0.1", "user-agent": "BlogDawg-SourceHealth/1.0" } }, res => {
      const status = res.statusCode ?? 0, location = res.headers.location ?? "";
      if (status < 200 || status >= 300) { res.destroy(); finish(undefined, { status, location, body: null }); return; }
      const chunks: Buffer[] = []; let bytes = 0;
      res.on("data", (chunk: Buffer) => { bytes += chunk.length; if (bytes > MAX_BODY) { res.destroy(); finish(new Error("body limit")); } else chunks.push(chunk); });
      res.on("end", () => finish(undefined, { status, location, body: Buffer.concat(chunks, bytes) }));
      res.on("error", () => finish(new Error("response error")));
    });
    const timer = setTimeout(() => { req.destroy(); finish(new Error("timeout")); }, Math.max(1, deadline - Date.now()));
    req.on("error", () => finish(new Error("request error"))); req.end();
  });
}
export function classifyHttpStatus(status: number): HealthStatus {
  return status >= 200 && status < 300 ? "available" : status === 403 || status === 429 ? "inaccessible" : status >= 400 && status <= 599 ? "http-error" : "unknown";
}
export function makeSourceProbe(transport: typeof get = get): Probe {
return async (source, timeoutMs) => {
  let current = source, redirects = 0; const deadline = Date.now() + timeoutMs;
  try {
    while (true) {
      const allowed = publicUrl(current);
      if (!allowed.eligible) return { status: "unknown", httpStatus: null, finalUrl: null, redirects, sha256: null, note: "URL or redirect contains a query, fragment, credentials, unsupported port, or non-HTTPS scheme; not requested." };
      const response = await transport(new URL(current), deadline);
      if ([301, 302, 303, 307, 308].includes(response.status) && response.location) {
        if (redirects >= 3) return { status: "unknown", httpStatus: response.status, finalUrl: allowed.label, redirects, sha256: null, note: "Redirect limit reached." };
        current = new URL(response.location, current).href; redirects++; continue;
      }
      const status = classifyHttpStatus(response.status);
      return { status, httpStatus: response.status, finalUrl: allowed.label, redirects, sha256: response.body ? hash(response.body) : null, note: status === "available" ? "Response received; content and claims are not verified." : "Response does not establish that a listing or claim is false." };
    }
  } catch { return { status: "unknown", httpStatus: null, finalUrl: null, redirects, sha256: null, note: "Request failed, exceeded limits, or could not safely resolve a public IPv4 address." }; }
};
}
export const probeSource = makeSourceProbe();
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value); }
export function validatePrevious(value: unknown, family: string, origin: string): SourceReceipt {
  if (!object(value) || value.version !== 1 || value.family !== family || value.origin !== origin || typeof value.checkedAt !== "string" || !Number.isFinite(Date.parse(value.checkedAt)) || !Array.isArray(value.results) || value.results.length > 50 || !Number.isInteger(value.omitted) || Number(value.omitted) < 0 || typeof value.limitation !== "string") fail("previous receipt has an invalid shape or a different family/origin.");
  const seen = new Set<string>();
  for (const row of value.results as unknown[]) {
    if (!object(row) || typeof row.id !== "string" || !/^[a-f0-9]{64}$/.test(row.id) || seen.has(row.id) || typeof row.url !== "string" || row.url.length > 8192 || typeof row.eligible !== "boolean" || !Array.isArray(row.slugs) || row.slugs.length > 10000 || row.slugs.some((slug: unknown) => typeof slug !== "string" || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(slug)) || !["available", "http-error", "inaccessible", "unknown"].includes(String(row.status)) || !(row.httpStatus === null || Number.isInteger(row.httpStatus) && Number(row.httpStatus) >= 100 && Number(row.httpStatus) <= 599) || !(row.finalUrl === null || typeof row.finalUrl === "string" && row.finalUrl.length <= 8192) || !Number.isInteger(row.redirects) || Number(row.redirects) < 0 || Number(row.redirects) > 3 || !(row.sha256 === null || typeof row.sha256 === "string" && /^[a-f0-9]{64}$/.test(row.sha256)) || !["new", "unchanged", "changed-review", "not-comparable"].includes(String(row.change)) || typeof row.note !== "string" || row.note.length > 1000) fail("previous receipt contains an invalid result.");
    if (row.eligible && (publicUrl(row.url).eligible !== true || hash(row.url) !== row.id)) fail("previous receipt source identity is invalid.");
    if (row.finalUrl !== null && !publicUrl(row.finalUrl as string).eligible) fail("previous receipt final URL is invalid.");
    if (row.sha256 !== null && (row.status !== "available" || row.httpStatus === null || Number(row.httpStatus) < 200 || Number(row.httpStatus) >= 300)) fail("previous receipt hash is inconsistent with its status.");
    seen.add(row.id);
  }
  return value as unknown as SourceReceipt;
}
export async function checkSources(family: string, origin: string, plan: { sources: SourcePlan[]; omitted: number }, timeoutMs: number, previous?: SourceReceipt, probe: Probe = probeSource): Promise<SourceReceipt> {
  const results: SourceResult[] = [];
  for (let offset = 0; offset < plan.sources.length; offset += 5) {
    const batch = await Promise.all(plan.sources.slice(offset, offset + 5).map(async source => {
      const checked = source.eligible ? await probe(source.url, timeoutMs) : { status: "unknown" as const, httpStatus: null, finalUrl: null, redirects: 0, sha256: null, note: "Query strings, fragments, credentials and unsupported ports are not requested." };
      const prior = previous?.results.find(item => item.id === source.id);
      const change: SourceResult["change"] = !prior ? "new" : !prior.sha256 || !checked.sha256 ? "not-comparable" : prior.sha256 === checked.sha256 && prior.finalUrl === checked.finalUrl ? "unchanged" : "changed-review";
      return { ...source, ...checked, change };
    }));
    results.push(...batch);
  }
  return { version: 1, family, origin, checkedAt: new Date().toISOString(), results, omitted: plan.omitted, limitation: "Availability and content hash do not verify facts or prove a listing is current. Changed content requires human review; inaccessible sources are unknown." };
}
