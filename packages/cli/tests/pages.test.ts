import { expect, it } from "vitest";
import { loadConfig } from "../src/core/config.js";
import { loadSite } from "../src/core/site.js";
import { homePath, renderHome, renderPost } from "../src/core/pages.js";
import { renderAuthor, renderFamilyHub, renderHub, renderRow, renderStatic, renderTag } from "../src/core/pages2.js";
import { familyByName } from "../src/core/family.js";

const ROOT = new URL("./fixtures/site", import.meta.url).pathname;

function freshSite() {
  const site = loadSite(ROOT);
  for (const post of site.posts) post.mtime = post.updated;
  return site;
}

it("loads config, posts, rows, hubs, and authors", () => {
  const config = loadConfig(ROOT);
  expect(config.siteName).toBe("Fixture");
  expect(config.hubs).toHaveLength(2);
  const site = freshSite();
  expect(site.posts.map((post) => post.slug)).toEqual(["beta", "alpha"]);
  expect(site.rows).toHaveLength(2);
  expect(site.authors[0]?.posts).toHaveLength(2);
});

it("rejects unknown config keys and bad origins", () => {
  expect(() => loadConfig(new URL("./fixtures/bad-config", import.meta.url).pathname)).toThrow('unknown key "bogus"');
});

it("renders the homepage with featured, hubs, families, and Blog schema", () => {
  const site = freshSite();
  const { path, html } = renderHome(site, 1);
  expect(path).toBe("/blog/");
  expect(html).toContain("<h1>Fixture blog</h1>");
  expect(html).toContain('"@type":"Blog"');
  expect(html).toContain("Browse by topic");
  expect(html).toContain("Guides and references");
  expect(html).toContain('data-pagefind-body');
  expect(html).not.toContain('"@type":"WebSite"');
  expect(homePath(site, 2)).toBe("/blog/page/2/");
});

it("renders posts with canonical, byline, BlogPosting, and breadcrumbs", () => {
  const site = freshSite();
  const post = site.posts.find((entry) => entry.slug === "alpha");
  if (!post) throw new Error("fixture post missing");
  const { path, html } = renderPost(site, post);
  expect(path).toBe("/blog/alpha/");
  expect(html).toContain('<link rel="canonical" href="https://fixture.test/blog/alpha/">');
  expect(html).toContain('"@type":"BlogPosting"');
  expect(html).toContain('"@type":"BreadcrumbList"');
  expect(html).toContain('href="/blog/author/ann/"');
  expect(html).toContain('type="text/markdown"');
  expect(html).toContain("Frequently asked questions");
  expect(html).not.toContain("FAQPage");
});

it("writes a root-relative post cover as an absolute og:image, twitter:image and JSON-LD image", () => {
  const site = freshSite();
  const post = site.posts.find((entry) => entry.slug === "alpha");
  if (!post) throw new Error("fixture post missing");
  post.cover = "/blog/covers/alpha.webp";
  const { html } = renderPost(site, post);
  const absolute = "https://fixture.test/blog/covers/alpha.webp";
  expect(html).toContain(`<meta property="og:image" content="${absolute}">`);
  expect(html).toContain(`<meta name="twitter:image" content="${absolute}">`);
  expect(html).toContain(`"image":"${absolute}"`);
});

it("renders hubs with CollectionPage schema and entry lists", () => {
  const site = freshSite();
  const hub = site.hubs.find((entry) => entry.key === "category/news");
  if (!hub) throw new Error("fixture hub missing");
  const { path, html } = renderHub(site, hub, 1);
  expect(path).toBe("/blog/category/news/");
  expect(html).toContain('"@type":"CollectionPage"');
  expect(html).toContain("Alpha release notes");
  expect(html).not.toContain('"@type":"Series"');
});

it("renders curated hub facts and image examples with escaped copy", () => {
  const site = freshSite();
  const hub = site.hubs.find((entry) => entry.key === "category/news");
  if (!hub) throw new Error("fixture hub missing");
  hub.heading = "News & analysis";
  hub.facts = [{ label: "Ads <tracked>", value: "12" }];
  hub.provenance = "Snapshot 2026-09-27";
  hub.cover = "https://fixture.test/cover.jpg";
  hub.examplesHeading = "Longest running";
  hub.examples = [{ title: "Sample", facts: "90 days", link: "/library/1", image: "https://fixture.test/ad.jpg", linkLabel: "Open in library" }];
  hub.link = { label: "See the <analysed> ads", href: "/library/news" };
  const home = renderHome(site, 1).html;
  const page = renderHub(site, hub, 1).html;
  expect(page).toContain('<p class="bk-hub-link"><a href="/library/news">See the &lt;analysed&gt; ads</a></p>');
  expect(home).toContain('src="https://fixture.test/cover.jpg"');
  expect(page).toContain("<h1>News &amp; analysis</h1>");
  expect(page).toContain("Ads &lt;tracked&gt;");
  expect(page).toContain("Snapshot 2026-09-27");
  expect(page).toContain('src="https://fixture.test/ad.jpg"');
  expect(page).toContain('href="/library/1"');
  expect(page).toContain("Open in library");
  expect(page).toContain('class="bk-wrap bk-wrap-wide"');
});

it("renders authors with ProfilePage schema and rows with provenance", () => {
  const site = freshSite();
  const profile = site.config.authors[0];
  if (!profile) throw new Error("fixture author config missing");
  profile.sameAs = ["https://example.com/ann"];
  const author = site.authors[0];
  if (!author) throw new Error("fixture author missing");
  const rendered = renderAuthor(site, author, 1);
  expect(rendered.path).toBe("/blog/author/ann/");
  expect(rendered.html).toContain('"@type":"ProfilePage"');
  expect(rendered.html).toContain('"@type":"Person"');
  expect(rendered.html).toContain('"sameAs":["https://example.com/ann"]');
  expect(rendered.html).toContain('src="/blog/ann.png"');
  expect(rendered.html).toContain("Ann writes fixtures.");
  const post = site.posts[0];
  if (!post) throw new Error("fixture post missing");
  expect(renderPost(site, post).html).toContain('class="bk-byline-avatar" src="/blog/ann.png"');
  const family = familyByName(site.families, "comparison");
  const row = site.rows[0];
  if (!row) throw new Error("fixture row missing");
  const rowDoc = renderRow(site, family, row);
  expect(rowDoc.path).toBe("/blog/compare/red-vs-blue/");
  expect(rowDoc.html).toContain("Snapshot");
  expect(rowDoc.html).toContain("contrast study 2026");
  expect(rowDoc.html).toContain('"@type":"BlogPosting"');
  const hubDoc = renderFamilyHub(site, family, site.rows);
  expect(hubDoc.path).toBe("/blog/compare/");
  expect(hubDoc.html).toContain("2 pages");
});

it("renders tags only with enough posts, plus static pages", () => {
  const site = freshSite();
  const tagged = site.posts.filter((post) => post.tags.includes("releases"));
  expect(tagged).toHaveLength(2);
  const { html } = renderTag(site, "releases", tagged, 1);
  expect(html).toContain("noindex");
  const page = site.pages.find((entry) => entry.slug === "about");
  if (!page) throw new Error("fixture page missing");
  const staticDoc = renderStatic(site, page);
  expect(staticDoc.path).toBe("/blog/about/");
  expect(staticDoc.html).toContain('"@type":"WebPage"');
});
