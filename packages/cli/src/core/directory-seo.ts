import { existsSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { safeOutputFile } from "./files.js";
import type { GateIssue } from "./types.js";
import { decodeHTML } from "entities";
import { directoryRoutePolicy } from "./directory-routes.js";
import { directoryEntries, directoryListings, directoryPath } from "./directory.js";
import { seoElements, seoHtml, seoReadableElements, seoText } from "./seo-html.js";
import type { SeoCheck } from "./seo.js";
import type { Site } from "./site.js";

export function directoryDocuments(site: Site): { path: string; title: string; type: string; index: boolean }[] {
  return (site.config.directories ?? []).flatMap(directory => [...directoryListings(site, directory).map(listing => ({ path: listing.path, title: listing.title, type: "CollectionPage", index: directoryRoutePolicy(directory, listing).index })), ...directoryEntries(site, directory).map(row => ({ path: directoryPath(site, row.path), title: row.title, type: "WebPage", index: true }))]);
}
function schemaNodes(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(schemaNodes);
  if (!value || typeof value !== "object") return [];
  const object = value as Record<string, unknown>;
  return [object, ...schemaNodes(object["@graph"])];
}
export function directorySeoChecks(site: Site, pages: Map<string, string>): SeoCheck[] {
  return directoryDocuments(site).flatMap(doc => {
    const output = pages.get(doc.path);
    if (!output) return [{ path: doc.path, group: "Directory", check: "Rendered directory document", status: "unknown", message: "Output omitted; rendered checks did not run.", fix: "Resolve publishing gate errors.", source: "" }];
    const tree = seoHtml(output), elements = seoElements(tree), head = elements.find(node => node.tag === "head");
    const metadata = head ? seoElements(head).filter(node => { for (let parent = node.parent; parent; parent = parent.parent) if (["template", "noscript"].includes(parent.tag)) return false; return true; }) : [];
    const titles = metadata.filter(node => node.tag === "title"), descriptions = metadata.filter(node => node.tag === "meta" && node.attributes.get("name")?.toLowerCase() === "description");
    const headings = seoReadableElements(tree).filter(node => node.tag === "h1"), schemas: Record<string, unknown>[] = [];
    let valid = true;
    for (const script of metadata.filter(node => node.tag === "script" && node.attributes.get("type") === "application/ld+json")) {
      try { schemas.push(...schemaNodes(JSON.parse(script.children.filter(child => typeof child === "string").join("")))); } catch { valid = false; }
    }
    const robots = metadata.filter(node => node.tag === "meta" && ["robots", "googlebot"].includes(node.attributes.get("name")?.toLowerCase() ?? "")).map(node => node.attributes.get("content") ?? "").join(",");
    const hasNoindex = /(?:^|[\s,;])(?:noindex|none)(?:$|[\s,;])/i.test(robots);
    const hasNofollow = /(?:^|[\s,;])(?:nofollow|none)(?:$|[\s,;])/i.test(robots);
    const hasFollow = /(?:^|[\s,;])follow(?:$|[\s,;])/i.test(robots);
    const checks: [string, boolean, string][] = [
      ["Directory title", titles.length === 1 && decodeHTML(titles[0]!.children.filter(child => typeof child === "string").join("")).trim() !== "", "Render one nonempty title in the document head."],
      ["Directory description", descriptions.length === 1 && Boolean(descriptions[0]?.attributes.get("content")?.trim()), "Render one specific meta description."],
      ["Directory heading", headings.length === 1 && seoText(headings[0]!).trim() !== "", "Render one visible H1."],
      ["Directory indexing", doc.index ? !hasNoindex : hasNoindex && hasFollow && !hasNofollow, doc.index ? "Remove noindex from indexable directory pages." : "Render noindex, follow for this utility browse page."],
      ["Directory schema", valid && schemas.some(node => node["@type"] === doc.type && node.url === `${site.config.origin}${doc.path}`), `Render valid ${doc.type} structured data matching the canonical URL.`],
    ];
    return checks.map(([name, pass, fix]): SeoCheck => ({ path: doc.path, group: "Directory", check: name, status: pass ? "green" : "red", message: pass ? `${name} checked in rendered HTML; indexing and rankings remain unverified.` : fix, fix: pass ? "" : fix, source: "https://developers.google.com/search/docs/fundamentals/seo-starter-guide" }));
  });
}

export function directoryAssetIssues(site: Site): { errors: GateIssue[]; warnings: GateIssue[] } {
  const errors: GateIssue[] = [], warnings: GateIssue[] = [];
  for (const directory of site.config.directories ?? []) for (const row of directoryEntries(site, directory)) {
    const image = typeof row.data.image === "string" ? row.data.image : "";
    const sources = [image, ...seoElements(seoHtml(row.html)).filter(node => node.tag === "img").map(node => node.attributes.get("src") ?? "")];
    for (const source of new Set(sources.filter(src => src.startsWith("/") && !src.startsWith("//")))) {
      const path = directoryPath(site, row.path), prefix = `${site.config.basePath}/`;
      let local: string;
      try { local = decodeURIComponent(new URL(source, site.config.origin).pathname); } catch { errors.push({ code: "DIRECTORY-IMAGE", path, message: `Invalid image path: ${source}` }); continue; }
      if (!local.startsWith(prefix)) { warnings.push({ code: "DIRECTORY-IMAGE-HOST", path, message: `Image outside the blog mount needs host verification: ${source}` }); continue; }
      try {
        const file = safeOutputFile(join(site.root, "static", local.slice(prefix.length)));
        if (!file.startsWith(`${resolve(site.root, "static")}${sep}`) || /[\\\u0000-\u0020]/.test(local) || !existsSync(file) || !statSync(file).isFile()) throw new Error("missing");
        if (statSync(file).size > 512 * 1024) warnings.push({ code: "DIRECTORY-IMAGE-SIZE", path, message: `Image exceeds 512 KiB; compress or resize before publishing: ${source}` });
      } catch { errors.push({ code: "DIRECTORY-IMAGE", path, message: `Local directory image must exist as a regular static file: ${source}` }); }
    }
  }
  return { errors, warnings };
}
