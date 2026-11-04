import { directorySeoChecks } from "./directory-seo.js";
import { canonicalPath, pagePath, pageUrl } from "./urls.js";
import type { GateIssue, Post } from "./types.js";
import type { Site } from "./site.js";
import type { SeoCheck } from "./seo.js";
import { aeoPostChecks } from "./seo-aeo.js";
import { seoClass, seoElements, seoHtml, seoReadableElements, seoText, type SeoElement } from "./seo-html.js";
import { decodeHTML } from "entities";
const GUIDE = "https://developers.google.com/search/docs/fundamentals/seo-starter-guide";
const ROBOTS = "https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag";
const ARTICLE = "https://developers.google.com/search/docs/appearance/structured-data/article";
const DISCOVER = "https://developers.google.com/search/docs/appearance/google-discover";
function attr(tag: SeoElement, name: string): string { return tag.attributes.get(name) ?? ""; }
function metadataNode(node: SeoElement): boolean {
  for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) if (["template", "noscript", "textarea"].includes(ancestor.tag)) return false;
  return true;
}
function tags(root: SeoElement, tag: string): SeoElement[] { return seoElements(root).filter(node => node.tag === tag && metadataNode(node)); }
function meta(root: SeoElement, key: string): string[] { return tags(root, "meta").filter((tag) => (attr(tag, "name") || attr(tag, "property")).toLowerCase() === key).map((tag) => attr(tag, "content")); }
function http(value: unknown): value is string { if (typeof value !== "string") return false; try { const url = new URL(value); return /^(https?:)$/.test(url.protocol) && !url.username && !url.password; } catch { return false; } }
function object(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function nodes(value: unknown): Record<string, unknown>[] { return Array.isArray(value) ? value.flatMap(nodes) : object(value) ? [value, ...nodes(value["@graph"])] : []; }
function schema(document: SeoElement): { article: Record<string, unknown> | undefined; valid: boolean } {
  let valid = true; const all: Record<string, unknown>[] = [];
  for (const node of seoElements(document).filter(node => node.tag === "script" && metadataNode(node))) {
    if (node.attributes.get("type")?.toLowerCase() !== "application/ld+json") continue;
    try { all.push(...nodes(JSON.parse(node.children.filter(child => typeof child === "string").join("")))); } catch { valid = false; }
  }
  return { valid, article: all.find((node) => (Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]]).some((type) => ["Article", "BlogPosting", "NewsArticle"].includes(String(type)))) };
}
function targets(site: Site, from: string, html: string): string[] {
  return seoReadableElements(seoHtml(html)).filter(node => node.tag === "a").flatMap((tag) => {
    const href = attr(tag, "href"); if (!href || href.startsWith("#") || /(?:^|\s)(?:nofollow|sponsored|ugc)(?:\s|$)/i.test(attr(tag, "rel"))) return [];
    try { const url = new URL(href, `${site.config.origin}${from}`); return url.origin === new URL(site.config.origin).origin ? [canonicalPath(site.config, url.pathname)] : []; } catch { return []; }
  });
}
export function incomingPostLinks(site: Site, pages: Map<string, string>, paths: Set<string>): Map<string, number> {
  const counts = new Map<string, number>();
  if (!paths.size) return counts;
  for (const [from, html] of pages) for (const target of new Set(targets(site, from, html))) {
    if (from !== target && paths.has(target)) counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  return counts;
}
export function renderedPostChecks(site: Site, post: Post, html: string, pages: Map<string, string>, includeLinkAdvice = true, incomingCounts?: ReadonlyMap<string, number>): SeoCheck[] {
  const path = canonicalPath(site.config, pagePath(site.config, post.slug));
  const out: SeoCheck[] = [];
  const add = (group: string, name: string, pass: boolean | null, message: string, fix: string, critical = false, source = GUIDE): void => { out.push({ path, group, check: name, status: pass === null ? "unknown" : pass ? "green" : critical ? "red" : "amber", message, fix: pass ? "" : fix, source }); };
  if (!html) { add("Rendered output", "Rendered document", null, "Article output is omitted; rendered checks did not run.", "Fix publishing errors, then rerun check."); return out; }
  const document = seoHtml(html), elements = seoElements(document), head = elements.find(node => node.tag === "head") ?? seoHtml("");
  const articleBody = elements.find(node => node.tag === "article") ?? elements.find(node => node.tag === "main") ?? document;
  const visibleBody = seoReadableElements(articleBody);
  const images = visibleBody.filter(node => node.tag === "img"), diagrams = visibleBody.filter(node => node.tag === "svg").length;
  const missingAlt = images.filter((tag) => !tag.attributes.has("alt")).length;
  const canonicals = tags(head, "link").filter((tag) => attr(tag, "rel").toLowerCase().split(/\s+/).includes("canonical")).map((tag) => attr(tag, "href"));
  const expected = post.canonicalUrl || pageUrl(site.config, post.slug);
  add("Search appearance", "Canonical URL", canonicals.length === 1 && canonicals[0] === expected && http(expected), `${canonicals.length} rendered canonical links; expected ${expected}.`, "Emit one absolute canonical matching the intended preferred article URL.", true);
  const robots = [...meta(head, "robots"), ...meta(head, "googlebot")].join(", ").toLowerCase();
  add("Discovery", "Robots indexing", !/(?:^|[\s,;])(?:noindex|none)(?:$|[\s,;])/.test(robots), `Published article robots: ${robots || "default indexing allowed"}; permission does not prove indexing.`, "Remove conflicting noindex/none or keep the article unpublished.", true, ROBOTS);
  add("Search appearance", "Large image previews", /max-image-preview\s*:\s*large/.test(robots) && !/(?:max-image-preview\s*:\s*(?:none|standard)|noimageindex)/.test(robots), "Checks rendered large-image preview permission; Discover placement remains unverified.", "Use robots.maxImagePreview=large if you want large previews and have rights to permit them.", false, ROBOTS);
  add("Search appearance", "Text snippet permission", !/(?:nosnippet|max-snippet\s*:\s*0(?!\d))/.test(robots), "Checks whether published directives suppress text snippets.", "Review robots.maxSnippet; 0 intentionally suppresses snippets.", false, ROBOTS);
  add("Editorial review", "Publication date order", post.updated >= post.date, "Checks that the declared update date is not before publication.", "Use the real publication and update dates; updated cannot precede publication.", true, ARTICLE);
  const data = schema(document), article = data.article;
  add("Structured data", "Article schema", data.valid && article !== undefined, data.valid ? "Checks parseable Article/BlogPosting JSON-LD; eligibility is unverified." : "A JSON-LD block is invalid JSON.", "Restore valid Article JSON-LD and validate deployed URLs with Google's Rich Results Test.", true, ARTICLE);
  const authors = Array.isArray(article?.author) ? article.author : article?.author ? [article.author] : [];
  add("Structured data", "Schema author identity", authors.length > 0 && authors.every((author) => object(author) && typeof author.name === "string" && author.name.trim() !== "" && (http(author.url) || (Array.isArray(author.sameAs) ? author.sameAs : [author.sameAs]).some(http))), "Checks named schema authors identified by an absolute url or sameAs; identity and expertise are not verified.", "Configure accurate author names and profile url/sameAs references, and declare their IDs in frontmatter.", false, ARTICLE);
  add("Structured data", "Schema headline and dates", article?.headline === post.title && article?.datePublished === post.date && article?.dateModified === post.updated && post.updated >= post.date, "Compares schema headline and dates with frontmatter and checks date order.", "Keep schema aligned with the real article and honest dates; updated cannot precede publication.", false, ARTICLE);
  const schemaImages = Array.isArray(article?.image) ? article.image : [article?.image];
  add("Structured data", "Schema article image", schemaImages.length > 0 && schemaImages.every((image) => http(object(image) ? image.url ?? image.contentUrl : image)), "Checks absolute schema image URLs; relevance and crawlability need review.", "Use a relevant absolute article image and verify crawlers can fetch it.", false, ARTICLE);
  add("Reading experience", "Image alternatives", missingAlt === 0, `${images.length} rendered article images and ${diagrams} inline diagrams; ${missingAlt} images lack alt. Empty alt is allowed for decoration; meaning needs review.`, "Add descriptive alt, or empty alt for decorative images.", true);
  const missingSize = images.filter((tag) => !attr(tag, "width") || !attr(tag, "height") || Number(attr(tag, "width")) <= 0 || Number(attr(tag, "height")) <= 0).length;
  add("Reading experience", "Reserved image space", missingSize === 0, `${missingSize} of ${images.length} rendered article images lack positive dimensions. This is not a CWV measurement.`, "Set accurate width and height to reserve image space.");
  if (includeLinkAdvice) {
    const incoming = incomingCounts ? incomingCounts.get(path) ?? 0 : [...pages].filter(([from, output]) => from !== path && targets(site, from, output).includes(path)).length;
    add("Discovery", "Incoming internal links", incoming > 0, `${incoming} other rendered pages link here with followable same-site anchors.`, "Link the article from a relevant hub or published page.");
    const contextual = [...new Set(targets(site, path, post.html).filter((target) => target !== path && pages.has(target)))].length;
    add("Discovery", "Contextual internal links", contextual > 0, `${contextual} other rendered pages linked from source article content; navigation and promotions excluded.`, "Link useful related articles where they help readers; avoid irrelevant links added to satisfy a quota.");
  }
  add("Editorial review", "Original value and completeness", null, "Static checks cannot establish originality, factual accuracy or whether the article delivers its headline's promise.", "Review the actual answer, first-hand evidence, examples, scope and limitations before publishing.");
  {
    const titles = tags(head, "title"), title = titles[0] ? decodeHTML(titles[0].children.filter(child => typeof child === "string").join("")).trim() : "";
    const descriptions = meta(head, "description"), og = meta(head, "og:image"), twitter = meta(head, "twitter:image");
    add("Search appearance", "Rendered title", titles.length === 1 && title !== "", `${titles.length} actual head title elements; checks a single nonempty document title, including template overrides.`, "Render one specific nonempty title tag in the head.", true);
    add("Search appearance", "Meta description", descriptions.length === 1 && descriptions[0]?.trim() !== "", `${descriptions.length} rendered meta descriptions; Google may choose another snippet.`, "Render one specific nonempty description tag.", true);
    const headings = visibleBody.filter(node => node.tag === "h1");
    add("Reading experience", "Article heading", headings.length === 1 && seoText(headings[0]!) !== "", `${headings.length} primary article H1 headings. One nonempty reader-accessible H1 is a Blog Dawg template policy.`, "Use one article H1 and lower heading levels for sections.", true);
    add("Search appearance", "Social image agreement", og.length === 1 && twitter.length === 1 && http(og[0]) && og[0] === twitter[0], "Checks absolute matching Open Graph/X image URLs; delivery remains unverified.", "Render one absolute og:image and matching twitter:image.", true);
    add("Search appearance", "Social image alternatives", meta(head, "og:image:alt").some((alt) => alt.trim() !== "") && meta(head, "twitter:image:alt").some((alt) => alt.trim() !== ""), "Checks both social image alternatives.", "Set useful coverAlt text or a specific title fallback.");
    add("Search appearance", "Representative preview image", post.cover !== "" && !post.textCover, post.cover ? "Cover is declared; relevance, rights and crop need editorial review." : "Share preview uses the generated text plate rather than a representative cover.", "Prefer relevant representative cover art; Google advises avoiding generic logos and text-heavy preview images.", false, DISCOVER);
    if (site.config.article?.infographic !== false) {
      add("Reading experience", "Article infographic", visibleBody.some(node => seoClass(node, "bk-infographic")), "Checks that the final article includes its infographic.", "Restore the infographic region and its valid source data.", true);
      add("Reading experience", "Readable infographic text", visibleBody.some(node => seoClass(node, "bk-infographic-canvas") && seoReadableElements(node).some(child => child.tag === "li" && seoText(child).length > 0)), "Checks responsive HTML infographic regions; hidden/commented examples and export-only images do not satisfy Blog Dawg's reading policy.", "Render the responsive infographic with readable HTML text and source-linked exports.");
    }
  }
  return [...out, ...aeoPostChecks(site, post, html, pages)];
}
export function renderedSeoIssues(site: Site, pages: Map<string, string>): GateIssue[] {
  return [...directorySeoChecks(site, pages).filter(check => check.status === "red").map(check => ({ code: "SEO-DIRECTORY", path: check.path, message: check.message })), ...site.posts.filter((post) => !post.draft && !post.noindex).flatMap((post) => { const path = canonicalPath(site.config, pagePath(site.config, post.slug)); if (!pages.has(path)) return []; return renderedPostChecks(site, post, pages.get(path) ?? "", pages, false).filter((check) => check.status === "red").map((check) => ({ code: `SEO-${check.check.toUpperCase().replace(/[^A-Z0-9]+/g, "-")}`, path, message: `${check.message} ${check.fix}` })); })];
}
