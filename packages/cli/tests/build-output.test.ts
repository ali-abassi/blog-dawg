import { preflightBuildOutput } from "../src/core/build-output.js";
import { createHash } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runBuild } from "../src/commands/build.js";
import { loadSite } from "../src/core/site.js";
import { renderAll } from "../src/core/build.js";
import { buildSitemaps, extraPaths, hubFeed, mainAtom, mainFeed, ogJobs, prepareBuildOutput, writeBuild } from "../src/core/emit.js";
import { renderTag } from "../src/core/pages2.js";
const fixture = new URL("./fixtures/site", import.meta.url).pathname, roots: string[] = [];
function setup(basePath = "/blog") {
  const site = loadSite(fixture); for (const post of site.posts) post.mtime = post.updated;
  site.config.article = { ...site.config.article!, downloadPdf: false }; site.config.basePath = basePath;
  const out = mkdtempSync(join(tmpdir(), "blogdawg-rebuild-")); roots.push(out);
  const emit = async () => { const rendered = renderAll(site, extraPaths(site)); await writeBuild(rendered.kept, rendered, out); return rendered; };
  return { site, out, emit };
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
it("links syndicated articles to their declared canonical in RSS, Atom, and hub feeds", () => {
  const { site } = setup();
  const article = site.posts.find(post => post.slug === "alpha")!;
  article.canonicalUrl = "https://publisher.example.test/original-alpha/";
  const rendered = renderAll(site, extraPaths(site));
  const rss = mainFeed(site, rendered), atom = mainAtom(site, rendered), hub = hubFeed(site, rendered, article.hubs[0]!);
  for (const feed of [rss, hub]) {
    expect(feed).toContain(`<link>${article.canonicalUrl}</link>`);
    expect(feed).toContain('<guid>https://fixture.test/blog/alpha/</guid>');
  }
  expect(atom).toContain(`<link href="${article.canonicalUrl}"/>`);
  expect(atom).toContain('<id>https://fixture.test/blog/alpha/</id>');
});
it("rebuilding a formerly public article as a draft removes its old page and derived artifacts while preserving unrelated host files", async () => {
  const { site, out, emit } = setup(); mkdirSync(join(out, "blog")); writeFileSync(join(out, "index.html"), "Host homepage"); writeFileSync(join(out, "blog/unrelated.html"), "Unrelated hand-written page");
  await emit(); expect(existsSync(join(out, "blog/alpha/index.html"))).toBe(true); expect(existsSync(join(out, "blog/alpha.md"))).toBe(true);
  const alpha = site.posts.find(post => post.slug === "alpha")!; alpha.draft = true; alpha.noindex = true;
  await emit();
  for (const path of ["blog/alpha/index.html", "blog/alpha.md", "blog/og/post-alpha.png", "blog/infographics/alpha-pinterest.png"]) expect(existsSync(join(out, path)), path).toBe(false);
  expect(readFileSync(join(out, "index.html"), "utf8")).toBe("Host homepage"); expect(readFileSync(join(out, "blog/unrelated.html"), "utf8")).toBe("Unrelated hand-written page");
  for (const file of ["feed.xml", "search.json", "sitemap-posts.xml"]) expect(readFileSync(join(out, "blog", file), "utf8")).not.toContain("/alpha/");
}, 20000);
it("fails before writes when cleanup would remove a user-modified former output", async () => {
  const { site, out, emit } = setup(); await emit(); const feed = readFileSync(join(out, "blog/feed.xml"), "utf8");
  writeFileSync(join(out, "blog/alpha/index.html"), "User-owned amended page");
  site.posts.find(post => post.slug === "alpha")!.draft = true;
  await expect(emit()).rejects.toThrow(/modified|changed/i);
  expect(readFileSync(join(out, "blog/alpha/index.html"), "utf8")).toBe("User-owned amended page"); expect(readFileSync(join(out, "blog/feed.xml"), "utf8")).toBe(feed);
}, 20000);
it("refuses legacy output and unknown host-page collisions before writing anything", () => {
  const { site, out } = setup(""); const rendered = renderAll(site, extraPaths(site));
  writeFileSync(join(out, "index.html"), "Existing host homepage");
  expect(() => prepareBuildOutput(site, rendered, out)).toThrow(/unrelated|overwrite/i);
  expect(readFileSync(join(out, "index.html"), "utf8")).toBe("Existing host homepage");
  rmSync(join(out, "index.html")); writeFileSync(join(out, "blog.css"), "Legacy generated CSS"); writeFileSync(join(out, "feed.xml"), "Legacy feed");
  expect(() => prepareBuildOutput(site, rendered, out)).toThrow(/manifest|fresh/i);
  expect(readFileSync(join(out, "feed.xml"), "utf8")).toBe("Legacy feed");
});
it("refuses a mounted ownership manifest that claims unrelated host files", () => {
  const { site, out } = setup(); mkdirSync(join(out, "blog")); const host = join(out, "host-asset.txt"); writeFileSync(host, "Host-owned asset");
  writeFileSync(join(out, "blog/blogdawg-build-manifest.json"), JSON.stringify({ version: 1, basePath: "/blog", files: [{ path: "host-asset.txt", sha256: createHash("sha256").update("Host-owned asset").digest("hex") }] }));
  const rendered = renderAll(site, extraPaths(site));
  expect(() => prepareBuildOutput(site, rendered, out)).toThrow(/mount|manifest/i);
  expect(readFileSync(host, "utf8")).toBe("Host-owned asset");
});
it("keeps intentional syndicated canonicals and ignores duplicate metadata on unpublished drafts", () => {
  const { site } = setup(), original = site.posts.find(post => post.slug === "alpha")!;
  original.canonicalUrl = "https://publisher.example.test/original-alpha/";
  site.posts.unshift({ ...original, slug: "private-revision", draft: true, noindex: true });
  const rendered = renderAll(site, extraPaths(site));
  expect(rendered.pages.has("/blog/alpha/")).toBe(true);
  expect(rendered.report.errors.filter(issue => issue.path === "/blog/alpha/")).toEqual([]);
});
it("lists only retained posts whose preferred URL resolves to their own URL", async () => {
  const { site, out, emit } = setup(), post = site.posts.find(item => item.slug === "alpha")!;
  const local = "https://fixture.test/blog/alpha/";
  for (const [canonical, listed] of [["", true], [local, true], ["https://FIXTURE.test:443/blog/alpha/", true], ["https://publisher.example.test/original/", false], ["https://fixture.test/blog/other/", false]]) {
    post.canonicalUrl = canonical as string;
    const rendered = renderAll(site, extraPaths(site));
    expect(buildSitemaps(rendered.kept, rendered).posts.includes(`<loc>${local}</loc>`), String(canonical)).toBe(listed);
  }
  post.canonicalUrl = "https://publisher.example.test/original/";
  await emit();
  const sitemap = readFileSync(join(out, "blog/sitemap-posts.xml"), "utf8");
  expect(sitemap).not.toContain(local); expect(sitemap).not.toContain(post.canonicalUrl);
  expect(sitemap).toContain("https://fixture.test/blog/beta/");
  post.canonicalUrl = ""; post.noindex = true;
  let rendered = renderAll(site, extraPaths(site));
  expect(buildSitemaps(rendered.kept, rendered).posts).not.toContain(local);
  post.noindex = false; post.draft = true;
  rendered = renderAll(site, extraPaths(site));
  expect(buildSitemaps(rendered.kept, rendered).posts).not.toContain(local);
}, 20000);
it("refuses a build into an external directory that static passthrough also publishes", () => {
  const parent = mkdtempSync(join(tmpdir(), "blogdawg-static-output-")); roots.push(parent);
  const source = join(parent, "source"), publicAssets = join(parent, "public-assets");
  mkdirSync(join(source, "static"), { recursive: true }); mkdirSync(publicAssets);
  writeFileSync(join(publicAssets, "keep.txt"), "Authored static asset"); symlinkSync(publicAssets, join(source, "static/shared"));
  expect(() => preflightBuildOutput(source, publicAssets, "/blog", [])).toThrow(/static|authored|alias/i);
  expect(readFileSync(join(publicAssets, "keep.txt"), "utf8")).toBe("Authored static asset");
});
it.each([true, false])("emits only retained canonical tag pages and their shared social image (trailingSlash=%s)", async trailingSlash => {
  const { site, out } = setup("/journal"); site.config.trailingSlash = trailingSlash;
  const sample = site.posts[0]!;
  site.posts = Array.from({ length: 11 }, (_, index) => ({ ...sample, slug: `tagged-${index}`, tags: ["evidence"], draft: false, noindex: false, updated: "2026-01-02" }));
  const first = renderTag(site, "evidence", site.posts, 1), second = renderTag(site, "evidence", site.posts, 2);
  const pages = new Map([[first.path, first.html], [second.path, second.html]]);
  const rendered = { pages, kept: site, omitted: [], report: { errors: [], warnings: [] }, known: new Set([...pages.keys(), ...extraPaths(site)]), skip: new Set<string>() };
  const maps = buildSitemaps(site, rendered);
  for (const page of [first, second]) {
    expect(page.html).toContain(`rel="canonical" href="${site.config.origin}${page.path}"`);
    expect(page.html).not.toContain("noindex");
    expect(maps.pages).toContain(`<loc>${site.config.origin}${page.path}</loc>`);
  }
  expect(extraPaths(site).has("/journal/og/tag-evidence.png")).toBe(true);
  expect(ogJobs(site, rendered).filter(job => job.file === "og/tag-evidence.png")).toHaveLength(1);
  await writeBuild(site, rendered, out);
  expect(readFileSync(join(out, "journal/og/tag-evidence.png")).subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  pages.set(second.path, second.html.replace("</head>", '<meta name="robots" content="noindex, follow"></head>'));
  expect(buildSitemaps(site, rendered).pages).not.toContain(`<loc>${site.config.origin}${second.path}</loc>`);
  pages.set(second.path, second.html.replace(`rel="canonical" href="${site.config.origin}${second.path}"`, 'rel="canonical" href="https://example.com/elsewhere"'));
  expect(buildSitemaps(site, rendered).pages).not.toContain(`<loc>${site.config.origin}${second.path}</loc>`);
  pages.delete(second.path);
  expect(buildSitemaps(site, rendered).pages).not.toContain(`<loc>${site.config.origin}${second.path}</loc>`);
  pages.delete(first.path);
  expect(ogJobs(site, rendered).some(job => job.file === "og/tag-evidence.png")).toBe(false);
  await writeBuild(site, rendered, out);
  expect(existsSync(join(out, "journal/og/tag-evidence.png"))).toBe(false);
}, 20000);

it("protects an unrelated file at a newly generated tag image path", async () => {
  const { site, out } = setup(); const sample = site.posts[0]!;
  site.posts = Array.from({ length: 3 }, (_, index) => ({ ...sample, slug: `tagged-${index}`, tags: ["evidence"], draft: false, noindex: false }));
  const tag = renderTag(site, "evidence", site.posts, 1), pages = new Map([[tag.path, tag.html]]);
  const rendered = { pages, kept: site, omitted: [], report: { errors: [], warnings: [] }, known: new Set([...pages.keys(), ...extraPaths(site)]), skip: new Set<string>() };
  mkdirSync(join(out, "blog/og"), { recursive: true }); writeFileSync(join(out, "blog/og/tag-evidence.png"), "owned by someone else");
  await expect(writeBuild(site, rendered, out)).rejects.toThrow(/unrelated/i);
  expect(readFileSync(join(out, "blog/og/tag-evidence.png"), "utf8")).toBe("owned by someone else");
});


it.each([["/blog", "blog.html"], ["/a/blog", "a/blog.html"]])("builds and rebuilds a slashless mounted site at %s while preserving host files", async (mount, homepage) => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-slashless-")); roots.push(root);
  cpSync(fixture, root, { recursive: true });
  const configPath = join(root, "blog.config.json"), config = JSON.parse(readFileSync(configPath, "utf8").replaceAll("/blog/", `${mount}/`));
  config.basePath = mount; config.trailingSlash = false; writeFileSync(configPath, JSON.stringify(config));
  for (const name of ["alpha.md", "beta.md"]) utimesSync(join(root, "content/posts", name), new Date("2020-01-01"), new Date("2020-01-01"));
  const out = join(root, "output"); mkdirSync(out); writeFileSync(join(out, "index.html"), "Host homepage");
  const flags = { values: new Map([["root", root], ["out", out]]), bools: new Set<string>() };
  const hostCollision = join(out, homepage); mkdirSync(dirname(hostCollision), { recursive: true }); writeFileSync(hostCollision, "Host-owned page");
  await expect(runBuild([], flags, true)).rejects.toThrow(/unrelated|overwrite/i);
  expect(readFileSync(hostCollision, "utf8")).toBe("Host-owned page"); unlinkSync(hostCollision);
  expect((await runBuild([], flags, true)).ok).toBe(true);
  expect(existsSync(join(out, homepage))).toBe(true);
  expect(existsSync(join(out, mount.slice(1), "alpha.html"))).toBe(true);
  expect((await runBuild([], flags, true)).ok).toBe(true);
  expect(readFileSync(join(out, "index.html"), "utf8")).toBe("Host homepage");
  expect(JSON.parse(readFileSync(join(out, mount.slice(1), "blogdawg-build-manifest.json"), "utf8")).files.some((entry: { path: string }) => entry.path === homepage)).toBe(true);
}, 30000);
