import type { RenderedSite } from "./build.js";
import { familyLabel, hubBase } from "./pagebits.js";
import { seoElements, seoHtml, type SeoElement } from "./seo-html.js";
import { publishedHubs, publishedPosts, type Site } from "./site.js";
import { canonicalPath, pagePath } from "./urls.js";

// Keep this an index, even for sites with thousands of pages.
const NAV_LIMIT = 12, ARTICLE_LIMIT = 8, TEXT_LIMIT = 180, URL_LIMIT = 1024;
function text(value: string, fallback = ""): string {
  return (value.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " ").trim().slice(0, TEXT_LIMIT) || fallback)
    .replace(/([\\`*_{}\[\]<>#|!])/g, "\\$1");
}
function safeUrl(value: string): string {
  if (value.length > URL_LIMIT || /[\u0000-\u0020\\]/.test(value)) return "";
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return "";
    return url.href.replace(/[()<>]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  } catch { return ""; }
}
function inHead(node: SeoElement): boolean {
  let found = false;
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (["template", "noscript", "textarea"].includes(parent.tag)) return false;
    if (parent.tag === "head") found = true;
  }
  return found;
}
function retainedCanonical(rendered: RenderedSite, path: string): string {
  const html = rendered.pages.get(path);
  if (!html || rendered.omitted.includes(path)) return "";
  const nodes = seoElements(seoHtml(html)).filter(inHead);
  if (nodes.some(node => node.tag === "meta" && ["robots", "googlebot"].includes((node.attributes.get("name") ?? "").toLowerCase())
    && /(?:^|[,\s])(?:noindex|none)(?:$|[,\s])/i.test(node.attributes.get("content") ?? ""))) return "";
  const canonical = nodes.find(node => node.tag === "link" && (node.attributes.get("rel") ?? "").toLowerCase().split(/\s+/).includes("canonical"));
  return safeUrl(canonical?.attributes.get("href") ?? "");
}

/** A bounded guide to retained public pages, not a content export. */
export function llmDiscovery(_site: Site, rendered: RenderedSite): string {
  const site = rendered.kept, config = site.config;
  const pathFor = (rel: string): string => canonicalPath(config, pagePath(config, rel));
  const lines = [`# ${text(config.siteName, "Site")}`, "", `> ${text(config.description, "Site overview.")}`, "", "## Navigation", ""];
  const seen = new Set<string>();
  let navigation = 0;
  const addNavigation = (label: string, rel: string): void => {
    if (navigation >= NAV_LIMIT) return;
    const path = pathFor(rel), url = retainedCanonical(rendered, path);
    if (!url || seen.has(url)) return;
    seen.add(url); navigation++;
    lines.push(`- [${text(label, "Page")}](${url})`);
  };
  addNavigation(config.homeLabel || "Home", "/");
  for (const hub of publishedHubs(site)) addNavigation(hub.name, hub.key);
  for (const family of site.families) {
    const directory = config.directories?.find(item => item.family === family.name);
    addNavigation(directory?.title ?? familyLabel(family.name), directory ? directory.family : hubBase(family.urlPattern));
  }
  for (const page of site.pages) addNavigation(page.title, page.slug);

  const articles: string[] = [];
  for (const post of publishedPosts(site)) {
    if (articles.length >= ARTICLE_LIMIT) break;
    const path = pathFor(post.slug), canonical = retainedCanonical(rendered, path);
    if (!canonical || seen.has(canonical)) continue;
    seen.add(canonical);
    const local = safeUrl(`${config.origin}${path}`);
    const markdown = canonical === local ? safeUrl(`${config.origin}${config.basePath}/${post.slug}.md`) : "";
    articles.push(`- [${text(post.title, "Article")}](${canonical})${markdown ? ` ([Markdown](${markdown}))` : ""}`);
  }
  if (articles.length) lines.push("", "## Articles", "", ...articles);
  const sitemap = safeUrl(`${config.origin}${config.basePath}/sitemap.xml`);
  if (sitemap) lines.push("", `Sitemap: [Discover published pages](${sitemap})`);
  lines.push("", "Follow canonical links for the preferred page. Individual pages may also offer a Markdown version.", "");
  return lines.join("\n");
}
