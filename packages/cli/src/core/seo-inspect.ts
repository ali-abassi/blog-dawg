import sax, { type QualifiedTag } from "sax";
import { seoElements, seoHtml, seoText, type SeoElement } from "./seo-html.js";

export interface InspectPage { path: string; canonical: string | null; index: boolean; sitemap?: boolean }
export interface InspectCheck { check: string; status: "pass" | "warning" | "fail" | "unknown"; path: string; message: string }
export interface InspectResult { target: string; observedAt: string; environment: "configured-origin" | "preview"; requests: number; checks: InspectCheck[]; limitations: string[] }
interface Download { url: string; status: number; headers: Headers; body: string; redirects: string[] }
const MAX_BYTES = 2 * 1024 * 1024;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
function safeUrl(value: string): URL {
  const url = new URL(value);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error("Inspection URLs must use HTTP(S) without credentials.");
  return url;
}
function effectiveHead(body: string): SeoElement[] {
  const tree = seoHtml(body), head = seoElements(tree).find(node => node.tag === "head");
  return head ? seoElements(head).filter(node => {
    for (let parent = node.parent; parent && parent !== head; parent = parent.parent) if (["template", "noscript", "textarea"].includes(parent.tag)) return false;
    return true;
  }) : [];
}
function noindex(value: string): boolean { return /(?:^|[\s,;:])(?:noindex|none)(?:$|[\s,;])/i.test(value); }
function googleHeader(value: string): string {
  let scope = ""; const applicable: string[] = [];
  for (const part of value.split(",")) {
    const named = /^\s*([a-z][\w-]*):\s*(.*)$/i.exec(part);
    if (named && !["max-snippet", "max-image-preview", "max-video-preview", "unavailable_after"].includes(named[1]!.toLowerCase())) { scope = named[1]!.toLowerCase(); if (scope === "googlebot") applicable.push(named[2]!); }
    else if (!scope || scope === "googlebot") applicable.push(part);
  }
  return applicable.join(", ");
}
interface RobotGroup { agents: string[]; rules: { allow: boolean; pattern: string }[] }
function robotsMatch(pattern: string, path: string): boolean {
  const anchoredEnd = pattern.endsWith("$");
  const parts = (anchoredEnd ? pattern.slice(0, -1) : pattern).split("*");
  const first = parts[0]!;
  if (!path.startsWith(first)) return false;
  let offset = first.length;
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i]!;
    if (anchoredEnd && i === parts.length - 1) {
      const start = path.length - part.length;
      return start >= offset && path.endsWith(part);
    }
    const at = path.indexOf(part, offset);
    if (at < 0) return false;
    offset = at + part.length;
  }
  return !anchoredEnd || parts.length > 1 || offset === path.length;
}
/** Local robots-policy interpretation, not proof of any crawler's access. */
export function robotsAllows(text: string, agent: string, path: string): boolean {
  const groups: RobotGroup[] = []; let current: RobotGroup | undefined, hasRules = false;
  for (const line of text.split(/\r?\n/)) {
    const part = line.replace(/#.*/, "").trim(), cut = part.indexOf(":"); if (cut < 0) continue;
    const key = part.slice(0, cut).trim().toLowerCase(), value = part.slice(cut + 1).trim();
    if (key === "user-agent") {
      if (!current || hasRules) { current = { agents: [], rules: [] }; groups.push(current); hasRules = false; }
      if (value) current.agents.push(value.toLowerCase());
    } else if (current && (key === "allow" || key === "disallow")) {
      hasRules = true; if (value) current.rules.push({ allow: key === "allow", pattern: value });
    }
  }
  const match = (value: string): number => value === "*" ? 0 : agent.toLowerCase().includes(value) ? value.length : -1;
  const scores = groups.map(group => Math.max(-1, ...group.agents.map(match))), score = Math.max(-1, ...scores);
  if (score < 0) return true;
  let longest = -1, allowed = true;
  groups.forEach((group, index) => {
    if (scores[index] !== score) return;
    for (const rule of group.rules) {
      if (!robotsMatch(rule.pattern, path)) continue;
      const length = rule.pattern.replace(/[*$]/g, "").length;
      if (length > longest || length === longest && rule.allow) { longest = length; allowed = rule.allow; }
    }
  });
  return allowed;
}
class UnsupportedSitemap extends Error {}
class ResponseLimit extends Error {}
export function sitemapLocations(body: string): { kind: "urlset" | "sitemapindex"; locations: string[] } {
  const options = { xmlns: true, position: false, strictEntities: true };
  const parser = sax.parser(true, options);
  const stack: { local: string; uri: string }[] = [], locations: string[] = [];
  let root: "urlset" | "sitemapindex" | undefined, namespace = "", value = "";
  parser.onerror = error => { throw new Error(`Malformed sitemap XML: ${error.message}`); };
  parser.ondoctype = () => { throw new UnsupportedSitemap("Sitemap uses a DOCTYPE this inspector does not support; membership is unknown."); };
  parser.onopentag = element => {
    const tag = element as QualifiedTag;
    if (!stack.length) {
      if (!["urlset", "sitemapindex"].includes(tag.local) || tag.uri && tag.uri !== "http://www.sitemaps.org/schemas/sitemap/0.9") throw new Error("Expected sitemap XML root and namespace.");
      root = tag.local as "urlset" | "sitemapindex"; namespace = tag.uri;
    }
    if (stack.at(-1)?.local === "loc") throw new Error("Malformed sitemap location.");
    if (tag.local === "loc") value = "";
    stack.push({ local: tag.local, uri: tag.uri });
  };
  const text = (part: string): void => { if (stack.at(-1)?.local === "loc") value += part; };
  parser.ontext = text;
  parser.oncdata = text;
  parser.onclosetag = () => {
    const tag = stack.pop();
    if (tag?.local === "loc" && tag.uri === namespace && stack.length === 2 && stack[0]?.local === root && stack[1]?.local === (root === "urlset" ? "url" : "sitemap") && stack[1]?.uri === namespace) locations.push(value.trim());
  };
  parser.write(body).close();
  if (!root) throw new Error("Expected sitemap XML root.");
  return { kind: root, locations };
}

export async function inspectSeo(input: { target: string; origin: string; basePath: string; pages: InspectPage[]; timeoutMs?: number }): Promise<InspectResult> {
  const target = safeUrl(input.target), origin = safeUrl(input.origin);
  if (target.pathname !== "/" || target.search || target.hash) throw new Error("--url must be an origin without a path, query or fragment.");
  const result: InspectResult = { target: target.origin, observedAt: new Date().toISOString(), environment: target.origin === origin.origin ? "configured-origin" : "preview", requests: 0, checks: [], limitations: [
    "HTTP and robots-policy observations do not prove real crawler access, indexing, rankings, AI citations or conversions.",
    "Only the selected sample and up to eight sitemap documents are inspected; this is not an exhaustive crawl.",
    "Core Web Vitals, Google-selected canonical and Search Console AI inclusion settings require separate field/account evidence.",
    "A preview target can check delivery while retaining production canonicals; it does not prove public production delivery.",
  ] };
  const add = (check: string, status: InspectCheck["status"], path: string, message: string): void => { result.checks.push({ check, status, path, message }); };
  async function get(path: string): Promise<Download> {
    let url = safeUrl(new URL(path, target).href); const redirects: string[] = [], signal = AbortSignal.timeout(input.timeoutMs ?? 8000);
    if (url.origin !== target.origin) throw new Error("Inspection path leaves the selected origin.");
    for (let step = 0; step <= 5; step++) {
      result.requests++;
      const response = await fetch(url, { signal, redirect: "manual", headers: { "user-agent": "BlogDawg-SEO-Inspector/0.7", accept: "text/html,application/xml,text/plain;q=0.9,*/*;q=0.1" } });
      if (REDIRECTS.has(response.status)) {
        const location = response.headers.get("location"); await response.body?.cancel();
        if (!location) throw new Error(`HTTP ${response.status} without Location.`);
        const next = safeUrl(new URL(location, url).href);
        if (next.origin !== target.origin && next.origin !== origin.origin) throw new Error(`Redirect leaves the selected/configured origin (${next.origin}); not followed.`);
        redirects.push(`${response.status} ${url.pathname}`); url = next; continue;
      }
      const reader = response.body?.getReader(), chunks: Uint8Array[] = []; let bytes = 0;
      if (reader) for (;;) { const item = await reader.read(); if (item.done) break; bytes += item.value.byteLength; if (bytes > MAX_BYTES) { await reader.cancel(); throw new ResponseLimit("Response exceeds 2 MiB inspection limit."); } chunks.push(item.value); }
      return { url: url.href, status: response.status, headers: response.headers, body: Buffer.concat(chunks).toString("utf8"), redirects };
    }
    throw new Error("Redirect chain exceeds five hops.");
  }
  let robots = "";
  try {
    const response = await get("/robots.txt");
    if (response.status === 200 && !/^\s*(?:<!doctype html|<html)/i.test(response.body)) { robots = response.body; add("robots.txt", "pass", "/robots.txt", "Root robots.txt retrieved; rules are interpreted locally for the sampled URLs."); }
    else add("robots.txt", response.status === 404 ? "warning" : "fail", "/robots.txt", `HTTP ${response.status}${response.status === 200 ? " returned HTML instead of robots directives" : ""}; ${response.status === 404 ? "no robots file was found; this alone does not block crawling" : "review crawler delivery"}.`);
  } catch (error) { add("robots.txt", "fail", "/robots.txt", (error as Error).message); }
  const urls = new Set<string>(), pending = [`${input.basePath}/sitemap.xml`], visited = new Set<string>(); let incompleteSitemap = false;
  while (pending.length && visited.size < 8) {
    const path = pending.shift()!; if (visited.has(path)) continue; visited.add(path);
    try {
      const response = await get(path);
      if (response.status !== 200) { incompleteSitemap = true; add("sitemap", "fail", path, `Expected sitemap XML with HTTP 200; received HTTP ${response.status}.`); continue; }
      const { kind, locations } = sitemapLocations(response.body);
      add("sitemap", "pass", path, "Sitemap XML retrieved.");
      for (const location of locations) {
        let url: URL; try { url = safeUrl(location); } catch { add("sitemap-location", "fail", path, "Sitemap contains an invalid absolute HTTP(S) URL."); continue; }
        if (url.origin !== origin.origin) { add("sitemap-origin", "fail", path, `Sitemap URL uses ${url.origin}; expected configured origin ${origin.origin}.`); continue; }
        if (kind === "sitemapindex") {
          if (url.search || url.hash || input.basePath && !url.pathname.startsWith(`${input.basePath}/`)) add("sitemap-location", "fail", path, "Sitemap shard is outside the configured publication path or has query/fragment.");
          else pending.push(url.pathname);
        } else urls.add(url.href);
      }
    } catch (error) { incompleteSitemap = true; add("sitemap", error instanceof UnsupportedSitemap ? "unknown" : error instanceof ResponseLimit ? "warning" : "fail", path, `${(error as Error).message}${error instanceof ResponseLimit ? " Sitemap coverage is unknown." : ""}`); }
  }
  if (pending.length) add("sitemap-sample", "warning", `${input.basePath}/sitemap.xml`, "Eight sitemap documents inspected; remaining shards were not retrieved. Missing sample URLs are unknown.");
  async function inspectPage(page: InspectPage): Promise<InspectCheck[]> {
    const checks: InspectCheck[] = [];
    const add = (check: string, status: InspectCheck["status"], path: string, message: string): void => { checks.push({ check, status, path, message }); };
    try {
      const response = await get(page.path), nodes = effectiveHead(response.body);
      add("page-status", response.status === 200 ? "pass" : "fail", page.path, `HTTP ${response.status}${response.redirects.length ? ` after ${response.redirects.length} redirects` : ""}.`);
      if (response.status !== 200) return checks;
      add("html-response", /\btext\/html\b/i.test(response.headers.get("content-type") ?? "") ? "pass" : "fail", page.path, `Content-Type: ${response.headers.get("content-type") ?? "missing"}.`);
      const links = nodes.filter(node => node.tag === "link" && (node.attributes.get("rel") ?? "").toLowerCase().split(/\s+/).includes("canonical")).map(node => node.attributes.get("href") ?? "");
      const canonicalMatches = page.canonical ? links.length === 1 && links[0] === page.canonical : !page.index && links.length === 0;
      add("canonical", canonicalMatches ? "pass" : "fail", page.path, canonicalMatches ? "Delivered canonical policy matches the local publication." : `Expected ${page.canonical ?? "no canonical on this utility"}; received ${JSON.stringify(links)}.`);
      const directives = nodes.filter(node => node.tag === "meta" && ["robots", "googlebot"].includes((node.attributes.get("name") ?? "").toLowerCase())).map(node => node.attributes.get("content") ?? "");
      const header = googleHeader(response.headers.get("x-robots-tag") ?? ""), blocked = noindex([...directives, header].join(","));
      add("index-policy", blocked === !page.index ? "pass" : "fail", page.path, `${page.index ? "Indexable" : "Noindexed utility"} page; delivered directives: ${[...directives, header].filter(Boolean).join("; ") || "default index permission"}. Permission is not index status.`);
      const titles = nodes.filter(node => node.tag === "title");
      const title = titles[0] ? seoText({ tag: "span", raw: "", attributes: new Map(), children: titles[0].children }) : "";
      add("title", titles.length === 1 && title !== "" ? "pass" : "fail", page.path, "Expected one nonempty title in the delivered head.");
      if (page.index && nodes.some(node => node.tag === "meta" && /(?:robots|googlebot)/.test(node.attributes.get("name") ?? "") && /nosnippet|max-snippet\s*:\s*0(?!\d)/i.test(node.attributes.get("content") ?? ""))) add("snippets", "warning", page.path, "Meta directives restrict snippets; review intended search/AI eligibility.");
      // Explicit sitemap policy refers to this local page, not its possibly external canonical.
      // Preserve canonical membership for older callers that do not supply that policy.
      const sitemapUrl = page.sitemap === undefined && page.index && page.canonical ? page.canonical : new URL(page.path, origin).href;
      const expected = page.sitemap ?? page.index, listed = urls.has(sitemapUrl);
      const membership = listed ? expected ? "pass" : "fail" : incompleteSitemap || pending.length ? "unknown" : expected ? "fail" : "pass";
      add("sitemap-membership", membership, page.path, listed ? expected ? "Sample URL is listed in a fetched sitemap." : "Page excluded by local sitemap policy is listed in the sitemap." : membership === "unknown" ? "Sample membership is unknown because sitemap coverage is incomplete." : expected ? "Sample URL was not found in fetched sitemaps." : "Page excluded by local sitemap policy is absent from fetched sitemaps.");
      if (robots) for (const agent of ["Googlebot", "bingbot", "OAI-SearchBot", "Claude-SearchBot"]) {
        const final = new URL(response.url);
        if (final.origin !== target.origin) {
          add(`robots-policy:${agent}`, "unknown", page.path, "Page resolved to a different origin; its robots policy was not fetched.");
          continue;
        }
        const allowed = robotsAllows(robots, agent, final.pathname + final.search);
        const searchBot = agent === "OAI-SearchBot" || agent === "Claude-SearchBot";
        add(`robots-policy:${agent}`, allowed ? "pass" : page.index && !searchBot ? "fail" : "warning", page.path, allowed ? "Fetched robots policy permits this path; actual bot delivery is unverified." : searchBot ? "Fetched robots policy disallows this search crawler; it cannot retrieve this page for its search service. Confirm this matches the owner's access choice." : "Fetched robots policy disallows this path. A blocked crawler cannot read this page's noindex/canonical directives.");
      }
    } catch (error) { add("page-delivery", "fail", page.path, (error as Error).message); }
    return checks;
  }
  // Bound network pressure and retain deterministic report ordering despite response order.
  for (let at = 0; at < input.pages.length; at += 4) {
    const batch = await Promise.all(input.pages.slice(at, at + 4).map(inspectPage));
    for (const checks of batch) result.checks.push(...checks);
  }
  const missing = `${input.basePath}/__blogdawg_missing_${Date.now()}__/`;
  try { const response = await get(missing); add("missing-page", response.status === 404 || response.status === 410 ? "pass" : "fail", missing, `Unknown route returned HTTP ${response.status}; expected 404 or 410, not an app-shell success or redirect.`); }
  catch (error) { add("missing-page", "fail", missing, (error as Error).message); }
  add("index-status", "unknown", "site", "Not measured. Import dated Search Console/URL Inspection evidence; HTTP 200 does not prove indexing.");
  add("field-performance", "unknown", "site", "Not measured. Use field Core Web Vitals; this command does not measure LCP, INP or CLS.");
  return result;
}
