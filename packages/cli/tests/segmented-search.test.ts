import { afterEach, expect, it } from "vitest";
import { cpSync, utimesSync, readdirSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { loadSite } from "../src/core/site.js";
import { renderAll } from "../src/core/build.js";
import { extraPaths, writeBuild } from "../src/core/emit.js";
import { searchRecords, segmentedSearchFiles } from "../src/core/search.js";
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
function fixture(lang = "en") {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-segmented-")); roots.push(root);
  cpSync(resolve("../../examples/showcase-blog"), root, { recursive: true, preserveTimestamps: true, filter: path => !/\/(?:dist|dist-preview|node_modules)(?:\/|$)/.test(path) });
  for (const name of readdirSync(join(root, "content/posts"))) utimesSync(join(root, "content/posts", name), new Date("2026-10-21"), new Date("2026-10-21"));
  const config = JSON.parse(readFileSync(join(root, "blog.config.json"), "utf8"));
  config.article = { downloadPdf: false, listen: false, aiLinks: false };
  config.lang = lang;
  config.directories[0].searchProvider = "pagefind";
  writeFileSync(join(root, "blog.config.json"), JSON.stringify(config));
  const site = loadSite(root), rendered = renderAll(site, extraPaths(site));
  return { root, site, rendered };
}
it("emits one canonical and noindex on the global search page", () => {
  const { rendered } = fixture();
  const html = rendered.pages.get("/blog/search/")!;
  expect((html.match(/<link\s+rel="canonical"/g) ?? [])).toHaveLength(1);
  expect(html).toContain('name="robots" content="noindex');
});
it("indexes retained full text but excludes search-off and omitted entries", () => {
  const { site, rendered } = fixture(), records = searchRecords(rendered.kept, rendered);
  expect(records.some(record => record.filters?.kind?.includes("article"))).toBe(true);
  expect(records.some(record => record.filters?.family?.includes("resources"))).toBe(true);
  expect(records.some(record => record.url?.includes("practices"))).toBe(false);
  const listing = records.find(record => record.url?.includes("claim-evidence-ledger"))!;
  expect(listing.content.length).toBeGreaterThan(300);
  expect(listing.filters?.["facet.stage"]).toEqual(["refining"]);
  rendered.pages.delete(listing.url!);
  expect(searchRecords(site, rendered).some(record => record.url === listing.url)).toBe(false);
});
it.each([["fr-CA", "fr"], ["ar", "ar"]])("indexes articles and listings in the %s site language", async (tag, language) => {
  const { root, site, rendered } = fixture(tag);
  const initial = searchRecords(site, rendered);
  for (const kind of ["article", "listing"]) {
    const url = initial.find(record => record.filters?.kind?.includes(kind))!.url!;
    rendered.pages.set(url, rendered.pages.get(url)!.replace(/<main\b[^>]*>/, "$&<p>مرحبا بالعالم</p>"));
  }
  const records = searchRecords(site, rendered);
  expect(records.filter(record => record.content.includes("مرحبا بالعالم"))).toHaveLength(2);
  expect(records.some(record => record.filters?.kind?.includes("article"))).toBe(true);
  expect(records.some(record => record.filters?.kind?.includes("listing"))).toBe(true);
  expect(records.every(record => record.language === language)).toBe(true);
  const files = await segmentedSearchFiles(site, rendered, join(root, "output"));
  const entry = files.find(file => file.path.endsWith("pagefind-entry.json"))!;
  const index = JSON.parse(entry.bytes.toString());
  expect(Object.keys(index.languages)).toEqual([language]);
  expect(index.languages[language].page_count).toBe(records.length);
}, 30000);
it("rejects an invalid site language instead of indexing in the wrong language", () => {
  const { site, rendered } = fixture();
  site.config.lang = "not a language";
  expect(() => searchRecords(site, rendered)).toThrow("invalid site language");
});
it("generates mounted static segments and protects unrelated outputs", async () => {
  const { root, rendered } = fixture(), out = join(root, "output"), files = await segmentedSearchFiles(rendered.kept, rendered, out);
  expect(files.some(file => file.path.endsWith("/blog/pagefind/pagefind.js"))).toBe(true);
  expect(files.some(file => file.path.endsWith("LICENSE.txt"))).toBe(true);
  expect(files.some(file => file.path.includes("/fragment/"))).toBe(true);
  expect(files.some(file => /pagefind-(?:ui|modular-ui|component-ui)\./.test(file.path))).toBe(false);
  const target = files.find(file => file.path.endsWith("pagefind.js"))!;
  mkdirSync(dirname(target.path), { recursive: true }); writeFileSync(target.path, "host-owned");
  await expect(writeBuild(rendered.kept, rendered, out)).rejects.toThrow();
  expect(readFileSync(target.path, "utf8")).toBe("host-owned");
  expect(existsSync(join(out, "blog/index.html"))).toBe(false);
}, 30000);
it("removes managed search fragments when the provider is disabled", async () => {
  const { root, rendered } = fixture(), out = join(root, "output");
  await writeBuild(rendered.kept, rendered, out);
  expect(existsSync(join(out, "blog/pagefind/pagefind.js"))).toBe(true);
  expect(existsSync(join(out, "blog/directory-index/resources.json"))).toBe(false);
  const configPath = join(root, "blog.config.json"), config = JSON.parse(readFileSync(configPath, "utf8"));
  config.directories[0].search = "off";
  writeFileSync(configPath, JSON.stringify(config));
  const site = loadSite(root), disabled = renderAll(site, extraPaths(site));
  expect(disabled.report.errors).toEqual([]);
  await writeBuild(disabled.kept, disabled, out);
  expect(existsSync(join(out, "blog/pagefind/pagefind.js"))).toBe(false);
  expect(existsSync(join(out, "blog/search/index.html"))).toBe(false);
  expect(existsSync(join(out, "blog/directory-index/resources.json"))).toBe(false);
}, 30000);
