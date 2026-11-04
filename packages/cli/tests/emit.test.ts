import { expect, it } from "vitest";
import { sitemapIndex, sitemapXml } from "../src/core/sitemap.js";
import { atomXml, feedXsl, rssXml } from "../src/core/feed.js";
import { ogPng, ogSvg, wrapTitle } from "../src/core/og.js";
import { makeConfig } from "./helpers.js";

it("wraps OG titles deterministically and renders PNG bytes", () => {
  expect(wrapTitle("One two three four five six")).toEqual(["One two three four five", "six"]);
  const config = makeConfig();
  const a = ogPng(ogSvg(config, { title: "Hello world", kicker: "Blog", stats: "3 posts" }));
  const b = ogPng(ogSvg(config, { title: "Hello world", kicker: "Blog", stats: "3 posts" }));
  expect(a.equals(b)).toBe(true);
  expect(a.subarray(1, 4).toString()).toBe("PNG");
});

it("emits sitemaps without priority/changefreq and an index", () => {
  const xml = sitemapXml([{ loc: "https://x.test/blog/a/", lastmod: "2026-01-02", images: ["https://x.test/blog/og/a.png"] }]);
  expect(xml).toContain("<loc>https://x.test/blog/a/</loc>");
  expect(xml).toContain("image:loc");
  expect(xml).not.toContain("priority");
  expect(xml).not.toContain("changefreq");
  const index = sitemapIndex(["https://x.test/blog/sitemap-posts.xml"], "2026-01-02");
  expect(index).toContain("<sitemapindex");
});

it("preserves publish dates and reports the most recent modification in feeds", () => {
  const config = makeConfig();
  const items = [{
    title: "T", link: "https://x.test/blog/t/", guid: "https://x.test/blog/t/",
    description: "D", html: "<p>Hi</p>", pubDate: "2026-03-01", updated: "2026-04-02",
    authorName: "Ann", authorEmail: "", categories: ["news"],
  }, {
    title: "Newer publication", link: "https://x.test/blog/new/", guid: "https://x.test/blog/new/",
    description: "D", html: "<p>Hi</p>", pubDate: "2026-03-15",
    authorName: "Ann", authorEmail: "", categories: [],
  }].reverse();
  const rss = rssXml(config, "https://x.test/blog/feed.xml", "https://x.test/blog/", items);
  expect(rss).toContain("<pubDate>Sun, 01 Mar 2026 00:00:00 GMT</pubDate>");
  expect(rss).toContain("<lastBuildDate>Thu, 02 Apr 2026 00:00:00 GMT</lastBuildDate>");
  expect(rss).toContain("<dc:creator>Ann</dc:creator>");
  expect(rss).toContain("feed.xsl");
  const atom = atomXml(config, "https://x.test/blog/atom.xml", "https://x.test/blog/", items);
  expect(atom).toContain("<published>2026-03-01T00:00:00Z</published>");
  expect(atom).toContain("<published>2026-03-01T00:00:00Z</published>\n    <updated>2026-04-02T00:00:00Z</updated>");
  expect(atom).toContain("<published>2026-03-15T00:00:00Z</published>\n    <updated>2026-03-15T00:00:00Z</updated>");
  expect(atom.match(/<updated>2026-04-02T00:00:00Z<\/updated>/g)).toHaveLength(2);
  expect(feedXsl()).toContain("xsl:stylesheet");
});

it("keeps feeds valid when article fields contain XML-incompatible characters", () => {
  const config = makeConfig(); config.siteName = "News 🦷\u0001"; config.description = "Research\uffff";
  const items = [{ title: "Guide 🦷\u0002", link: "https://x.test/blog/t/", guid: "https://x.test/blog/t/", description: "Summary\u0003", html: "<p>Evidence\u0004 ]]> 🦷</p>", pubDate: "2026-03-01", authorName: "Writer\ud800", authorEmail: "", categories: ["guides\u0005"] }];
  for (const xml of [rssXml(config, "https://x.test/feed.xml", "https://x.test/", items), atomXml(config, "https://x.test/atom.xml", "https://x.test/", items)]) {
    expect(xml).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u);
    expect(xml).toContain("Guide 🦷");
    expect(xml).toContain("]]]]><![CDATA[>");
  }
});

it("uses mount-level stylesheets for nested RSS and Atom and renders both namespaces", () => {
  const config = makeConfig(), url = "https://x.test/blog/providers/";
  expect(rssXml(config, `${url}feed.xml`, url, [])).toContain('href="/blog/feed.xsl"');
  expect(atomXml(config, `${url}atom.xml`, url, [])).toContain('href="/blog/feed.xsl"');
  const stylesheet = feedXsl();
  expect(stylesheet).toContain('xmlns:atom="http://www.w3.org/2005/Atom"');
  expect(stylesheet).toContain('select="rss/channel/item | atom:feed/atom:entry"');
  expect(stylesheet).toContain('select="title | atom:title"');
  expect(stylesheet).toContain("atom:link[not(@rel) or @rel='alternate']/@href");
  config.basePath = "";
  expect(atomXml(config, "https://x.test/atom.xml", "https://x.test/", [])).toContain('href="/feed.xsl"');
});
