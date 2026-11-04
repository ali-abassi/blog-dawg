import { seoElements, seoHtml, seoReadableElements, type SeoElement } from "./seo-html.js";

import { canonicalPath } from "./urls.js";
import { countWords } from "./util.js";
import type { BlogConfig, GateIssue } from "./types.js";

function issue(code: string, path: string, message: string): GateIssue {
  return { code, message, path };
}

export function pageLinks(html: string): string[] {
  return seoReadableElements(seoHtml(html)).filter(node => node.tag === "a").map(node => node.attributes.get("href") ?? "");
}

interface LinkDocument { links: string[]; anchors: Set<string> }
class LinkIndex {
  private documents = new Map<string, LinkDocument>();
  read(path: string, html: string): LinkDocument {
    const cached = this.documents.get(path); if (cached) return cached;
    const links: string[] = [], anchors = new Set<string>();
    for (const node of seoReadableElements(seoHtml(html))) {
      if (node.attributes.has("id")) anchors.add(node.attributes.get("id")!);
      if (node.tag === "a") {
        links.push(node.attributes.get("href") ?? "");
        if (node.attributes.has("name")) anchors.add(node.attributes.get("name")!);
      }
    }
    const document = { links, anchors }; this.documents.set(path, document); return document;
  }
}

function isExternal(href: string): boolean {
  return /^(https?:|mailto:|tel:)/i.test(href);
}

function stripHash(href: string): { path: string; hash: string } {
  const hashIndex = href.indexOf("#");
  if (hashIndex === -1) return { path: href, hash: "" };
  return { path: href.slice(0, hashIndex), hash: href.slice(hashIndex + 1) };
}

function resolveHref(pagePath: string, href: string): string {
  const url = new URL(href, `https://blogdawg.invalid${pagePath}`);
  return `${url.pathname}${url.hash}`;
}
function localHref(config: BlogConfig, href: string): string | null {
  try {
    const url = new URL(href, config.origin);
    return url.origin === config.origin ? `${url.pathname}${url.search}${url.hash}` : null;
  } catch { return null; }
}

function anchorExists(anchors: Set<string>, hash: string): boolean {
  let decoded = hash; try { decoded = decodeURIComponent(hash); } catch { return false; }
  return anchors.has(decoded);
}

function selfAnchorIssue(pagePath: string, anchors: Set<string>, href: string): GateIssue[] {
  if (!href.startsWith("#") || anchorExists(anchors, href.slice(1))) return [];
  return [issue("BROKEN-LINK", pagePath, `anchor ${href} has no matching id.`)];
}

function linkIssues(config: BlogConfig, pagePath: string, html: string, known: Set<string>, pages: Map<string, string>, skip: Set<string>, index: LinkIndex): GateIssue[] {
  const issues: GateIssue[] = [], document = index.read(pagePath, html);
  for (const href of document.links) {
    if (href === "") continue;
    if (isExternal(href) || href.startsWith("//")) { const local = localHref(config, href); if (local !== null) issues.push(...hrefIssues(config, pagePath, local, known, pages, skip, index)); continue; }
    if (href.startsWith("#")) issues.push(...selfAnchorIssue(pagePath, document.anchors, href));
    else issues.push(...hrefIssues(config, pagePath, href, known, pages, skip, index));
  }
  return issues;
}

function hashIssues(pages: Map<string, string>, pagePath: string, path: string, hash: string, index: LinkIndex): GateIssue[] {
  if (hash === "") return [];
  const target = pages.get(path) ?? "";
  if (target !== "" && !anchorExists(index.read(path, target).anchors, hash)) return [issue("BROKEN-LINK", pagePath, `anchor #${hash} missing on ${path}.`)];
  return [];
}

function hrefIssues(config: BlogConfig, pagePath: string, href: string, known: Set<string>, pages: Map<string, string>, skip: Set<string>, index: LinkIndex): GateIssue[] {
  const { path, hash } = stripHash(resolveHref(pagePath, href));
  if (skip.has(path) || config.hostPaths.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) return [];
  if (!known.has(path)) return [issue("BROKEN-LINK", pagePath, `links to missing page ${path}.`)];
  if (path !== canonicalPath(config, path)) {
    return [issue("MIXED-CANONICAL", pagePath, `links to ${path} instead of canonical ${canonicalPath(config, path)}.`)];
  }
  return hashIssues(pages, pagePath, path, hash, index);
}

function brokenLinks(config: BlogConfig, pages: Map<string, string>, known: Set<string>, skip: Set<string>, index: LinkIndex): GateIssue[] {
  const issues: GateIssue[] = [];
  for (const [pagePath, html] of pages) issues.push(...linkIssues(config, pagePath, html, known, pages, skip, index));
  return issues;
}
export function brokenLinkGate(config: BlogConfig, pages: Map<string, string>, known: Set<string>, skip: Set<string>): GateIssue[] {
  return brokenLinks(config, pages, known, skip, new LinkIndex());
}

function countableHref(href: string): boolean {
  return href !== "" && !isExternal(href) && !href.startsWith("#");
}

function inlinkTarget(pages: Map<string, string>, pagePath: string, href: string, origin: string): string {
  if (isExternal(href) || href.startsWith("//")) {
    try { const url = new URL(href, origin); if (url.origin !== origin) return ""; href = `${url.pathname}${url.search}${url.hash}`; } catch { return ""; }
  }
  if (!countableHref(href)) return "";
  const { path } = stripHash(resolveHref(pagePath, href));
  if (path === pagePath || !pages.has(path)) return "";
  return path;
}

function inlinkCounts(pages: Map<string, string>, origin: string, index: LinkIndex): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [pagePath, html] of pages) {
    for (const href of index.read(pagePath, html).links) {
      const path = inlinkTarget(pages, pagePath, href, origin);
      if (path !== "") counts.set(path, (counts.get(path) ?? 0) + 1);
    }
  }
  return counts;
}

function orphans(pages: Map<string, string>, roots: Set<string>, origin: string, index: LinkIndex): GateIssue[] {
  const counts = inlinkCounts(pages, origin, index);
  const issues: GateIssue[] = [];
  for (const pagePath of pages.keys()) {
    if (roots.has(pagePath)) continue;
    if ((counts.get(pagePath) ?? 0) === 0) issues.push(issue("ORPHAN", pagePath, "no internal page links here."));
  }
  return issues;
}

export function orphanGate(pages: Map<string, string>, roots: Set<string>, origin = ""): GateIssue[] {
  return orphans(pages, roots, origin, new LinkIndex());
}
export function linkGates(config: BlogConfig, pages: Map<string, string>, known: Set<string>, skip: Set<string>, roots: Set<string>): GateIssue[] {
  const index = new LinkIndex();
  return [...brokenLinks(config, pages, known, skip, index), ...orphans(pages, roots, config.origin, index)];
}

function altIssues(pagePath: string, root: SeoElement): GateIssue[] {
  const missing = seoReadableElements(root).filter(node => node.tag === "img" && !node.attributes.has("alt")).length;
  return missing ? [issue("MISSING-ALT", pagePath, `${missing} image${missing === 1 ? " is" : "s are"} missing alt text.`)] : [];
}

function canonicalIssues(config: BlogConfig, pagePath: string, root: SeoElement, expectedUrls: Map<string, string>): GateIssue[] {
  const canonical = seoElements(root).filter(node => node.tag === "link" && (node.attributes.get("rel") ?? "").toLowerCase().split(/\s+/).includes("canonical"));
  const href = canonical[0]?.attributes.get("href");
  if (canonical.length !== 1 || !href) return [issue("MIXED-CANONICAL", pagePath, "no canonical link emitted.")];
  const issues: GateIssue[] = [], expected = expectedUrls.get(pagePath) ?? `${config.origin}${pagePath}`;
  if (href !== expected) issues.push(issue("MIXED-CANONICAL", pagePath, `canonical ${href} differs from ${expected}.`));
  try { const url = new URL(href); if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hash) throw new Error(); }
  catch { issues.push(issue("MIXED-CANONICAL", pagePath, `canonical ${href} must be an absolute HTTP(S) URL without credentials or a fragment.`)); }
  return issues;
}

export function altGate(pages: Map<string, string>): GateIssue[] {
  const issues: GateIssue[] = [];
  for (const [path, html] of pages) issues.push(...altIssues(path, seoHtml(html)));
  return issues;
}

export function canonicalGate(config: BlogConfig, pages: Map<string, string>, expectedUrls = new Map<string, string>()): GateIssue[] {
  const issues: GateIssue[] = [];
  for (const [path, html] of pages) issues.push(...canonicalIssues(config, path, seoHtml(html), expectedUrls));
  return issues;
}

export function documentGates(config: BlogConfig, pages: Map<string, string>, expectedUrls = new Map<string, string>()): GateIssue[] {
  const alt: GateIssue[] = [], canonical: GateIssue[] = [];
  for (const [path, html] of pages) {
    const root = seoHtml(html);
    alt.push(...altIssues(path, root));
    canonical.push(...canonicalIssues(config, path, root, expectedUrls));
  }
  return [...alt, ...canonical];
}

function mainText(html: string): string {
  const match = /<main[^>]*>([\s\S]*?)<\/main>/.exec(html);
  return match ? match[1] ?? "" : "";
}

function bareHref(tag: string): string {
  const href = /href="(https?:[^"]+)"/.exec(tag);
  if (!href || /rel="[^"]*noopener[^"]*"/.test(tag)) return "";
  return href[1] ?? "";
}

function bareExternalLink(html: string): string {
  for (const tag of html.match(/<a\s[^>]*>/g) ?? []) {
    const bare = bareHref(tag);
    if (bare !== "") return bare;
  }
  return "";
}

function pageWarnings(pagePath: string, html: string): GateIssue[] {
  const warnings: GateIssue[] = [];
  if (Buffer.byteLength(html, "utf8") > 150 * 1024) {
    warnings.push(issue("LARGE-PAGE", pagePath, "HTML exceeds 150KB."));
  }
  const bare = bareExternalLink(html);
  if (bare !== "") warnings.push(issue("EXTERNAL-REL", pagePath, `external link ${bare} without rel="noopener".`));
  return warnings;
}

export function linkWarnings(pages: Map<string, string>, homePath: string): GateIssue[] {
  const warnings: GateIssue[] = [];
  for (const [pagePath, html] of pages) warnings.push(...pageWarnings(pagePath, html));
  const home = pages.get(homePath);
  if (home && countWords(mainText(home)) < 150) {
    warnings.push(issue("THIN-HOME", homePath, "homepage main content is under 150 words."));
  }
  return warnings;
}
