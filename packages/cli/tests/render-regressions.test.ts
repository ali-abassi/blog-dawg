import { expect, it } from "vitest";
import { articleSections } from "../src/core/article.js";
import { articleListenText } from "../src/core/article-tools.js";
import { loadSite } from "../src/core/site.js";
import { renderHome } from "../src/core/pages.js";
import { renderAuthor, renderHub, renderTag } from "../src/core/pages2.js";
import { filedUnder } from "../src/core/pagebits.js";
import { makePost } from "./helpers.js";

const fixture = new URL("./fixtures/site", import.meta.url).pathname;

it("paginates one stable latest list without repeating its boundary story", () => {
  const site = loadSite(fixture);
  site.posts = Array.from({ length: 13 }, (_, index) => makePost({ slug: `story-${index}`, title: `Story ${index}`, featured: index === 3 }));
  const lists = [1, 2].map(page => renderHome(site, page).html.match(/<ul class="bk-tiles">([\s\S]*?)<\/ul>/)?.[1] ?? "");
  const slugs = lists.flatMap(list => [...list.matchAll(/href="\/blog\/(story-\d+)\/"/g)].map(match => match[1]));
  expect(slugs).toHaveLength(12);
  expect(new Set(slugs).size).toBe(12);
  expect(slugs).not.toContain("story-3");
  expect(slugs).toContain("story-12");
});

it("omits an empty Latest section and duplicate topic links", () => {
  const site = loadSite(fixture);
  site.posts = [makePost({ cluster: "category/news", hubs: ["category/news"] })];
  expect(renderHome(site, 1).html).not.toContain('id="bk-latest"');
  const filed = filedUnder(site, ["category/news", "category/news"]);
  expect([...filed.matchAll(/href="\/blog\/category\/news\/"/g)]).toHaveLength(1);
});

it("decodes authored heading entities once for readable contents labels and targets", () => {
  expect(articleSections('<h2 id="a&amp;b">A &quot;quote&quot; &#8212; &lt;tag&gt; &amp; B</h2>')).toEqual([
    { id: "a&b", label: 'A "quote" — <tag> & B' },
  ]);
});

it("separates table cells when narrating authored comparisons", () => {
  expect(articleListenText(makePost({ html: '<table><tr><th>Plan</th><th>Price</th></tr><tr><td>Basic</td><td>$10</td></tr></table>' })))
    .toBe("Plan Price\nBasic $10");
});

it("keeps directory metadata and visible author context specific", () => {
  const site = loadSite(fixture), author = site.authors[0]!;
  author.bio = "";
  const page = renderAuthor(site, author, 2).html;
  expect(page).toContain(`<title>${author.name} — page 2 | ${site.config.siteName}</title>`);
  expect(page).toContain(`<p>Posts by ${author.name} on the ${site.config.siteName} blog.</p>`);
  expect(renderTag(site, "news", site.posts, 2).html).toContain("Posts tagged news — page 2");
});

it("includes generated hub entries in collection metadata and hides unpublished sibling counts", () => {
  const site = loadSite(fixture), hub = site.hubs[0]!;
  hub.rows = [site.rows[0]!];
  const sibling = site.hubs.find(other => other.key !== hub.key)!;
  sibling.kind = hub.kind;
  sibling.posts = [makePost({ draft: true }), makePost({ noindex: true })];
  sibling.rows = [];
  const html = renderHub(site, hub, 1).html;
  const schema = JSON.parse(html.match(/<script type="application\/ld\+json">([^<]*"CollectionPage"[^<]*)<\/script>/)![1]!);
  expect(schema.mainEntity.itemListElement).toContainEqual(expect.objectContaining({ name: hub.rows[0]!.title }));
  expect(html).toContain("<span>0 entries</span>");
});

it("describes only visible cards in paginated tag and mixed hub collections", () => {
  const site = loadSite(fixture), hub = site.hubs[0]!;
  const posts = Array.from({ length: 8 }, (_, index) => makePost({ slug: `article-${index}`, title: `Article ${index}` }));
  const rows = Array.from({ length: 4 }, (_, index) => ({ ...site.rows[0]!, path: `comparisons/item-${index}`, title: `Comparison ${index}` }));
  hub.posts = posts;
  hub.rows = rows;
  const tagPosts = [...posts, ...Array.from({ length: 4 }, (_, index) => makePost({ slug: `extra-${index}`, title: `Extra ${index}` }))];
  const assertCards = (html: string) => {
    const list = html.match(/<ul class="bk-list">([\s\S]*?)<\/ul>/)![1]!;
    const cards = [...list.matchAll(/<h3><a href="([^"]+)">([^<]+)<\/a><\/h3>/g)]
      .map(match => ({ url: `${site.config.origin}${match[1]}`, name: match[2] }));
    const schema = JSON.parse(html.match(/<script type="application\/ld\+json">([^<]*"CollectionPage"[^<]*)<\/script>/)![1]!);
    expect(cards).toHaveLength(10);
    expect(schema.mainEntity.itemListElement.map(({ url, name }: { url: string; name: string }) => ({ url, name }))).toEqual(cards);
  };
  assertCards(renderTag(site, "news", tagPosts, 1).html);
  assertCards(renderHub(site, hub, 1).html);
  expect(renderTag(site, "news", tagPosts, 2).html).not.toContain('"@type":"CollectionPage"');
  expect(renderHub(site, hub, 2).html).not.toContain('"@type":"CollectionPage"');
});
