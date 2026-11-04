import { ancestorIdentities, directoryIdentity, safeOutputFile } from "./files.js";

import { randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, constants, existsSync, closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { LOCAL_LEAD_ENDPOINT, readGrowth, resolveOptin, growthLocalAssetPath, type Optin } from "./growth.js";
import { loadSite } from "./site.js";
import { outputFile } from "./urls.js";
import { seoElements, seoHtml } from "./seo-html.js";
import { escapeAttr, escapeHtml } from "./util.js";
import { stateDir, STATE_DIR } from "./state.js";

interface Receipt { root: string; message: string; resource: string; article: string; expires: number }
const receipts = new Map<string, Receipt>();
const RECEIPT_PREFIX = "/__blogdawg/receipt/";

interface Lead { email: string; post: string; created: string; consent: true; scope: string; key: string }
export interface LeadMetadata { count: number; first: string; latest: string; posts: string[] }
function storage(root: string, create = false): string {
  const directory = stateDir(resolve(root));
  safeOutputFile(join(directory, "leads.jsonl"));
  if (existsSync(directory) && (lstatSync(directory).isSymbolicLink() || !lstatSync(directory).isDirectory())) throw new Error("Lead storage must be a private directory, not a symlink.");
  if (create) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    chmodSync(directory, 0o700);
    const ignore = safeOutputFile(join(directory, ".gitignore"));
    if (existsSync(ignore) && lstatSync(ignore).isSymbolicLink()) throw new Error("Lead storage ignore file must not be a symlink.");
    writeFileSync(ignore, "*\n!.gitignore\n", { mode: 0o600 });
  }
  const file = join(directory, "leads.jsonl");
  if (existsSync(file) && (lstatSync(file).isSymbolicLink() || !lstatSync(file).isFile())) throw new Error("Lead storage file must be a regular file.");
  return file;
}
function leads(root: string): Lead[] {
  const file = storage(root);
  if (!existsSync(file)) return [];
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  let contents: string;
  try { contents = readFileSync(fd, "utf8"); } finally { closeSync(fd); }
  const rows: Lead[] = [];
  for (const line of contents.split("\n").filter(Boolean)) {
    let raw: unknown;
    try { raw = JSON.parse(line); } catch { throw new Error("Lead storage contains invalid JSON; recover it before collecting more requests."); }
    if (raw === null || typeof raw !== "object") throw new Error("Lead storage contains an invalid record.");
    const item = raw as Record<string, unknown>;
    if (typeof item.email !== "string" || typeof item.post !== "string" || typeof item.created !== "string" || typeof item.scope !== "string" || typeof item.key !== "string" || item.consent !== true) throw new Error("Lead storage contains an invalid record.");
    rows.push({ email: item.email, post: item.post, created: item.created, scope: item.scope, key: item.key, consent: true });
  }
  return rows;
}
export function leadMetadata(root: string): LeadMetadata {
  const rows = leads(root);
  return { count: rows.length, first: rows[0]?.created ?? "", latest: rows[rows.length - 1]?.created ?? "", posts: [...new Set(rows.map((item) => item.post))] };
}
function csvCell(value: string): string {
  const safe = /^[=+@\-\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
export function exportLeads(root: string, output: string): number {
  if (output === "-" || output.trim() === "") throw new Error("Lead export needs a file path; email addresses are never printed.");
  const file = resolve(output), rootPath = resolve(root);
  const privateExports = resolve(stateDir(rootPath), "exports");
  if (file.startsWith(`${rootPath}${sep}`) && !file.startsWith(`${privateExports}${sep}`)) throw new Error("Export private leads outside the blog root or into .blogdawg/exports/. Custom build directories can be public.");
  for (const folder of ["dist", "static", "content"]) {
    const forbidden = resolve(rootPath, folder);
    if (file === forbidden || file.startsWith(`${forbidden}${sep}`)) throw new Error("Export private leads outside dist/, static/ and content/.");
  }
  safeOutputFile(file);
  if (existsSync(file)) throw new Error("Export destination already exists; choose a new private file.");

  const parent = dirname(file);
  if (!existsSync(parent)) throw new Error("Export destination directory does not exist.");
  const realFile = join(realpathSync(parent), file.slice(parent.length + 1));
  const realRoot = realpathSync(rootPath);
  if (realFile.startsWith(`${realRoot}${sep}`) && !realFile.startsWith(`${realRoot}${sep}${STATE_DIR}${sep}exports${sep}`)) throw new Error("Export destination resolves inside the blog root outside private exports.");
  for (const folder of ["dist", "static", "content"]) {
    const candidate = join(rootPath, folder);
    const forbidden = existsSync(candidate) ? realpathSync(candidate) : resolve(candidate);
    if (realFile === forbidden || realFile.startsWith(`${forbidden}${sep}`)) throw new Error("Export private leads outside published assets.");
  }
  const ancestors = ancestorIdentities(parent), rootIdentity = directoryIdentity(rootPath);
  const privateDir = join(stateDir(rootPath), "exports");
  const insidePrivate = existsSync(privateDir) && ancestors.has(directoryIdentity(privateDir));
  if (ancestors.has(rootIdentity) && !insidePrivate) throw new Error("Private lead export is inside the blog root.");
  const active = new Set<string>(); let visited = 0;
  function inspect(path: string): void {
    if (++visited > 25000 || active.size > 128) throw new Error("Cannot establish private export safety: static assets exceed traversal bounds.");
    const stat = statSync(path);
    if (!stat.isDirectory()) return;
    const identity = directoryIdentity(path);
    if (ancestors.has(identity)) throw new Error("Private lead export is reachable through published static assets.");
    if (active.has(identity)) throw new Error("Cannot establish private export safety: static alias cycle.");
    active.add(identity); for (const name of readdirSync(path)) inspect(join(path, name)); active.delete(identity);
  }
  if (existsSync(join(rootPath, "static"))) inspect(join(rootPath, "static"));
  const rows = leads(root);
  const body = ["email,post,created,consent,scope,key", ...rows.map((item) => [item.email, item.post, item.created, "true", item.scope, item.key].map(csvCell).join(","))].join("\n") + "\n";
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { writeFileSync(fd, body); } finally { closeSync(fd); }
  return rows.length;
}
function save(root: string, email: string, post: string, form: Optin): boolean {
  if (leads(root).some((item) => item.email.toLowerCase() === email.toLowerCase())) return false;
  const file = storage(root, true);
  const record: Lead = { email, post, created: new Date().toISOString(), consent: true, scope: form.scope, key: form.key };
  const fd = openSync(file, constants.O_APPEND | constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  try { appendFileSync(fd, `${JSON.stringify(record)}\n`); chmodSync(file, 0o600); } finally { closeSync(fd); }
  return true;
}
function html(message: string, resource = "", article = "/"): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Blog Dawg local preview</title><style>body{font:18px/1.6 system-ui;max-width:640px;margin:12vh auto;padding:24px;color:#19232c}a{color:#176250}h1{line-height:1.2}</style><main><p>Blog Dawg · local preview</p><h1 role="status">${escapeHtml(message)}</h1><p>This request stays on this computer. You have not been subscribed, and no email has been sent.</p>${resource ? `<p><a href="${escapeAttr(resource)}">Open your resource</a></p>` : ""}<p><a href="${escapeAttr(article)}">Return to the article</a></p></main></html>`;
}
function reply(request: IncomingMessage, response: ServerResponse, status: number, message: string, resource = "", duplicate = false, article = "/"): void {
  const json = request.headers.accept?.includes("application/json");
  response.writeHead(status, { "Content-Type": json ? "application/json; charset=utf-8" : "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'" });
  response.end(json ? JSON.stringify({ ok: status < 400, message, localPreview: true, subscribed: false, emailSent: false, resource, duplicate }) : html(message, resource, article));
}
function localRequest(request: IncomingMessage): boolean {
  const host = request.headers.host ?? "";
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) return false;
  const origin = request.headers.origin;
  if (origin && origin !== `http://${host}`) return false;
  return request.headers["sec-fetch-site"] !== "cross-site";
}
async function input(request: IncomingMessage): Promise<Record<string, unknown>> {
  let body = "";
  for await (const chunk of request) {
    body += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    if (Buffer.byteLength(body) > 16_384) throw new Error("Request too large.");
  }
  const type = (request.headers["content-type"] ?? "").split(";")[0]?.trim();
  if (type === "application/json") {
    let raw: unknown;
    try { raw = JSON.parse(body); } catch { throw new Error("Malformed JSON request."); }
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Request must be a JSON object.");
    return raw as Record<string, unknown>;
  }
  if (type !== "application/x-www-form-urlencoded") throw new Error("Use a form or application/json request.");
  const params = new URLSearchParams(body);
  for (const key of ["email", "post", "consent"]) if (params.getAll(key).length > 1) throw new Error("Duplicate form fields are not accepted.");
  return Object.fromEntries(params);
}
function validated(raw: Record<string, unknown>): { email: string; post: string } {
  if (raw.consent !== "yes" && raw.consent !== true) throw new Error("Please agree to the privacy policy before continuing.");
  if (typeof raw.email !== "string" || typeof raw.post !== "string") throw new Error("Email and article are required.");
  const email = raw.email.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@<>\u0000-\u001f]+@[^\s@<>\u0000-\u001f]+\.[^\s@<>\u0000-\u001f]+$/.test(email)) throw new Error("Enter a valid email address.");
  if (!/^[a-z0-9]+(?:[a-z0-9/-]*[a-z0-9])?$/.test(raw.post) || raw.post.includes("//")) throw new Error("Choose a valid article.");
  return { email, post: raw.post };
}

function servedResourceAvailable(outDir: string, url: string): boolean {
  try {
    const pathname = decodeURIComponent(url.split(/[?#]/)[0] ?? "");
    if (!pathname.startsWith("/") || pathname.startsWith("//") || /[\\\u0000-\u001f]/.test(pathname) || pathname.includes("%") || pathname.split("/").some((part) => part === "." || part === "..")) return false;
    const base = realpathSync(outDir), local = resolve(base, `.${pathname}`);
    if (!local.startsWith(`${base}${sep}`) || !existsSync(local)) return false;
    const realFile = realpathSync(local);
    return realFile.startsWith(`${base}${sep}`) && lstatSync(realFile).isFile();
  } catch { return false; }
}

function previewArticle(request: IncomingMessage, outDir: string, slug: string, canonical: string, trailingSlash: boolean): string {
  const referer = request.headers.referer;
  if (!referer) return canonical;
  try {
    const url = new URL(referer), suffix = `/${slug}${trailingSlash ? "/" : ""}`;
    if (url.origin !== `http://${request.headers.host}` || !url.pathname.endsWith(suffix)) return canonical;
    const file = outputFile(outDir, url.pathname, trailingSlash), base = realpathSync(outDir), real = realpathSync(file);
    if (!real.startsWith(`${base}${sep}`) || !statSync(real).isFile() || statSync(real).size > 2 * 1024 * 1024) return canonical;
    const forms = seoElements(seoHtml(readFileSync(real, "utf8"))).filter(node => node.tag === "form" && node.attributes.get("action") === LOCAL_LEAD_ENDPOINT && node.attributes.get("method")?.toLowerCase() === "post");
    const matching = forms.some(form => seoElements(form).some(node => node.tag === "input" && node.attributes.get("name") === "post" && node.attributes.get("value") === slug));
    return matching ? url.pathname : canonical;
  } catch { return canonical; }
}

export async function handleLeadRequest(root: string, enabled: boolean, request: IncomingMessage, response: ServerResponse, outDir: string): Promise<boolean> {
  const pathname = (request.url ?? "/").split("?")[0];
  if (pathname !== LOCAL_LEAD_ENDPOINT && !pathname?.startsWith(RECEIPT_PREFIX)) return false;
  if (!enabled) { reply(request, response, 503, "Local collection is disabled. Start preview with --collect-leads."); return true; }
  if (!localRequest(request)) { reply(request, response, 403, "Use this computer's localhost preview to submit a request."); return true; }
  if (pathname?.startsWith(RECEIPT_PREFIX)) {
    const receipt = receipts.get(pathname.slice(RECEIPT_PREFIX.length));
    if (request.method !== "GET") { reply(request, response, 405, "Open the confirmation with GET."); return true; }
    if (!receipt || receipt.root !== resolve(root) || receipt.expires < Date.now()) { reply(request, response, 410, "This preview confirmation has expired. Your saved request is unaffected."); return true; }
    reply(request, response, 200, receipt.message, receipt.resource, false, receipt.article); return true;
  }
  if (request.method === "GET") {
    try {
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ localPreview: true, ...leadMetadata(root) }));
    } catch { response.writeHead(500); response.end("Unable to read local lead metadata."); }
    return true;
  }
  if (request.method !== "POST") { reply(request, response, 405, "Use POST to submit an opt-in."); return true; }
  let data: { email: string; post: string };
  try { data = validated(await input(request)); } catch (error) { reply(request, response, 400, error instanceof Error ? error.message : "Invalid request."); return true; }
  try {
    const site = loadSite(root), post = site.posts.find((item) => item.slug === data.post && !item.draft);
    if (!post) { reply(request, response, 400, "This article is unavailable."); return true; }
    const form = resolveOptin(readGrowth(root), post);
    if (!form || form.endpoint !== LOCAL_LEAD_ENDPOINT) { reply(request, response, 400, "This article has no active local preview form."); return true; }
    const canonical = `${site.config.basePath}/${post.slug}${site.config.trailingSlash ? "/" : ""}`;
    const article = previewArticle(request, outDir, post.slug, canonical, site.config.trailingSlash);
    const suffix = `/${post.slug}${site.config.trailingSlash ? "/" : ""}`, selectedBase = article.slice(0, -suffix.length);
    const resource = form.resource.startsWith(`${site.config.basePath}/`) ? `${selectedBase}${form.resource.slice(site.config.basePath.length)}` : form.resource;
    if (form.resource.startsWith("/") && (!growthLocalAssetPath(root, site.config, form.resource) || !servedResourceAvailable(outDir, resource))) {
      reply(request, response, 503, "The promised resource is unavailable. Your request has not been saved."); return true;
    }
    const added = save(root, data.email, data.post, form);
    const message = added ? "Your request was saved locally." : "Your request is already saved locally.";
    if (request.headers.accept?.includes("application/json")) reply(request, response, 200, message, resource, !added, article);
    else {

      for (const [key, receipt] of receipts) if (receipt.expires < Date.now()) receipts.delete(key);
      while (receipts.size >= 64) receipts.delete(receipts.keys().next().value!);
      const id = randomUUID();
      receipts.set(id, { root: resolve(root), message, resource, article, expires: Date.now() + 15 * 60_000 });
      response.writeHead(303, { Location: `${RECEIPT_PREFIX}${id}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }); response.end();
    }
  } catch { reply(request, response, 500, "Your request could not be saved. Please try again after checking local storage."); }
  return true;
}
