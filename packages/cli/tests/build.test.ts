import { expect, it } from "vitest";
import { renderAll } from "../src/core/build.js";
import { buildSitemaps, extraPaths, hubFeed, mainAtom, mainFeed, ogJobs, searchIndex } from "../src/core/emit.js";
import { loadSite } from "../src/core/site.js";
import { outputFile } from "../src/core/urls.js";

const ROOT = new URL("./fixtures/site", import.meta.url).pathname;

it("writes slashless canonical pages beside host site HTML", () => {
  expect(outputFile("dist", "/blog", false)).toBe("dist/blog.html");
  expect(outputFile("dist", "/blog/post", false)).toBe("dist/blog/post.html");
  expect(outputFile("dist", "/blog/feed.xml", false)).toBe("dist/blog/feed.xml");
});

function freshRendered() {
  const site = loadSite(ROOT);
  for (const post of site.posts) post.mtime = post.updated;
  return { site, rendered: renderAll(site, extraPaths(site)) };
}

it("renders the fixture with zero gate errors and all page types", () => {
  const { rendered } = freshRendered();
  expect(rendered.report.errors).toEqual([]);
  const paths = [...rendered.pages.keys()];
  expect(paths).toContain("/blog/");
  expect(paths).toContain("/blog/alpha/");
  expect(paths).toContain("/blog/category/news/");
  expect(paths).toContain("/blog/author/ann/");
  expect(paths).toContain("/blog/about/");
  expect(paths).toContain("/blog/compare/");
  expect(paths).toContain("/blog/compare/red-vs-blue/");
  expect(rendered.omitted).toEqual([]);
});

it("is byte-deterministic across runs", () => {
  const first = freshRendered().rendered;
  const second = freshRendered().rendered;
  expect([...second.pages.entries()]).toEqual([...first.pages.entries()]);
});

it("emits feeds, sitemaps, search index, and one OG job per visual page", () => {
  const { site, rendered } = freshRendered();
  const feed = mainFeed(site, rendered);
  expect(feed).toContain("<title>Alpha release notes</title>");
  expect(feed).toContain("Beta testing discipline");
  expect(mainAtom(site, rendered)).toContain("<feed");
  const maps = buildSitemaps(site, rendered);
  expect(maps.index).toContain("sitemap-posts.xml");
  expect(maps.index).toContain("sitemap-rows.xml");
  expect(maps.posts).toContain("/blog/alpha/");
  expect(maps.rows).toContain("/blog/compare/red-vs-blue/");
  const entries = JSON.parse(searchIndex(site, rendered)) as { title: string }[];
  expect(entries.length).toBeGreaterThan(2);
  const jobs = ogJobs(site, rendered);
  expect(jobs.map((job) => job.file)).toContain("og/post-alpha.png");
  expect(jobs.map((job) => job.file)).toContain("og/comparison-red-vs-blue.png");
});

it("reports an older article's newer revision in Atom and its author sitemap", () => {
  const site = loadSite(ROOT);
  const older = site.posts.find((post) => post.slug === "alpha")!;
  older.updated = "2026-03-10";
  for (const post of site.posts) post.mtime = post.updated;
  const rendered = renderAll(site, extraPaths(site));
  const atom = mainAtom(site, rendered);
  expect(atom).toContain("<published>2026-01-02T00:00:00Z</published>\n    <updated>2026-03-10T00:00:00Z</updated>");
  expect(atom.match(/<updated>2026-03-10T00:00:00Z<\/updated>/g)).toHaveLength(2);
  expect(mainFeed(site, rendered)).toContain("<pubDate>Fri, 02 Jan 2026 00:00:00 GMT</pubDate>");
  expect(buildSitemaps(site, rendered).authors).toContain("<loc>https://fixture.test/blog/author/ann/</loc>\n    <lastmod>2026-03-10</lastmod>");
});

it("never builds or gates a draft static page", async () => {
  const { cpSync, mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "blogdawg-draft-"));
  try {
    cpSync(ROOT, dir, { recursive: true });
    writeFileSync(join(dir, "content", "pages", "stub.md"), "---\ntitle: Stub\ndescription: A short starter page.\ndraft: true\n---\n\nToo short.\n");
    const site = loadSite(dir);
    for (const post of site.posts) post.mtime = post.updated;
    const rendered = renderAll(site, extraPaths(site));
    expect([...rendered.pages.keys()]).not.toContain("/blog/stub/");
    expect(rendered.report.errors).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


it.each([["/blog", true], ["/blog", false], ["", true], ["", false]])("uses canonical feed links (basePath=%s, trailingSlash=%s)", (basePath, trailingSlash) => {
  const site = loadSite(ROOT); site.config.basePath = basePath; site.config.trailingSlash = trailingSlash;
  for (const post of site.posts) post.mtime = post.updated;
  const rendered = renderAll(site, extraPaths(site)), suffix = trailingSlash ? "/" : "";
  const home = `https://fixture.test${basePath ? `${basePath}${suffix}` : "/"}`, hub = `https://fixture.test${basePath}/category/news${suffix}`;
  expect(mainFeed(site, rendered)).toContain(`<link>${home}</link>`);
  expect(mainAtom(site, rendered)).toContain(`<link href="${home}"/>`);
  expect(mainAtom(site, rendered)).toContain(`<id>${home}</id>`);
  expect(hubFeed(site, rendered, "category/news")).toContain(`<link>${hub}</link>`);
});
