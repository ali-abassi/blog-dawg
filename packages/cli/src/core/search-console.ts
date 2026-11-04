// Pull Search Console performance for the blog's own URLs through the Search Analytics API.
// Credentials are a Google service-account key or gcloud application-default credentials;
// they are read from disk, used for one access token and never written anywhere.
// Writes CSVs in the format `strategy performance` already analyzes.
import { createSign } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { BlogConfig } from "./types.js";

const READ = "https://www.googleapis.com/auth/webmasters.readonly";
const WRITE = "https://www.googleapis.com/auth/webmasters";

type Credentials =
  | { type: "service_account"; client_email: string; private_key: string; token_uri?: string; quota_project_id?: string }
  | { type: "authorized_user"; client_id: string; client_secret: string; refresh_token: string; quota_project_id?: string };

export function credentialsFile(explicit?: string): string {
  const candidates = [explicit, process.env.GOOGLE_APPLICATION_CREDENTIALS, join(homedir(), ".config", "gcloud", "application_default_credentials.json")].filter((path): path is string => Boolean(path));
  const found = candidates.find(path => existsSync(path));
  if (!found) throw new Error("No Google credentials found. Pass --credentials <service-account.json>, set GOOGLE_APPLICATION_CREDENTIALS, or run: gcloud auth application-default login --scopes=https://www.googleapis.com/auth/webmasters.readonly,https://www.googleapis.com/auth/cloud-platform");
  return found;
}

export function readCredentials(path: string, quotaProject?: string): Credentials {
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>; } catch { throw new Error(`${path} is not a JSON credentials file.`); }
  if (quotaProject) raw.quota_project_id = quotaProject;
  if (raw.type === "service_account" && typeof raw.client_email === "string" && typeof raw.private_key === "string") return raw as Credentials;
  if (raw.type === "authorized_user" && typeof raw.refresh_token === "string" && typeof raw.client_id === "string" && typeof raw.client_secret === "string") return raw as Credentials;
  throw new Error(`${path} is neither a service-account key nor authorized-user credentials.`);
}

const b64url = (value: Buffer | string) => Buffer.from(value).toString("base64url");

function tokenUrl(credentials: Credentials): string {
  return process.env.BLOGDAWG_GOOGLE_TOKEN_URL || (credentials.type === "service_account" && credentials.token_uri) || "https://oauth2.googleapis.com/token";
}

export async function accessToken(credentials: Credentials, write = false): Promise<string> {
  const url = tokenUrl(credentials);
  let form: URLSearchParams;
  if (credentials.type === "service_account") {
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iss: credentials.client_email, scope: write ? WRITE : READ, aud: url, iat: now, exp: now + 3600 }))}`;
    const signature = createSign("RSA-SHA256").update(unsigned).sign(credentials.private_key);
    form = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(signature)}` });
  } else {
    form = new URLSearchParams({ grant_type: "refresh_token", client_id: credentials.client_id, client_secret: credentials.client_secret, refresh_token: credentials.refresh_token });
  }
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form, signal: AbortSignal.timeout(30000) });
  const body = await response.json().catch(() => ({})) as { access_token?: string; error?: string; error_description?: string };
  if (!response.ok || !body.access_token) throw new Error(`Google sign-in failed (HTTP ${response.status}): ${body.error_description || body.error || "no access token"}.`);
  return body.access_token;
}

function apiBase(): string {
  return (process.env.BLOGDAWG_GSC_BASE || "https://www.googleapis.com/webmasters/v3").replace(/\/+$/, "");
}

async function api(token: string, credentials: Credentials, path: string, body?: unknown, method?: string, base = apiBase()): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  if (credentials.quota_project_id) headers["x-goog-user-project"] = credentials.quota_project_id;
  const response = await fetch(`${base}${path}`, { method: method ?? (body === undefined ? "GET" : "POST"), headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(60000) });
  const parsed = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const message = ((parsed.error ?? {}) as { message?: string }).message ?? "";
    if (/quota project/i.test(message)) throw new Error("Your Google login needs a quota project (a Google Cloud project to count API usage against). Run gcloud auth application-default set-quota-project <project-id>, or pass --quota-project <project-id>. The project needs the Search Console API enabled.");
    if (/has not been used in project|is disabled/i.test(message)) throw new Error(`The Search Console API is not enabled on the quota project. Enable it: gcloud services enable searchconsole.googleapis.com --project <project-id>. (${message.slice(0, 160)})`);
    if (response.status === 403 && /insufficient|scope/i.test(message)) throw new Error("This needs write access to Search Console. Sign in again with: gcloud auth application-default login --scopes=https://www.googleapis.com/auth/webmasters,https://www.googleapis.com/auth/cloud-platform (then set the quota project again), or use a service account with Owner or Full permission on the property.");
    throw new Error(`Search Console API HTTP ${response.status}: ${message.slice(0, 300)}`);
  }
  return parsed;
}

export async function chooseProperty(token: string, credentials: Credentials, config: BlogConfig, wanted?: string): Promise<string> {
  const list = await api(token, credentials, "/sites");
  const sites = ((list.siteEntry ?? []) as { siteUrl: string; permissionLevel: string }[]).filter(site => site.permissionLevel !== "siteUnverifiedUser").map(site => site.siteUrl);
  if (wanted) {
    if (!sites.includes(wanted)) throw new Error(`These credentials cannot read ${wanted}. They can read: ${sites.join(", ") || "no properties"}. Add the account as a user of the property in Search Console.`);
    return wanted;
  }
  const host = new URL(config.origin).hostname.replace(/^www\./, ""), target = `${config.origin}${config.basePath}/`;
  const domain = sites.find(site => site === `sc-domain:${host}`);
  const prefix = sites.filter(site => site.startsWith("http") && target.replace("://www.", "://").startsWith(site.replace("://www.", "://"))).sort((a, b) => b.length - a.length)[0];
  const chosen = domain ?? prefix;
  if (!chosen) throw new Error(`No Search Console property covers ${target}. These credentials can read: ${sites.join(", ") || "no properties"}. Pass --site, or add the account to the property.`);
  return chosen;
}

export interface Row { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }

function escapeRe2(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function queryRows(token: string, credentials: Credentials, property: string, config: BlogConfig, window: { start: string; end: string }, dimensions: string[], type: string): Promise<{ rows: Row[]; truncated: boolean }> {
  const host = new URL(config.origin).hostname.replace(/^www\./, "");
  const pattern = `^https?://(www\\.)?${escapeRe2(host)}${escapeRe2(config.basePath)}(/|$|\\?)`;
  const rows: Row[] = [];
  for (let startRow = 0; startRow < 100000; startRow += 25000) {
    const body = { startDate: window.start, endDate: window.end, dimensions, type, dataState: "final", rowLimit: 25000, startRow, dimensionFilterGroups: [{ groupType: "and", filters: [{ dimension: "page", operator: "includingRegex", expression: pattern }] }] };
    const page = ((await api(token, credentials, `/sites/${encodeURIComponent(property)}/searchAnalytics/query`, body)).rows ?? []) as Row[];
    rows.push(...page);
    if (page.length < 25000) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

function cell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, "\"\"")}"` : value;
}

export function toCsv(rows: Row[], dimensions: string[]): { text: string; written: number } {
  const names: Record<string, string> = { query: "Query", page: "Page" };
  const kept = [...rows].sort((a, b) => b.impressions - a.impressions).slice(0, 25000);
  const lines = [[...dimensions.map(name => names[name] ?? name), "Clicks", "Impressions", "CTR", "Position"].join(",")];
  for (const row of kept) lines.push([...row.keys.map(cell), String(row.clicks), String(row.impressions), `${(row.ctr * 100).toFixed(2)}%`, row.impressions > 0 ? row.position.toFixed(2) : ""].join(","));
  return { text: `${lines.join("\n")}\n`, written: kept.length };
}

export function windows(end: string | undefined, days: number): { current: { start: string; end: string }; previous: { start: string; end: string } } {
  const day = 86400000;
  const last = end ? Date.parse(`${end}T00:00:00Z`) : Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()) - 3 * day;
  if (!Number.isFinite(last)) throw new Error("--end must be a YYYY-MM-DD date.");
  const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
  const start = last - (days - 1) * day;
  return { current: { start: iso(start), end: iso(last) }, previous: { start: iso(start - days * day), end: iso(start - day) } };
}

export function writeCsv(dir: string, name: string, text: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}

export async function siteTotals(token: string, credentials: Credentials, property: string, window: { start: string; end: string }, type: string): Promise<{ clicks: number; impressions: number }> {
  const rows = ((await api(token, credentials, `/sites/${encodeURIComponent(property)}/searchAnalytics/query`, { startDate: window.start, endDate: window.end, type, dataState: "final" })).rows ?? []) as Row[];
  return { clicks: rows[0]?.clicks ?? 0, impressions: rows[0]?.impressions ?? 0 };
}

export interface Inspection { url: string; verdict: string; coverage: string; lastCrawl: string | null; googleCanonical: string | null; robots: string; fetch: string; sitemaps: string[] }

export async function inspectUrl(token: string, credentials: Credentials, property: string, url: string): Promise<Inspection> {
  const base = (process.env.BLOGDAWG_GSC_INSPECT_BASE || "https://searchconsole.googleapis.com/v1").replace(/\/+$/, "");
  const body = await api(token, credentials, "/urlInspection/index:inspect", { inspectionUrl: url, siteUrl: property }, "POST", base);
  const result = (((body.inspectionResult ?? {}) as Record<string, unknown>).indexStatusResult ?? {}) as Record<string, unknown>;
  const text = (key: string) => typeof result[key] === "string" ? result[key] as string : "";
  return { url, verdict: text("verdict"), coverage: text("coverageState"), lastCrawl: text("lastCrawlTime") || null, googleCanonical: text("googleCanonical") || null, robots: text("robotsTxtState"), fetch: text("pageFetchState"), sitemaps: Array.isArray(result.sitemap) ? result.sitemap as string[] : [] };
}

export interface SitemapStatus { path: string; lastSubmitted: string | null; lastDownloaded: string | null; errors: number; warnings: number; isPending: boolean }

export async function listSitemaps(token: string, credentials: Credentials, property: string): Promise<SitemapStatus[]> {
  const body = await api(token, credentials, `/sites/${encodeURIComponent(property)}/sitemaps`);
  return ((body.sitemap ?? []) as Record<string, unknown>[]).map(item => ({
    path: String(item.path ?? ""), lastSubmitted: (item.lastSubmitted as string | undefined) ?? null, lastDownloaded: (item.lastDownloaded as string | undefined) ?? null,
    errors: Number(item.errors ?? 0), warnings: Number(item.warnings ?? 0), isPending: Boolean(item.isPending),
  }));
}

export async function submitSitemap(token: string, credentials: Credentials, property: string, sitemap: string): Promise<void> {
  await api(token, credentials, `/sites/${encodeURIComponent(property)}/sitemaps/${encodeURIComponent(sitemap)}`, undefined, "PUT");
}
