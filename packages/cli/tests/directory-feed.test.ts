import { expect, it } from "vitest";
import { directoryFeed, directoryFeedPath } from "../src/core/directory-feed.js";
import type { Site } from "../src/core/site.js";
import type { DirectoryConfig, GeneratedRow } from "../src/core/types.js";
import { makeConfig } from "./helpers.js";

const directory: DirectoryConfig = { family: "providers", title: "Video & creative tools", description: "Dated research on useful tools and their limitations.", pageSize: 24, categories: [{ slug: "creative", name: "Creative & visual", description: "Tools for visual projects." }] };
function row(slug: string, snapshot = "2026-01-01", overrides: Partial<GeneratedRow> = {}): GeneratedRow {
  return { family: "providers", slug, title: `Tool ${slug}`, description: `A short summary about ${slug}.`, path: `providers/${slug}`, html: "<p>BODY-ONLY-CONTENT</p>", words: 100, faq: [], hubs: [], data: { category: "creative", email: "CONTACT-ONLY@example.com", phone: "+1 604 555 0100" }, sources: ["https://example.com/docs"], snapshot, draft: false, noindex: false, ...overrides };
}
function site(rows: GeneratedRow[]): Site {
  return { root: "/unused", themeDir: "/unused", config: { ...makeConfig(), directories: [directory] }, rows, posts: [], authors: [], pages: [], families: [], hubs: [], ctaHtml: "" };
}

it("emits escaped RSS and Atom summaries with stable canonical identities and source-check dates", () => {
  const entry = row("first", "2026-03-02", { title: 'First & "best" <tool>', description: 'Useful <script> & examples. ]]> End.' }), input = site([entry]);
  const rss = directoryFeed(input, directory, "rss"), atom = directoryFeed(input, directory, "atom");
  expect(rss).toContain("<title>Video &amp; creative tools | Demo</title>");
  expect(rss).toContain("<title>First &amp; &quot;best&quot; &lt;tool&gt;</title>");
  expect(rss).toContain("<description>Useful &lt;script&gt; &amp; examples. ]]&gt; End.</description>");
  expect(rss).toContain("<guid>https://demo.test/blog/providers/first/</guid>");
  expect(rss).toContain("<pubDate>Mon, 02 Mar 2026 00:00:00 GMT</pubDate>");
  expect(rss).toContain("<category>Creative &amp; visual</category>");
  expect(rss).toContain('href="/blog/feed.xsl"');
  expect(atom).toContain('<link rel="self" href="https://demo.test/blog/providers/atom.xml"/>');
  expect(atom).toContain("<id>https://demo.test/blog/providers/first/</id>");
  expect(atom).toContain("<updated>2026-03-02T00:00:00Z</updated>");
  for (const xml of [rss, atom]) {
    expect(xml).not.toContain("BODY-ONLY-CONTENT"); expect(xml).not.toContain("CONTACT-ONLY"); expect(xml).not.toContain("604 555");
    expect(xml).toContain('href="https://demo.test/blog/providers/first/">View listing</a>');
  }
  entry.snapshot = "2026-03-03";
  expect(directoryFeed(input, directory, "rss")).toContain("<guid>https://demo.test/blog/providers/first/</guid>");
});

it("excludes draft, noindex, foreign-family, future and invalid-dated entries before taking the latest 50", () => {
  const rows = Array.from({ length: 60 }, (_, index) => row(`item-${String(index).padStart(2, "0")}`, new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10)));
  rows.push(row("hidden-draft", "2026-03-03", { draft: true }), row("hidden-noindex", "2026-03-03", { noindex: true }), row("foreign-family", "2026-03-03", { family: "places" }), row("future-entry", "2999-01-01"), row("invalid-entry", "2026-02-30"), row("missing-date", ""));
  const input = site(rows), rss = directoryFeed(input, directory, "rss"), atom = directoryFeed(input, directory, "atom");
  expect((rss.match(/<item>/g) ?? []).length).toBe(50);
  expect((atom.match(/<entry>/g) ?? []).length).toBe(50);
  const first = rss.indexOf("<item>"); expect(rss.slice(first, first + 120)).toContain("item-59");
  expect(rss).toContain("providers/item-10/"); expect(rss).not.toContain("providers/item-09/");
  for (const slug of ["hidden-draft", "hidden-noindex", "foreign-family", "future-entry", "invalid-entry", "missing-date"]) expect(rss + atom).not.toContain(slug);
});

it("keeps feeds public with search disabled and resolves mount/slash variants consistently", () => {
  const input = site([row("one")]), off = { ...directory, search: "off" as const };
  expect(directoryFeed(input, off, "rss")).toContain("providers/one/");
  input.config.basePath = ""; input.config.trailingSlash = false;
  expect(directoryFeedPath(input.config, off, "rss")).toBe("/providers/feed.xml");
  expect(directoryFeedPath(input.config, off, "atom")).toBe("/providers/atom.xml");
  const xml = directoryFeed(input, off, "atom");
  expect(xml).toContain('<link href="https://demo.test/providers"/>');
  expect(xml).toContain("<id>https://demo.test/providers/one</id>");
  expect(xml).toContain('href="/feed.xsl"');
});

it("orders equal dates deterministically and limits summary text while retaining valid Unicode", () => {
  const input = site([row("zebra"), row("alpha", "2026-01-01", { title: "🦷".repeat(300), description: `Unsafe\u0001\ud800 control ${"description ".repeat(100)}` })]);
  const xml = directoryFeed(input, directory, "rss");
  expect(xml.indexOf("providers/alpha/")).toBeLessThan(xml.indexOf("providers/zebra/"));
  expect(xml).not.toContain("\u0001"); expect(xml).not.toContain("\ud800"); expect(xml).toContain("🦷");
  const body = xml.slice(xml.indexOf("<item>"));
  const title = /<title>(.*?)<\/title>/.exec(body)![1]!;
  const description = /<description>(.*?)<\/description>/.exec(body)![1]!;
  expect(Array.from(title)).toHaveLength(200); expect(Array.from(description)).toHaveLength(400);
});

it("emits an empty feed without inventing a recent update when no dated public entries remain", () => {
  const input = site([row("unpublished", "2026-01-01", { draft: true })]);
  expect(directoryFeed(input, directory, "rss")).not.toContain("<lastBuildDate>");
  const atom = directoryFeed(input, directory, "atom");
  expect(atom).not.toContain("<entry>"); expect(atom).toContain("<updated>1970-01-01T00:00:00Z</updated>");
});
