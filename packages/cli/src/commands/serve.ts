import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { join, resolve, sep } from "node:path";
import { runBuild } from "./build.js";
import { loadConfig } from "../core/config.js";
import { handleLeadRequest } from "../core/lead-server.js";
import { checkRedirectOutput, loadRedirects, redirectForRequest, type RedirectRule } from "../core/redirects.js";
import { UsageError, envelope, flag, hasFlag, resolveRoot, say, type Envelope, type Flags } from "./shared.js";

import { commandFlags } from "./io.js";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".xml": "application/xml; charset=utf-8", ".xsl": "application/xslt+xml; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".pdf": "application/pdf",
};
function contentType(path: string): string { return TYPES[path.slice(path.lastIndexOf("."))] ?? "application/octet-stream"; }
function cleanPath(urlPath: string): string { return urlPath.split("?")[0] ?? "/"; }
function dirIndex(local: string): string | null {
  if (!existsSync(local) || !statSync(local).isDirectory()) return null;
  const index = join(local, "index.html");
  return existsSync(index) && statSync(index).isFile() ? index : null;
}
function plainFile(local: string): string | null {
  const base = local.replace(/\/+$/, "");
  for (const file of [base, `${base}.html`, join(base, "index.html")]) if (existsSync(file) && statSync(file).isFile()) return file;
  return null;
}
function resolveFile(outDir: string, urlPath: string): string | null {
  const decoded = decodeURIComponent(cleanPath(urlPath));
  if (decoded.includes("\0") || decoded.includes("\\") || decoded.startsWith("//") || decoded.split("/").some((part) => part === "..")) return null;
  const base = realpathSync(outDir), local = resolve(base, `.${decoded}`);
  if (local !== base && !local.startsWith(`${base}${sep}`)) return null;
  const file = dirIndex(local) ?? plainFile(local);
  if (!file) return null;
  const realFile = realpathSync(file);
  return realFile.startsWith(`${base}${sep}`) ? file : null;
}
function needsSlash(clean: string): boolean { return !clean.endsWith("/") && !clean.split("/").pop()?.includes("."); }
function serveMissing(outDir: string, response: ServerResponse): void {
  const missing = resolveFile(outDir, "/404.html");
  response.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
  response.end(missing ? readFileSync(missing) : "Not found.");
}
function handler(outDir: string, trailingSlash: boolean, redirects: RedirectRule[], request: IncomingMessage, response: ServerResponse): void {
  if (request.method !== "GET" && request.method !== "HEAD") { response.writeHead(405, { Allow: "GET, HEAD" }); response.end("Method not allowed."); return; }
  const redirect = redirectForRequest(redirects, request.url ?? "/");
  if (redirect) { response.writeHead(redirect.status, { Location: redirect.location }); response.end(); return; }
  const clean = cleanPath(request.url ?? "/");
  let file: string | null;
  try { file = resolveFile(outDir, clean); } catch { response.writeHead(400); response.end("Invalid URL."); return; }
  if (!file) { serveMissing(outDir, response); return; }
  const query = (request.url ?? "").slice(clean.length);
  if (trailingSlash && needsSlash(clean)) { response.writeHead(302, { Location: `${clean}/${query}` }); response.end(); return; }
  if (!trailingSlash && clean !== "/" && clean.endsWith("/") && file === `${resolve(realpathSync(outDir), `.${decodeURIComponent(clean).replace(/\/+$/, "")}`)}.html`) {
    response.writeHead(307, { Location: `${clean.replace(/\/+$/, "")}${query}` }); response.end(); return;
  }
  response.writeHead(200, { "Content-Type": contentType(file), "X-Content-Type-Options": "nosniff" });
  response.end(readFileSync(file));
}
export function createPreviewServer(root: string, outDir: string, trailingSlash: boolean, collectLeads = false): Server {
  const redirects = loadRedirects(root);
  checkRedirectOutput(redirects, outDir, trailingSlash);
  return createServer((request, response) => {
    void handleLeadRequest(root, collectLeads, request, response, outDir).then((handled) => {
      if (!handled) handler(outDir, trailingSlash, redirects, request, response);
    }).catch(() => { if (!response.headersSent) response.writeHead(500); response.end("Preview request failed."); });
  });
}
export async function runServe(positional: string[], flags: Flags, json: boolean): Promise<Envelope> {
  commandFlags(flags, "serve", ["out", "port"], ["build", "collect-leads"]);
  if (positional.length > 1 || positional.length && flags.values.has("out")) throw new UsageError("serve takes one output directory, positional or --out.");
  const root = resolveRoot(flags), trailingSlash = loadConfig(root).trailingSlash;
  const outDir = resolve(positional[0] ?? flag(flags, "out", join(root, "dist")));
  if (hasFlag(flags, "build")) {
    const built = await runBuild([], { values: new Map([["root", root], ["out", outDir]]), bools: new Set() }, true);
    if (!built.ok) throw new UsageError("build failed; not serving.");
  }
  if (!existsSync(outDir) || !statSync(outDir).isDirectory()) throw new UsageError(`${outDir} does not exist — run "blogdawg build --out ${outDir}" first.`);
  const port = Number(flag(flags, "port", "4177")), collectLeads = hasFlag(flags, "collect-leads");
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError("--port must be an integer from 0 to 65535.");
  const out = envelope("serve");
  return new Promise((resolveResult, reject) => {
    const server = createPreviewServer(root, outDir, trailingSlash, collectLeads);
    server.once("error", (error: NodeJS.ErrnoException) => reject(error.code === "EADDRINUSE" ? new Error(`Port ${port} is already in use. Pick another with --port.`) : error));
    server.listen(port, "127.0.0.1", () => {
      const address = server.address(), actualPort = typeof address === "object" && address ? address.port : port;
      const url = `http://localhost:${actualPort}/`;
      out.data = { out: outDir, port: actualPort, url, collectLeads, localPreview: true };
      say(json, `Blog Dawg: serving ${outDir} at ${url} (Ctrl-C to stop).`);
      if (collectLeads) say(json, "Local opt-in collection enabled. Requests stay in .blogdawg/leads.jsonl; no subscriptions or email delivery.");
      resolveResult(out);
    });
  });
}
