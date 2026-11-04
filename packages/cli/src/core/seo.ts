import { directoryDocuments, directorySeoChecks } from "./directory-seo.js";
import { incomingPostLinks, renderedPostChecks } from "./seo-rendered.js";
import { visibleSourceLinks } from "./seo-aeo.js";
export { renderedSeoIssues } from "./seo-rendered.js";
import { canonicalPath, pagePath } from "./urls.js";
import type { GateReport, Post } from "./types.js";
import type { Site } from "./site.js";

export const SEO_RULES_VERSION = "2026-10-24.1";
export const SEO_SOURCES = [
  { title: "Google SEO Starter Guide", url: "https://developers.google.com/search/docs/fundamentals/seo-starter-guide", reviewed: "2026-10-21" },
  { title: "Google Article structured data", url: "https://developers.google.com/search/docs/appearance/structured-data/article", reviewed: "2026-10-21" },
  { title: "Google Core Web Vitals", url: "https://developers.google.com/search/docs/appearance/core-web-vitals", reviewed: "2026-10-21" },
  { title: "Google robots preview controls", url: "https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag", reviewed: "2026-10-23" },
  { title: "Google canonical URLs", url: "https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls", reviewed: "2026-10-23" },
  { title: "Google crawlable links", url: "https://developers.google.com/search/docs/crawling-indexing/links-crawlable", reviewed: "2026-10-23" },
  { title: "Google Discover images", url: "https://developers.google.com/search/docs/appearance/google-discover", reviewed: "2026-10-23" },
  { title: "Google AI features and websites", url: "https://developers.google.com/search/docs/appearance/ai-features", reviewed: "2026-10-24" },
  { title: "Google people-first content", url: "https://developers.google.com/search/docs/fundamentals/creating-helpful-content", reviewed: "2026-10-24" },
  { title: "OpenAI crawler controls", url: "https://developers.openai.com/api/docs/bots", reviewed: "2026-10-24" },
  { title: "Anthropic crawler controls", url: "https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler", reviewed: "2026-10-24" },
];
export interface SeoCheck { [key: string]: string; path: string; group: string; check: string; status: "green" | "amber" | "red" | "unknown"; message: string; fix: string; source: string; }
export interface SeoSummary { [key: string]: string; path: string; title: string; status: string; green: string; amber: string; red: string; unknown: string; }
const GUIDE = SEO_SOURCES[0]?.url ?? "";
const ARTICLE = SEO_SOURCES[1]?.url ?? "";
function check(path: string, group: string, name: string, status: SeoCheck["status"], message: string, fix = "", source = GUIDE): SeoCheck {
  return { path, group, check: name, status, message, fix, source };
}
function measured(path: string, group: string, name: string, pass: boolean, message: string, fix: string, source = GUIDE): SeoCheck {
  return check(path, group, name, pass ? "green" : "amber", message, pass ? "" : fix, source);
}
function fixes(code: string): string {
  const guidance: Record<string, string> = {
    THIN: "Add substantive original material and examples, or keep the page a draft. The word floor is a project quality policy, not a Google ranking requirement.",
    "DUP-TITLE": "Give this page a distinct, descriptive title.", "DUP-DESC": "Write a description specific to this page.",
    "NEAR-DUP": "Review the paired pages and consolidate overlap or add distinct first-hand value.", "BROKEN-LINK": "Fix the destination or remove the broken link.",
    "NO-COVER": "Supply an original cover image when useful; the generated share card is already available.",
    "STALE-DATE": "Review the article and set an honest updated date matching its substantive revision.",
    "THIN-AUTHOR": "Complete the author's identity and useful biography.", SCHEMA: "Fix the missing or invalid configuration or structured-data field.",
    "NO-PROVENANCE": "Cite a source that directly supports each numerical claim.", "BAD-SLUG": "Use descriptive words separated by hyphens.",
  };
  return guidance[code] ?? "Resolve the reported issue in the article or blog configuration, then rerun blogdawg check.";
}
function gateChecks(report: GateReport): SeoCheck[] {
  return [
    ...report.errors.map((issue) => check(issue.path, "Publishing gates", issue.code, "red", issue.message, fixes(issue.code))),
    ...report.warnings.map((issue) => check(issue.path, "Editorial review", issue.code, "amber", issue.message, fixes(issue.code))),
  ];
}
function postChecks(site: Site, post: Post, html: string): SeoCheck[] {
  const path = canonicalPath(site.config, pagePath(site.config, post.slug));
  if (html === "") return [];
  const external = visibleSourceLinks(site, post);
  return [
    measured(path, "Search appearance", "Descriptive title", post.title.trim() !== "", post.title.trim() === "" ? "Title missing." : "Article has a title.", "Add a descriptive title in frontmatter."),
    measured(path, "Reading experience", "Section structure", /<h2\b/i.test(post.html), "Checks whether the article has sections.", "Use useful H2 headings if they help readers navigate; short articles may not need them."),
    measured(path, "Editorial review", "Source links", external > 0, external ? `${external} named external HTTP(S) links in accessible authored content; destination quality and claim support need human review.` : "No named external source links found in accessible authored content. Hidden, inert and same-origin links do not count.", "For factual or numerical claims, cite sources readers can verify. Original experience may need a method note instead."),
    measured(path, "Editorial review", "Author attribution", post.authors.length > 0, post.authors.length > 0 ? "Article declares an author." : "No author declared.", "Set author frontmatter to a configured author ID.", ARTICLE),
  ];
}
type StatusCounts = Record<SeoCheck["status"], number>;
function summary(path: string, title: string, counts?: StatusCounts): SeoSummary {
  const { green = 0, amber = 0, red = 0, unknown = 0 } = counts ?? {};
  return { path, title, status: red > 0 ? "red" : amber > 0 ? "amber" : unknown > 0 ? "unknown" : "green", green: String(green), amber: String(amber), red: String(red), unknown: String(unknown) };
}
export function seoReport(site: Site, report: GateReport, pages: Map<string, string>): { checks: SeoCheck[]; summaries: SeoSummary[] } {
  const posts = site.posts.filter((post) => !post.draft && !post.noindex);
  const checks = [...gateChecks(report), ...directorySeoChecks(site, pages)];
  const paths = new Set(posts.map(post => canonicalPath(site.config, pagePath(site.config, post.slug))).filter(path => pages.has(path)));
  const incoming = incomingPostLinks(site, pages, paths);
  for (const post of posts) { const path = canonicalPath(site.config, pagePath(site.config, post.slug)); checks.push(...postChecks(site, post, pages.get(path) ?? ""), ...renderedPostChecks(site, post, pages.get(path) ?? "", pages, true, incoming)); }
  checks.push(
    check("site", "Live verification", "Core Web Vitals", "unknown", "Live field performance has not been measured by this local check.", "Measure the deployed site in PageSpeed Insights and Search Console.", SEO_SOURCES[2]?.url),
    check("site", "Live verification", "Indexing and rankings", "unknown", "Indexing, backlinks and rankings cannot be established from a static build.", "Inspect deployed URLs and coverage in Search Console."),
    check("site", "Live verification", "Crawl delivery and HTTP robots", "unknown", "Live status codes, redirects, robots.txt, X-Robots-Tag, image delivery and Google-selected canonicals are not measured by this local check.", "Inspect deployed article/image URLs, sitemap, HTTP headers and robots.txt in Search Console.", SEO_SOURCES[3]?.url),
    check("site", "Live verification", "AI search crawler access", "unknown", "No live robots.txt, CDN/WAF access, authenticated delivery or provider retrieval was tested. A static build and AI query buttons cannot establish AI search visibility.", "Verify the real public origin with Googlebot, OAI-SearchBot and Claude-SearchBot; separately review Claude-User retrieval. GPTBot/ClaudeBot training choices are independent. ChatGPT-User is user initiated and robots rules may not apply.", "https://developers.openai.com/api/docs/bots"),
    check("site", "Live verification", "AI citations and answer quality", "unknown", "Provider inclusion, correct citations and answer quality are unmeasured. There is no special AEO schema, guaranteed citation or ranking score in these checks.", "Test representative real user questions against the deployed preferred URL and inspect source/citation accuracy. AI links are optional reading utilities, not ranking signals.", "https://developers.google.com/search/docs/appearance/ai-features"),
    measured("site", "Discovery", "HTTPS origin", site.config.origin.startsWith("https://"), "Checks the configured public origin scheme; TLS and delivery still need live verification.", "Set origin to the public HTTPS address."),
  );
  const counts = new Map<string, StatusCounts>();
  for (const check of checks) {
    const current = counts.get(check.path) ?? { green: 0, amber: 0, red: 0, unknown: 0 };
    current[check.status]++; counts.set(check.path, current);
  }
  const summaries = posts.map((post) => { const path = canonicalPath(site.config, pagePath(site.config, post.slug)); return summary(path, post.title, counts.get(path)); });
  summaries.push(...directoryDocuments(site).map(doc => summary(doc.path, doc.title, counts.get(doc.path))));
  const siteSummary: SeoSummary = { path: "site", title: "Site checks", status: checks.some((item) => item.status === "red") ? "red" : checks.some((item) => item.status === "amber") ? "amber" : checks.some((item) => item.status === "unknown") ? "unknown" : "green", green: String(checks.filter((item) => item.status === "green").length), amber: String(checks.filter((item) => item.status === "amber").length), red: String(checks.filter((item) => item.status === "red").length), unknown: String(checks.filter((item) => item.status === "unknown").length) };
  return { checks, summaries: [siteSummary, ...summaries] };
}
