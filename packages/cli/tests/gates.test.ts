import { expect, it } from "vitest";
import { contentGates } from "../src/core/gates.js";
import { altGate, brokenLinkGate, canonicalGate, documentGates, linkGates, orphanGate } from "../src/core/linkgates.js";
import { loadSite, type Site } from "../src/core/site.js";
import type { Post } from "../src/core/types.js";

const ROOT = new URL("./fixtures/site", import.meta.url).pathname;

function freshSite(): Site {
  const site = loadSite(ROOT);
  for (const post of site.posts) post.mtime = post.updated;
  return site;
}

function codes(site: Site): string[] {
  return contentGates(site).errors.map((error) => error.code);
}

function clonePost(post: Post): Post {
  return { ...post, hubs: [...post.hubs], tags: [...post.tags], authors: [...post.authors], faq: [...post.faq] };
}

it("passes every content gate on the clean fixture", () => {
  expect(contentGates(freshSite()).errors).toEqual([]);
});

it("catches duplicate and near-duplicate titles and descriptions", () => {
  const dupe = freshSite();
  const copy = clonePost(dupe.posts[0] as Post);
  copy.slug = "alpha-copy";
  dupe.posts.push(copy);
  expect(codes(dupe)).toContain("DUP-TITLE");
  expect(codes(dupe)).toContain("DUP-DESC");

  const near = freshSite();
  const row = near.rows[0];
  const sibling = near.rows[1];
  if (!row || !sibling) throw new Error("fixture rows missing");
  sibling.title = row.title.replace(/.$/, "!");
  sibling.description = row.description;
  expect(codes(near)).toContain("NEAR-DUP");
});

it("catches thin pages and boilerplate families", () => {
  const thin = freshSite();
  const post = thin.posts[0] as Post;
  post.words = 3;
  post.html = "<p>far too short</p>";
  expect(codes(thin)).toContain("THIN");

  const boiler = freshSite();
  for (const row of boiler.rows) {
    row.title = "Fixture comparison of colors for testing purposes here";
  }
  expect(codes(boiler)).toContain("BOILERPLATE");
});

it("warns about remote and oversized local covers but accepts small local covers", () => {
  const site = freshSite();
  const alpha = site.posts.find((post) => post.slug === "alpha");
  const beta = site.posts.find((post) => post.slug === "beta");
  if (!alpha || !beta) throw new Error("fixture posts missing");
  alpha.cover = "/blog/covers/tiny.svg";
  beta.cover = "/blog/covers/heavy.jpg";
  const remote = clonePost(alpha);
  remote.slug = "remote-cover";
  remote.title = "Remote cover fixture post";
  remote.description = "A separate fixture post with a remote cover image.";
  remote.cover = "https://images.example.test/cover.jpg";
  site.posts.push(remote);

  const warnings = contentGates(site).warnings.filter((warning) =>
    warning.code === "HEAVY-COVER" || warning.code === "REMOTE-COVER",
  );
  expect(warnings).toEqual([
    {
      code: "HEAVY-COVER",
      path: "/blog/beta/",
      message: "cover is 205 KB (limit 200 KB); convert to WebP ~1200px",
    },
    {
      code: "REMOTE-COVER",
      path: "/blog/remote-cover/",
      message: "cover is served from another host; download it into static/covers so its size is known and cached",
    },
  ]);
});

it("catches bad references, missing provenance, slugs, dates, and paths", () => {
  const refs = freshSite();
  (refs.posts[0] as Post).authors = ["ghost"];
  (refs.posts[0] as Post).hubs = ["category/gone"];
  expect(codes(refs).filter((code) => code === "SCHEMA")).toHaveLength(2);

  const prov = freshSite();
  const row = prov.rows[0];
  if (!row) throw new Error("fixture row missing");
  row.sources = [];
  row.html = "<p>Conversion rose 12% after the change.</p>";
  expect(codes(prov)).toContain("NO-PROVENANCE");

  const slug = freshSite();
  (slug.posts[0] as Post).slug = "12345";
  expect(codes(slug)).toContain("BAD-SLUG");

  const stale = freshSite();
  (stale.posts[0] as Post).mtime = "2026-09-27";
  (stale.posts[0] as Post).updated = "2026-01-03";
  expect(codes(stale)).toContain("STALE-DATE");
  const future = freshSite();
  (future.posts[0] as Post).date = "2999-01-01";
  expect(codes(future)).toContain("STALE-DATE");

  const collision = freshSite();
  const copy = clonePost(collision.posts[0] as Post);
  copy.slug = (collision.posts[0] as Post).slug;
  copy.title = "A different title entirely for collisions";
  copy.description = "A different description entirely for collisions here.";
  collision.posts.push(copy);
  expect(codes(collision)).toContain("DUP-PATH");
});

it("reports the full failing-blog fixture with one code per defect", () => {
  const site = loadSite(new URL("./fixtures/failing-blog", import.meta.url).pathname);
  for (const post of site.posts) if (post.slug === "stale") post.mtime = "2026-09-27";
  const found = contentGates(site).errors.map((error) => error.code);
  for (const code of ["DUP-TITLE", "DUP-DESC", "NEAR-DUP", "THIN", "SCHEMA", "NO-PROVENANCE", "STALE-DATE", "DUP-PATH"]) {
    expect(found).toContain(code);
  }
});

it("catches broken links, orphans, missing alt, and canonical drift", () => {
  const config = freshSite().config;
  const pages = new Map([
    ["/blog/", '<html><head><link rel="canonical" href="https://fixture.test/blog/"></head><body><a href="/blog/a/">A</a></body></html>'],
    ["/blog/a/", '<html><head><link rel="canonical" href="https://fixture.test/blog/a/"></head><body><a href="/blog/gone/">Gone</a><img src="/x.png"></body></html>'],
    ["/blog/lonely/", '<html><head><link rel="canonical" href="https://wrong.test/blog/lonely/"></head><body><p>Hi</p></body></html>'],
  ]);
  const known = new Set(["/blog/", "/blog/a/", "/blog/lonely/"]);
  expect(brokenLinkGate(config, pages, known, new Set())).toHaveLength(1);
  expect(orphanGate(pages, new Set(["/blog/"])).map((issue) => issue.path)).toEqual(["/blog/lonely/"]);
  expect(altGate(pages).map((issue) => issue.path)).toEqual(["/blog/a/"]);
  expect(canonicalGate(config, pages).map((issue) => issue.path)).toEqual(["/blog/lonely/"]);
});


it("preserves alt and canonical findings and their order when checking documents together", () => {
  const config = freshSite().config;
  const pages = new Map([
    ["/blog/a/", '<html><head><link rel="canonical" href="https://fixture.test/blog/a/"></head><body><img src="one"><div hidden><img src="ignored"></div></body></html>'],
    ["/blog/b/", '<html><head><link rel="canonical" href="https://wrong.test/first"><link rel="canonical" href="https://wrong.test/second"></head><body><img src="two"></body></html>'],
    ["/blog/c/", '<html><head><link rel="canonical" href="https://publisher.example/original/"></head><body><img alt="A description" src="three"></body></html>'],
    ["/blog/d/", '<html><head><link rel="canonical" href="javascript:bad"></head><body></body></html>'],
  ]);
  const overrides = new Map([["/blog/c/", "https://publisher.example/original/"]]);
  expect(documentGates(config, pages, overrides)).toEqual([...altGate(pages), ...canonicalGate(config, pages, overrides)]);
  expect(documentGates(config, pages, overrides).map(issue => issue.code)).toEqual(["MISSING-ALT", "MISSING-ALT", "MIXED-CANONICAL", "MIXED-CANONICAL", "MIXED-CANONICAL"]);
});


it("retains broken-anchor and orphan findings when link checks share parsed pages", () => {
  const config = freshSite().config;
  const pages = new Map([
    ["/blog/", '<a href="/blog/a/#good">A</a><a href="/blog/a/#hidden">Hidden target</a><a href="/blog/missing/">Missing</a>'],
    ["/blog/a/", '<h1 id="good">A</h1><div hidden id="hidden">Hidden</div><a href="#good">Good</a><a href="#missing">Bad</a><a href="/blog/b/#caf%C3%A9">Named anchor</a>'],
    ["/blog/b/", '<a name="café">Named target</a><a href="https://fixture.test/blog/a/">Back</a>'],
    ["/blog/lonely/", "<p>No incoming links</p>"],
  ]);
  const roots = new Set(["/blog/"]), known = new Set(pages.keys()), skip = new Set<string>();
  const issues = linkGates(config, pages, known, skip, roots);
  expect(issues).toEqual([...brokenLinkGate(config, pages, known, skip), ...orphanGate(pages, roots, config.origin)]);
  expect(issues.filter(issue => issue.code === "BROKEN-LINK")).toHaveLength(3);
  expect(issues).toContainEqual(expect.objectContaining({ code: "ORPHAN", path: "/blog/lonely/" }));
});
