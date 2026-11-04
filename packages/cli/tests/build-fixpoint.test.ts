import { expect, it } from "vitest";
import { renderAll } from "../src/core/build.js";
import { buildSitemaps, extraPaths, mainAtom, mainFeed, ogJobs, searchIndex } from "../src/core/emit.js";
import { pageLinks } from "../src/core/linkgates.js";
import { loadSite } from "../src/core/site.js";

const ROOT = new URL("./fixtures/site", import.meta.url).pathname;

function failingRenderedPost() {
  const site = loadSite(ROOT);
  for (const post of site.posts) post.mtime = post.updated;
  const beta = site.posts.find((post) => post.slug === "beta")!;
  // This passes source-content gates but fails the rendered date-order gate.
  beta.updated = "2000-01-01";
  beta.mtime = beta.updated;
  return site;
}

it("rerenders publication links and derived assets after a rendered-only article failure", () => {
  const site = failingRenderedPost();
  const extras = extraPaths(site);
  extras.add("/host-download.pdf");
  const rendered = renderAll(site, extras);

  expect(rendered.report.errors).toEqual([expect.objectContaining({ code: "SEO-PUBLICATION-DATE-ORDER", path: "/blog/beta/" })]);
  expect(rendered.omitted).toEqual(["/blog/beta/"]);
  expect(rendered.pages.has("/blog/")).toBe(true);
  expect(rendered.pages.has("/blog/alpha/")).toBe(true);
  expect(rendered.pages.has("/blog/author/ann/")).toBe(true);
  expect(rendered.pages.has("/blog/beta/")).toBe(false);
  expect(rendered.kept.posts.some((post) => post.slug === "beta")).toBe(false);
  expect(rendered.kept.hubs.flatMap((hub) => hub.posts).some((post) => post.slug === "beta")).toBe(false);
  expect(rendered.kept.authors.flatMap((author) => author.posts).some((post) => post.slug === "beta")).toBe(false);
  for (const html of rendered.pages.values()) {
    expect(pageLinks(html)).not.toContain("/blog/beta/");
    expect(html).not.toContain("Beta testing discipline");
  }
  for (const path of ["/blog/beta/", "/blog/beta.md", "/blog/og/post-beta.png", "/blog/infographics/beta-pinterest.png"]) expect(rendered.known.has(path)).toBe(false);
  expect(rendered.known.has("/host-download.pdf")).toBe(true);
  for (const output of [mainFeed(rendered.kept, rendered), mainAtom(rendered.kept, rendered), searchIndex(rendered.kept, rendered), buildSitemaps(rendered.kept, rendered).posts]) {
    expect(output).not.toContain("/blog/beta/");
    expect(output).toContain("/blog/alpha/");
  }
  expect(ogJobs(rendered.kept, rendered).some((job) => job.file === "og/post-beta.png")).toBe(false);
});

it("still rejects authored references to a removed article or its non-emitted twin", () => {
  for (const href of ["/blog/beta/", "/blog/beta.md"]) {
    const site = failingRenderedPost();
    site.posts.find((post) => post.slug === "alpha")!.html += `<p>Read the <a href="${href}">beta source</a>.</p>`;
    const rendered = renderAll(site, extraPaths(site));
    expect(rendered.report.errors).toContainEqual(expect.objectContaining({ code: "SEO-PUBLICATION-DATE-ORDER", path: "/blog/beta/" }));
    expect(rendered.report.errors).toContainEqual(expect.objectContaining({ code: "BROKEN-LINK", path: "/blog/alpha/" }));
    expect(rendered.omitted).toEqual(expect.arrayContaining(["/blog/beta/", "/blog/alpha/"]));
    expect(rendered.pages.has("/blog/")).toBe(true);
    for (const html of rendered.pages.values()) {
      expect(pageLinks(html)).not.toContain("/blog/beta/");
      expect(pageLinks(html)).not.toContain("/blog/alpha/");
    }
  }
});

it("preserves initially failed standalone pages in the omitted/attempted report", () => {
  const site = loadSite(ROOT);
  for (const post of site.posts) post.mtime = post.updated;
  site.pages.find((page) => page.slug === "about")!.words = 0;
  const rendered = renderAll(site, extraPaths(site));
  expect(rendered.omitted).toContain("/blog/about/");
  expect(rendered.report.errors).toContainEqual(expect.objectContaining({ path: "/blog/about/" }));
  expect(rendered.pages.has("/blog/about/")).toBe(false);
  expect(rendered.kept.pages.some((page) => page.slug === "about")).toBe(false);
  for (const html of rendered.pages.values()) expect(pageLinks(html)).not.toContain("/blog/about/");
});
