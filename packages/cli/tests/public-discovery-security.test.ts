import { expect, it } from "vitest";
import { mainAtom, mainFeed, hubFeed, searchIndex } from "../src/core/emit.js";
import { loadSite } from "../src/core/site.js";
import type { RenderedSite } from "../src/core/build.js";
import { makePost } from "./helpers.js";

it("publishes bounded feed summaries and canonical links without exporting article bodies", () => {
  const site = loadSite(new URL("./fixtures/site", import.meta.url).pathname);
  site.posts = Array.from({ length: 55 }, (_, index) => makePost({ slug: `article-${index}`, title: `Article ${index}`, html: "<p>FULL_ARTICLE_PRIVATE_TO_THIS_PAGE</p>", canonicalUrl: index === 0 ? "https://original.example/preferred/" : "" }));
  site.posts.push(makePost({ slug: "draft-secret", draft: true }));
  const pages = new Map(site.posts.map(post => [`/blog/${post.slug}/`, post.html]));
  const rendered: RenderedSite = { kept: site, pages, omitted: [], known: new Set(pages.keys()), skip: new Set(), report: { errors: [], warnings: [] } };
  for (const feed of [mainFeed(site, rendered), mainAtom(site, rendered), hubFeed(site, rendered, "category/news")]) {
    expect(feed).not.toContain("FULL_ARTICLE_PRIVATE_TO_THIS_PAGE");
    expect(feed).not.toContain("article-50");
    expect(feed).not.toContain("draft-secret");
    expect(feed).toContain("Read article");
    expect(feed).toContain("https://original.example/preferred/");
    expect((feed.match(/<(?:item|entry)>/g) ?? []).length).toBe(50);
  }
});

it("does not duplicate segmented directory listings into the shared one-request JSON export", () => {
  const site = loadSite(new URL("../../../examples/showcase-blog", import.meta.url).pathname);
  const rows = site.rows.filter(row => row.family === "resources");
  expect(rows.length).toBeGreaterThan(0);
  const pages = new Map(rows.map(row => [`/blog/${row.path}/`, row.html]));
  const rendered: RenderedSite = { kept: site, pages, omitted: [], known: new Set(pages.keys()), skip: new Set(), report: { errors: [], warnings: [] } };
  expect(JSON.parse(searchIndex(site, rendered))).toEqual([]);
  site.config.directories!.find(directory => directory.family === "resources")!.searchProvider = "json";
  expect(JSON.parse(searchIndex(site, rendered))).toHaveLength(rows.length);
});
