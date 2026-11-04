import { join, resolve, sep } from "node:path";

import type { BlogConfig } from "./types.js";

export function joinPath(basePath: string, rest: string): string {
  const clean = rest.startsWith("/") ? rest : `/${rest}`;
  if (basePath === "") return clean === "/" ? "/" : clean;
  return `${basePath}${clean === "/" ? "" : clean}`;
}

function withSlash(path: string): string {
  if (path.endsWith("/")) return path;
  return `${path}/`;
}

function withoutSlash(path: string): string {
  if (path.endsWith("/")) return path.slice(0, -1);
  return path;
}

export function canonicalPath(config: BlogConfig, path: string): string {
  if (path === "/") return "/";
  if ((path.split("/").pop() ?? "").includes(".")) return path;
  if (config.trailingSlash) return withSlash(path);
  return withoutSlash(path);
}

export function pageUrl(config: BlogConfig, path: string): string {
  return `${config.origin}${canonicalPath(config, pagePath(config, path))}`;
}

export function absoluteUrl(config: BlogConfig, url: string): string {
  return url.startsWith("/") && !url.startsWith("//") ? `${config.origin}${url}` : url;
}

export function pagePath(config: BlogConfig, path: string): string {
  return joinPath(config.basePath, path);
}

export function outputFile(outDir: string, urlPath: string, trailingSlash = true): string {
  let decoded: string;
  try { decoded = decodeURIComponent(urlPath); } catch { throw new Error("Invalid output URL path encoding."); }
  if (!urlPath.startsWith("/") || urlPath.startsWith("//") || /[\\?#\u0000-\u0020%]/.test(decoded) || decoded.split("/").some(part => part === "." || part === "..")) throw new Error(`Unsafe output URL path: ${urlPath}`);
  const clean = decoded.replace(/^\//, "").replace(/\/$/, "");
  const leaf = clean.split("/").pop() ?? "";
  const relative = clean === "" ? "index.html" : leaf.includes(".") ? clean : trailingSlash ? `${clean}/index.html` : `${clean}.html`;
  const base = resolve(outDir), file = resolve(base, relative);
  if (!file.startsWith(`${base}${sep}`)) throw new Error("Output path escapes its directory.");
  return join(outDir, relative);
}
