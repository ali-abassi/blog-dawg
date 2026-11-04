import type { SeoCheck } from "./seo.js";
import type { Site } from "./site.js";
import type { Post } from "./types.js";
import { canonicalPath, pagePath, pageUrl } from "./urls.js";
import { seoClass, seoHtml, seoReadableElements, seoText, type SeoElement } from "./seo-html.js";
const AI = "https://developers.google.com/search/docs/appearance/ai-features";
const PEOPLE = "https://developers.google.com/search/docs/fundamentals/creating-helpful-content";
const ROBOTS = "https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag";
const OMIT_TAGS = new Set("header nav aside form svg button h1 h2 h3 h4 h5 h6".split(" "));
const OMIT_CLASSES = new Set("bk-article-tools bk-infographic bk-campaign bk-optin bk-cta bk-dek bk-byline bk-contents".split(" "));
export function seoAuthoredRegion(document: SeoElement): SeoElement | undefined {
  const elements = seoReadableElements(document), article = elements.find(node => node.tag === "article") ?? elements.find(node => node.tag === "main");
  return article ? seoReadableElements(article).find(node => seoClass(node, "bk-body")) ?? article : undefined;
}
export function visibleSourceLinks(site: Site, post: Post): number {
  return seoReadableElements(seoHtml(post.html)).filter(node => {
    if (node.tag !== "a" || !seoText(node)) return false;
    try { const url = new URL(node.attributes.get("href") ?? "", pageUrl(site.config, post.slug)); return /^https?:$/.test(url.protocol) && !url.username && !url.password && url.origin !== new URL(site.config.origin).origin; } catch { return false; }
  }).length;
}
export function aeoPostChecks(site: Site, post: Post, html: string, pages: Map<string, string>): SeoCheck[] {
  if (!html) return [];
  const path = canonicalPath(site.config, pagePath(site.config, post.slug)), document = seoHtml(html), region = seoAuthoredRegion(document);
  const renderedText = region ? seoText(region, { omitTags: OMIT_TAGS, omitClasses: OMIT_CLASSES }) : "";
  const snippetText = region ? seoText(region, { snippet: true, omitTags: OMIT_TAGS, omitClasses: OMIT_CLASSES }) : "";
  const source = seoHtml(post.html), sourceElements = seoReadableElements(source), firstHeading = sourceElements.findIndex(node => /^h[1-6]$/.test(node.tag));
  const opening = sourceElements.slice(0, firstHeading < 0 ? undefined : firstHeading).find(node => node.tag === "p" && seoText(node));
  const intro = opening ? seoText(opening) : "";
  const declared = post.authors.length ? post.authors : site.config.authors.length === 1 ? [site.config.authors[0]!.id] : [];
  const names = declared.map(id => site.config.authors.find(author => author.id === id)).filter(author => author !== undefined);
  const article = seoReadableElements(document).find(node => node.tag === "article") ?? seoReadableElements(document).find(node => node.tag === "main");
  const links = article ? seoReadableElements(article).filter(node => node.tag === "a") : [];
  const profiles = names.filter(author => {
    const profile = canonicalPath(site.config, pagePath(site.config, `author/${author.id}`));
    return pages.has(profile) && links.some(link => {
      try { const url = new URL(link.attributes.get("href") ?? "", pageUrl(site.config, post.slug)); return url.origin === new URL(site.config.origin).origin && canonicalPath(site.config, url.pathname) === profile && seoText(link).includes(author.name); } catch { return false; }
    });
  });
  const make = (group: string, check: string, status: SeoCheck["status"], message: string, fix: string, source: string): SeoCheck => ({ path, group, check, status, message, fix, source });
  return [
    make("Rendered output", "Readable article text", renderedText ? "green" : "red", renderedText ? "Authored reading region contains static text after excluding hidden/inert markup, headings and article tools. This does not prove completeness or CSS visibility." : "No readable prose remains in the rendered article region; metadata, visuals and AI tools cannot replace the article.", renderedText ? "" : "Render the actual authored article in the main/article reading region as accessible HTML text; keep scripts, prompts and tools separate.", AI),
    make("Search and answer access", "Snippet-eligible article text", !renderedText ? "unknown" : snippetText ? "green" : "amber", !renderedText ? "Cannot inspect snippet text until the article is rendered." : snippetText ? "Some static prose is outside supported data-nosnippet regions; page/HTTP robots controls are checked separately." : "All inspected prose is inside data-nosnippet regions; snippets and Google AI supporting-link eligibility may be restricted.", snippetText ? "" : "Review intentional data-nosnippet boundaries on div/span/section; expose the answer only when that matches your publishing policy. Check deployed HTTP controls too.", ROBOTS),
    make("Editorial review", "Opening answer review", intro ? "unknown" : "amber", intro ? `Opening paragraph: “${intro.slice(0, 220)}${intro.length > 220 ? "…" : ""}” Static checks cannot decide whether it answers the reader's question.` : "No authored opening paragraph was found before the first heading. This is an editorial recommendation, not an indexing requirement.", "Review whether the opening states the useful answer, intended reader and important limits. Preserve narrative formats when appropriate; no word-count target or ranking promise applies.", PEOPLE),
    make("Editorial review", "Visible author profile", names.length > 0 && profiles.length === names.length ? "green" : "amber", `${profiles.length} of ${names.length} resolved authors have a named reader-accessible profile link with a retained local profile page. This does not verify identity or expertise.`, names.length > 0 && profiles.length === names.length ? "" : "Declare accurate configured author IDs and render named links to their retained author profiles. Do not invent credentials or profiles.", PEOPLE),
    make("Search and answer access", "Preferred discovery URL", !post.canonicalUrl || post.canonicalUrl === pageUrl(site.config, post.slug) ? "green" : "amber", post.canonicalUrl && post.canonicalUrl !== pageUrl(site.config, post.slug) ? `This article intentionally points to another preferred URL: ${post.canonicalUrl}. Local publication does not establish this URL as the indexed/search-cited version.` : "Configured article canonical is self-referencing; Google-selected canonical and citations remain unverified.", post.canonicalUrl && post.canonicalUrl !== pageUrl(site.config, post.slug) ? "Verify that the chosen canonical is the intended equivalent article and accessible publicly; use that preferred URL in user-facing AI queries and PDF canonical headers." : "", "https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls"),
  ];
}
