import { expect, it } from "vitest";
import { llmDiscovery } from "../src/core/llm-discovery.js";
import { loadSite } from "../src/core/site.js";
import { renderAll } from "../src/core/build.js";
import { extraPaths } from "../src/core/emit.js";

const fixture = new URL("./fixtures/site", import.meta.url).pathname;
function setup() {
  const site = loadSite(fixture);
  for (const post of site.posts) post.mtime = post.updated;
  site.config.article = { ...site.config.article!, downloadPdf: false };
  const rendered = renderAll(site, extraPaths(site));
  return { site, rendered };
}

it("uses retained public pages, the mount, and actual canonical URLs", () => {
  const { site, rendered } = setup();
  const alpha = rendered.kept.posts.find(post => post.slug === "alpha")!;
  const beta = rendered.kept.posts.find(post => post.slug === "beta")!;
  alpha.title = "Safe [title]\n- injected";
  const original = rendered.pages.get("/blog/alpha/")!;
  rendered.pages.set("/blog/alpha/", original.replace(/(<link[^>]*rel="canonical"[^>]*href=")[^"]+/, "$1https://publisher.example/original/"));
  const output = llmDiscovery(site, rendered);
  expect(output).toContain("https://fixture.test/blog/");
  expect(output).toContain("https://fixture.test/blog/sitemap.xml");
  expect(output).toContain("https://publisher.example/original/");
  expect(output).not.toContain("https://fixture.test/blog/alpha.md");
  expect(output).toContain(`https://fixture.test/blog/${beta.slug}.md`);
  expect(output).toContain("Safe \\[title\\] - injected");
  expect(output).not.toContain("\n- injected");
});

it("excludes drafts, noindex metadata, omitted pages, and unsafe canonicals", () => {
  const { site, rendered } = setup(), prototype = rendered.kept.posts[0]!;
  for (const [slug, options] of [["draft-secret", { draft: true }], ["noindex-secret", { noindex: true }], ["meta-secret", {}], ["omitted-secret", {}], ["unsafe-secret", {}]] as const) {
    rendered.kept.posts.unshift({ ...prototype, ...options, slug, title: slug });
    const canonical = slug === "unsafe-secret" ? "javascript:alert(1)" : `https://fixture.test/blog/${slug}/`;
    const robots = slug === "meta-secret" ? '<meta name="robots" content="noindex, follow">' : "";
    rendered.pages.set(`/blog/${slug}/`, `<html><head>${robots}<link rel="canonical" href="${canonical}"></head><body>secret full content</body></html>`);
  }
  rendered.omitted.push("/blog/omitted-secret/");
  const output = llmDiscovery(site, rendered);
  for (const slug of ["draft-secret", "noindex-secret", "meta-secret", "omitted-secret", "unsafe-secret"]) expect(output).not.toContain(slug);
  expect(output).not.toContain("secret full content");
});

it.each([true, false])("bounds output for 1000 listings and honors trailingSlash=%s", trailingSlash => {
  const { site, rendered } = setup();
  rendered.kept.config.trailingSlash = trailingSlash;
  const home = trailingSlash ? "/blog/" : "/blog";
  rendered.pages.set(home, `<html><head><link rel="canonical" href="https://fixture.test${home}"></head></html>`);
  const prototype = rendered.kept.rows[0];
  expect(prototype).toBeDefined();
  rendered.kept.rows = Array.from({ length: 1000 }, (_, i) => ({ ...prototype!, path: `tools/listing-${i}`, title: `Listing ${i}` }));
  const post = rendered.kept.posts[0]!;
  rendered.kept.posts = Array.from({ length: 1000 }, (_, i) => ({ ...post, slug: `entry-${i}`, title: `Entry ${i}` }));
  for (let i = 0; i < 1000; i++) {
    const path = `/blog/entry-${i}${trailingSlash ? "/" : ""}`;
    rendered.pages.set(path, `<html><head><link rel="canonical" href="https://fixture.test${path}"></head></html>`);
  }
  const output = llmDiscovery(site, rendered);
  expect(output).toContain(`https://fixture.test${home}`);
  expect(output).toContain(`https://fixture.test/blog/entry-0${trailingSlash ? "/" : ""}`);
  expect(output).toContain("https://fixture.test/blog/entry-0.md");
  expect(output).not.toContain("Listing 999");
  expect(output).not.toContain("Entry 999");
  expect((output.match(/\]\(https?:/g) ?? []).length).toBeLessThanOrEqual(40);
  expect(output.length).toBeLessThan(20000);
});


it("includes retained hub and directory roots, but excludes a noindex root", () => {
  const { site, rendered } = setup();
  rendered.kept.config.directories = [{ family: "comparison", title: "Compare tools", description: "", categories: [], pageSize: 10 }];
  const root = "/blog/comparison/";
  const page = `<html><head><link rel="canonical" href="https://fixture.test${root}"></head></html>`;
  rendered.pages.set(root, page);
  expect(llmDiscovery(site, rendered)).toContain("[Compare tools](https://fixture.test/blog/comparison/)");
  rendered.pages.set(root, page.replace("</head>", '<meta name="robots" content="noindex"></head>'));
  expect(llmDiscovery(site, rendered)).not.toContain("[Compare tools]");
});


it("ignores metadata in inert head elements and treats robots none as noindex", () => {
  const { site, rendered } = setup(), post = rendered.kept.posts[0]!;
  const path = `/blog/${post.slug}/`, canonical = `https://fixture.test${path}`;
  rendered.pages.set(path, `<html><head><template><head><link rel="canonical" href="https://decoy.test/"><meta name="robots" content="noindex"></head></template><noscript><meta name="robots" content="none"><link rel="canonical" href="https://decoy.test/noscript"></noscript><textarea><meta name="robots" content="noindex"></textarea><link rel="canonical" href="${canonical}"></head></html>`);
  let output = llmDiscovery(site, rendered);
  expect(output).toContain(canonical);
  expect(output).not.toContain("https://decoy.test/");
  rendered.pages.set(path, `<html><head><meta name="robots" content="none"><link rel="canonical" href="${canonical}"></head></html>`);
  output = llmDiscovery(site, rendered);
  expect(output).not.toContain(canonical);
});
