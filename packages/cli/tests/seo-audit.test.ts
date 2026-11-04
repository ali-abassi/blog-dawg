import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { loadConfig } from "../src/core/config.js";
import { headTags, robotsDirectives } from "../src/core/head.js";
import { blogPosting, organizationNode, personNode } from "../src/core/schema.js";
import { renderedSeoIssues, seoReport } from "../src/core/seo.js";
import { renderedPostChecks } from "../src/core/seo-rendered.js";
import { loadSite, type Site } from "../src/core/site.js";
import { renderAll } from "../src/core/build.js";
import { extraPaths } from "../src/core/emit.js";
import { makeConfig, makePost } from "./helpers.js";
const fixture = new URL("./fixtures/site", import.meta.url).pathname;
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function configWith(value: Record<string, unknown>) { const root = mkdtempSync(join(tmpdir(), "blogdawg-seo-audit-")); dirs.push(root); const raw = JSON.parse(readFileSync(join(fixture, "blog.config.json"), "utf8")); writeFileSync(join(root, "blog.config.json"), JSON.stringify({ ...raw, ...value })); return root; }
function rendered(): { site: Site; pages: Map<string, string> } { const site = loadSite(fixture); for (const post of site.posts) post.mtime = post.updated; return { site, pages: renderAll(site, extraPaths(site)).pages }; }

it("validates preview and article controls without changing existing defaults", () => {
  const defaults = loadConfig(configWith({}));
  expect(robotsDirectives(defaults)).toBe("index, follow, max-image-preview:large");
  expect(defaults.article).toEqual({ contents: true, readingProgress: true, downloadPdf: true, listen: true, aiLinks: true, aiPrompt: "", infographicPosition: "mid-article" });
  const config = loadConfig(configWith({ robots: { maxImagePreview: "standard", maxSnippet: 80, maxVideoPreview: -1 }, article: { contents: false, infographicPosition: "after-intro" } }));
  expect(robotsDirectives(config)).toBe("index, follow, max-image-preview:standard, max-snippet:80, max-video-preview:-1");
  expect(config.article?.contents).toBe(false);
  for (const robots of [{ maxSnippet: -2 }, { maxSnippet: 0.5 }, { maxVideoPreview: "-1" }, { maxImagePreview: "huge" }, { maxImagePreview: null }, { maxSnipet: 80 }]) expect(() => loadConfig(configWith({ robots }))).toThrow("robots");
  for (const article of [{ contents: "false" }, { readingProgress: "false" }, { infographicPosition: null }, { infographicPosition: "top" }, { content: false }]) expect(() => loadConfig(configWith({ article }))).toThrow("article");
});
it("preserves absolute asset URLs and slashless author identity in schema", () => {
  const config = makeConfig(); config.trailingSlash = false;
  config.publisher.logo = "https://cdn.test/logo.png";
  config.authors[0]!.avatar = "https://cdn.test/ann.png";
  expect(organizationNode(config).logo).toBe("https://cdn.test/logo.png");
  expect(personNode(config, "ann").image).toBe("https://cdn.test/ann.png");
  expect(personNode(config, "ann").url).toBe("https://demo.test/blog/author/ann");
  expect(blogPosting(config, makePost(), "https://demo.test/blog/hello", "/blog/cover.png").image).toBe("https://demo.test/blog/cover.png");
});
it("checks injected article images instead of incorrectly claiming no source-body images", () => {
  const { site, pages } = rendered();
  const article = site.posts[0]!, path = `/blog/${article.slug}/`;
  pages.set(path, pages.get(path)!.replace("</article>", '<img src="/new.png" width="1200" height="800" data-alt="not-an-alt"></article>'));
  const report = seoReport(site, { errors: [], warnings: [] }, pages);
  const image = report.checks.find((check) => check.path === path && check.check === "Image alternatives");
  expect(image?.status).toBe("red"); expect(image?.message).toContain("rendered article images");
  expect(renderedSeoIssues(site, pages).some((issue) => issue.path === path && issue.code === "SEO-IMAGE-ALTERNATIVES")).toBe(true);
});
it("rejects conflicting rendered noindex, invalid JSON-LD and mismatched social previews", () => {
  const { site, pages } = rendered(); const article = site.posts[0]!, path = `/blog/${article.slug}/`;
  pages.set(path, pages.get(path)!.replace("</head>", '<meta content="noindex" name="googlebot"><meta name="twitter:image" content="/relative.png"><script type="application/ld+json">{broken}</script></head>'));
  const codes = renderedSeoIssues(site, pages).map((issue) => issue.code);
  expect(codes).toContain("SEO-ROBOTS-INDEXING"); expect(codes).toContain("SEO-ARTICLE-SCHEMA"); expect(codes).toContain("SEO-SOCIAL-IMAGE-AGREEMENT");
});
it("recognizes same-origin absolute incoming links and keeps live/originality unknown", () => {
  const { site, pages } = rendered(); const article = site.posts[0]!, path = `/blog/${article.slug}/`;
  const output = pages.get(path)!;
  const limited = new Map([[path, output], ["/source/", `<a href="${site.config.origin}${path}">Useful article</a>`]]);
  const report = seoReport(site, { errors: [], warnings: [] }, limited);
  expect(report.checks.find((check) => check.path === path && check.check === "Incoming internal links")?.status).toBe("green");
  for (const name of ["Core Web Vitals", "Indexing and rankings", "Crawl delivery and HTTP robots", "Original value and completeness"]) expect(report.checks.find((check) => check.check === name)?.status).toBe("unknown");
  const omitted = seoReport(site, { errors: [], warnings: [] }, new Map());
  expect(omitted.checks.filter((check) => check.path === path).some((check) => check.status === "green")).toBe(false);
});
it("emits X image alt and honors preview limits while preserving draft noindex", () => {
  const config = makeConfig(); config.robots = { maxImagePreview: "large", maxSnippet: -1, maxVideoPreview: 0 };
  const input = { title: "Article", description: "Specific article summary", canonical: "https://demo.test/blog/a/", type: "article" as const, published: "2026-01-01", modified: "2026-01-01", image: { url: "https://demo.test/cover.png", alt: "A useful cover", width: 1200, height: 675 }, jsonLd: [], noindex: false, paged: false, iconHref: "", cssHref: "/blog.css", markdownHref: "" };
  expect(headTags(config, input)).toContain('name="twitter:image:alt" content="A useful cover"');
  expect(headTags(config, input)).toContain("max-snippet:-1, max-video-preview:0");
  const draft = headTags(config, { ...input, noindex: true });
  expect(draft).toContain('content="noindex, nofollow"'); expect(draft).not.toContain("max-snippet");
});
it("rejects a head-only custom article even when metadata is valid", () => {
  const {site,pages}=rendered(); const post=site.posts[0]!, path=`/blog/${post.slug}/`;
  const head=/<head[^>]*>([\s\S]*?)<\/head>/.exec(pages.get(path)!)?.[1] ?? "";
  expect(head).not.toBe(""); pages.set(path,head);
  const codes=renderedSeoIssues(site,pages).filter(issue=>issue.path===path).map(issue=>issue.code);
  expect(codes).toContain("SEO-ARTICLE-HEADING");expect(codes).toContain("SEO-ARTICLE-INFOGRAPHIC");
});


it("keeps full link advice in SEO reports and all critical checks in the build gate", () => {
  const { site, pages } = rendered(), post = site.posts[0]!, path = `/blog/${post.slug}/`;
  const html = pages.get(path)!.replace("</article>", '<img src="/missing-alt.png"></article>');
  pages.set(path, html);
  pages.set("/relevant/", `<a href="${site.config.origin}${path}">Read the article</a>`);
  const full = renderedPostChecks(site, post, html, pages), gate = renderedPostChecks(site, post, html, pages, false);
  expect(full.find(check => check.check === "Incoming internal links")?.status).toBe("green");
  expect(full.some(check => check.check === "Contextual internal links")).toBe(true);
  expect(gate.filter(check => check.status === "red")).toEqual(full.filter(check => check.status === "red"));
  expect(renderedSeoIssues(site, pages)).toContainEqual(expect.objectContaining({ path, code: "SEO-IMAGE-ALTERNATIVES" }));
});

it("preserves incoming-link counts for full SEO reports across duplicate, hidden and self links", () => {
  const { site } = rendered();
  const posts = site.posts.filter(post => !post.draft && !post.noindex), paths = posts.map(post => `/blog/${post.slug}/`);
  const pages = new Map(paths.map(path => [path, `<a href="${path}">Self</a>`]));
  const [first, second] = paths;
  pages.set("/links/", `<a href="${first}">One</a><a href="${first}">Again</a><a rel="nofollow" href="${second}">No follow</a><span hidden><a href="${second}">Hidden</a></span><a href="https://external.example${first}">External</a>`);
  pages.set("/relative/", `<a href="${second}?source=reader">Another</a>`);
  const report = seoReport(site, { errors: [], warnings: [] }, pages);
  for (const [index, post] of posts.entries()) {
    const path = paths[index]!, direct = renderedPostChecks(site, post, pages.get(path)!, pages).find(check => check.check === "Incoming internal links");
    const shared = report.checks.find(check => check.path === path && check.check === "Incoming internal links");
    expect(shared).toEqual(direct);
  }
  expect(report.checks.find(check => check.path === first && check.check === "Incoming internal links")?.message).toContain("1 other rendered pages");
  expect(report.checks.find(check => check.path === second && check.check === "Incoming internal links")?.message).toContain("1 other rendered pages");
});

it("keeps every SEO summary consistent with its detailed checks", () => {
  const { site, pages } = rendered(), report = seoReport(site, { errors: [{ path: "/blog/alpha/", code: "CUSTOM", message: "Review this article" }], warnings: [] }, pages);
  for (const summary of report.summaries) {
    const related = summary.path === "site" ? report.checks : report.checks.filter(check => check.path === summary.path);
    for (const status of ["green", "amber", "red", "unknown"] as const) expect(Number(summary[status]), `${summary.path} ${status}`).toBe(related.filter(check => check.status === status).length);
    const expected = related.some(check => check.status === "red") ? "red" : related.some(check => check.status === "amber") ? "amber" : related.some(check => check.status === "unknown") ? "unknown" : "green";
    expect(summary.status, summary.path).toBe(expected);
  }
});
