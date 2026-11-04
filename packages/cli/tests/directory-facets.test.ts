import { afterEach, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/core/config.js";
import { parseDirectoryJson, validateDirectoryRows } from "../src/core/directory-data.js";
import { directoryCollectionMatcher, directoryCollectionSlugs, directoryFacetValues, matchesDirectoryFilters } from "../src/core/directory-facets.js";
import { pageMarkdownFiles } from "../src/core/page-markdown.js";
import { directorySeoChecks } from "../src/core/directory-seo.js";
import { directoryIndex } from "../src/core/directory.js";
import { directoryBrowseListings } from "../src/core/directory-browse.js";
import { renderAll } from "../src/core/build.js";
import { buildSitemaps, extraPaths } from "../src/core/emit.js";
import { loadSite } from "../src/core/site.js";
import { seoClass, seoElements, seoHtml } from "../src/core/seo-html.js";
import type { DirectoryCollection, DirectoryConfig, DirectoryFacet, DataRecord } from "../src/core/types.js";
import { runConfig } from "../src/commands/config.js";
import { runDirectory } from "../src/commands/directory.js";
import { parseArgs } from "../src/commands/shared.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true }); });
const dentists: DirectoryFacet[] = [
  { key: "language", label: "Languages", type: "multi", values: [{ slug: "english", label: "English" }, { slug: "french", label: "French" }, { slug: "punjabi", label: "Punjabi" }] },
  { key: "service", label: "Services", type: "multi", values: [{ slug: "cleaning", label: "Dental cleaning" }, { slug: "implants", label: "Dental implants" }] },
  { key: "insurance", label: "Insurance", type: "enum", values: [{ slug: "public", label: "Public coverage" }, { slug: "private", label: "Private coverage" }] },
];
const models: DirectoryFacet[] = [
  { key: "task", label: "Tasks", type: "multi", values: [{ slug: "text-video", label: "Text to video" }, { slug: "image-video", label: "Image to video" }] },
  { key: "delivery", label: "Delivery", type: "enum", values: [{ slug: "api", label: "API" }, { slug: "app", label: "App" }] },
];
const collection = (slug: string, filters: DirectoryCollection["filters"]): DirectoryCollection => ({ slug, title: `Explore ${slug.replaceAll("-", " ")}`, description: `A curated selection for ${slug.replaceAll("-", " ")} with checked details.`, intro: "Read the documented services and confirm current availability with each provider before booking.", filters });
const collections = [
  collection("vancouver-french", { facets: { language: ["french"] }, location: { country: "CA", region: "BC", city: "Vancouver" } }),
  collection("cleaning", { facets: { service: ["cleaning"] } }),
  collection("empty-city", { location: { country: "CA", region: "BC", city: "Victoria" } }),
];

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-facets-")); roots.push(root); mkdirSync(join(root, "content", "data"), { recursive: true });
  const config = { siteName: "Local Field Guide", origin: "https://field.example", basePath: "/guide", description: "Documented local services and creative tools.", article: { downloadPdf: false, listen: false, aiLinks: false },
    families: ["dentists", "models"].map(name => ({ name, urlPattern: `${name}/{slug}`, template: "family-directory.html", titleCompose: "{title}", descriptionCompose: "{description}", minimums: { minWords: 80, minExamples: 0, uniqueDataRatio: 0 } })),
    directories: [
      { family: "dentists", title: "Local dental practices", description: "Find documented services, languages and clinic locations.", pageSize: 1, categories: [{ slug: "care", name: "Dental care", description: "Routine and specialist dental services." }], facets: dentists, collections },
      { family: "models", title: "AI video tools", description: "Compare documented input tasks and delivery options.", pageSize: 2, categories: [], facets: models, collections: [collection("video-apis", { facets: { task: ["text-video"], delivery: ["api"] } })] },
    ] };
  const topics = ["tooth enamel floss hygiene plaque cleaning brush gum cavity dentist care prevention restoration appointment oral mouth", "surgery implant recovery bone graft procedure surgical assessment specialist referral sedation operation care plan treatment followup", "child family pediatric growth routine comfort checkup parent anxiety prevention brushing education visit examination patient nursery", "camera cinema frame motion render visual pixel lens footage shot angle scene focus resolution animation creative", "audio speech voice narrator rhythm accent pacing clarity microphone dialogue tone sound volume spoken recording cadence", "cloud endpoint latency token batch throughput request server queue inference connection API response timeout protocol retry"];
  const titles = ["Harbor Dental Collective", "Cedar Surgical Practice", "Park Family Dentistry", "Framecraft Video Studio", "Motion Canvas Workbench", "Hidden Research Preview"];
  const entries = titles.map((title, index) => ({ slug: title.toLowerCase().replaceAll(" ", "-"), title, description: `${title} supports ${topics[index]!.split(" ").slice(0, 7).join(", ")}.`, body: `## Details\n\n${`${topics[index]}. `.repeat(7)}`, snapshot: "2026-01-02", sources: [`https://source.example/${index}`], draft: index === 5, noindex: false,
    ...(index < 3 ? { kind: "business", category: "care", facets: { language: index === 1 ? ["english"] : ["english", "french"], service: index === 1 ? ["implants"] : ["cleaning"], insurance: [index === 2 ? "public" : "private"] }, locations: [{ country: "CA", region: "BC", locality: index === 1 ? "Richmond" : " Vancouver " }, ...(index === 0 ? [{ country: "CA", region: "BC", locality: "Vancouver" }] : [])] } : { kind: "resource", facets: { task: index === 4 ? ["image-video"] : ["text-video", "image-video"], delivery: [index === 4 ? "app" : "api"] } }) }));
  writeFileSync(join(root, "blog.config.json"), JSON.stringify(config));
  writeFileSync(join(root, "content/data/dentists.json"), JSON.stringify(entries.slice(0, 3)));
  writeFileSync(join(root, "content/data/models.json"), JSON.stringify(entries.slice(3)));
  return { root, config, entries };
}

it("round-trips enum and multi facets as objects without changing general dataset normalization", () => {
  const { root, entries } = fixture(), config = loadConfig(root);
  const parsed = parseDirectoryJson(JSON.stringify(entries[0]), "fixture");
  const rows = validateDirectoryRows(config, "dentists", parsed);
  expect(rows[0]!.facets).toEqual(entries[0]!.facets);
  expect(Array.isArray(rows[0]!.facets)).toBe(false);
  expect(directoryFacetValues(loadSite(root).rows[0]!.data)).toEqual(entries[0]!.facets);
  expect(JSON.parse(JSON.stringify(rows))[0].facets.language).toEqual(["english", "french"]);
});

it("edits collections and listing facets through the CLI and preserves data after invalid updates", () => {
  const { root, entries } = fixture();
  const command = (argv: string[], config = false) => { const args = parseArgs([...argv, "--root", root]); return (config ? runConfig : runDirectory)(args.positional, args.flags, true); };
  command(["set", "site", "directories.0.collections.0.title", '"French-speaking Vancouver dentists"'], true);
  expect(command(["get", "site", "directories.0.collections.0.title"], true).data.value).toBe("French-speaking Vancouver dentists");
  const input = join(root, "update.json"), target = join(root, "content/data/dentists.json"), entry = { ...entries[0], facets: { language: ["french"], service: ["cleaning"], insurance: ["private"] } };
  writeFileSync(input, JSON.stringify(entry)); command(["put", "dentists", "--from", input, "--replace"]);
  expect(command(["get", "dentists", entries[0]!.slug]).data.entry).toMatchObject({ facets: entry.facets });
  const before = readFileSync(target, "utf8"); writeFileSync(input, JSON.stringify({ ...entry, facets: { language: ["unknown"] } }));
  expect(() => command(["put", "dentists", "--from", input, "--replace"])).toThrow("unknown");
  expect(readFileSync(target, "utf8")).toBe(before);
});

it.each([
  { unknown: ["english"] }, { language: ["german"] }, { language: ["french", "french"] },
  { insurance: ["public", "private"] }, { language: [] }, { language: "french" }, [], null,
])("rejects invalid listing facets %j", facets => {
  const { root, entries } = fixture();
  expect(() => validateDirectoryRows(loadConfig(root), "dentists", parseDirectoryJson(JSON.stringify({ ...entries[0], facets }), "fixture"))).toThrow(/facet|value|insurance|language/);
});

it.each(["unknown-facet", "unknown-value", "empty-filter", "bad-location", "duplicate-facet", "duplicate-option", "duplicate-collection", "bad-provider", "prototype"])("rejects invalid config: %s", scenario => {
  const { root, config } = fixture(), directory = config.directories[0]! as DirectoryConfig;
  if (scenario === "unknown-facet") directory.collections = [collection("test", { facets: { other: ["english"] } })];
  if (scenario === "unknown-value") directory.collections = [collection("test", { facets: { language: ["german"] } })];
  if (scenario === "empty-filter") directory.collections = [collection("test", {})];
  if (scenario === "bad-location") directory.collections = [collection("test", { location: { city: "Vancouver" } as { country: string } })];
  if (scenario === "duplicate-facet") directory.facets = [dentists[0]!, dentists[0]!];
  if (scenario === "duplicate-option") directory.facets = [{ ...dentists[0]!, values: [dentists[0]!.values[0]!, dentists[0]!.values[0]!] }];
  if (scenario === "duplicate-collection") directory.collections = [collections[0]!, collections[0]!];
  if (scenario === "bad-provider") directory.searchProvider = "remote" as "json";
  if (scenario === "prototype") directory.facets = [{ ...dentists[0]!, key: "constructor" }];
  writeFileSync(join(root, "blog.config.json"), JSON.stringify(config));
  expect(() => loadConfig(root)).toThrow();
});

it("matches country, region and city on the same office and treats facet values as OR within AND groups", () => {
  const row: DataRecord = { locations: [{ country: "CA", region: "BC", locality: "Richmond" }, { country: "US", region: "WA", locality: "Vancouver" }], facets: { language: ["french"], service: ["cleaning"] } };
  expect(matchesDirectoryFilters(row, { location: { country: "CA", region: "BC", city: "Vancouver" } })).toBe(false);
  expect(matchesDirectoryFilters(row, { location: { country: " ca ", region: "bc", city: "RICHMOND" } })).toBe(true);
  expect(matchesDirectoryFilters(row, { facets: { language: ["english", "french"], service: ["cleaning"] } })).toBe(true);
  expect(matchesDirectoryFilters(row, { facets: { language: ["french"], service: ["implants"] } })).toBe(false);
});

it("reads each listing's offices once across many collections and refreshes them on the next scan", () => {
  const locations = [{ country: "CA", region: "BC", locality: "City 5" }];
  let reads = 0;
  const row: DataRecord = { get locations() { reads++; return locations; } };
  const settings: DirectoryConfig = { family: "dentists", title: "Dental practices", description: "Local practices.", pageSize: 12, categories: [], collections: Array.from({ length: 60 }, (_, index) => collection(`city-${index}`, { location: { country: "CA", region: "BC", city: `City ${index}` } })) };
  const match = directoryCollectionMatcher(settings);
  expect(match(row)).toEqual(["city-5"]);
  expect(reads).toBe(1);
  locations[0]!.locality = "City 25";
  expect(match(row)).toEqual(["city-25"]);
  expect(reads).toBe(2);
  expect(match({ category: "care" })).toEqual([]);
});

it("renders only configured populated collections with pagination, visible criteria and aligned schema/sitemaps", () => {
  const { root } = fixture(), site = loadSite(root), rendered = renderAll(site, extraPaths(site));
  expect(rendered.report.errors).toEqual([]);
  const paths = [...rendered.pages.keys()].filter(path => path.includes("/collection/"));
  expect(paths).toEqual([
    "/guide/dentists/collection/vancouver-french/", "/guide/dentists/collection/vancouver-french/page/2/",
    "/guide/dentists/collection/cleaning/", "/guide/dentists/collection/cleaning/page/2/", "/guide/models/collection/video-apis/",
  ]);
  const path = paths[1]!, output = rendered.pages.get(path)!, nodes = seoElements(seoHtml(output));
  expect(output).toContain("Read the documented services");
  expect(output).toContain('data-collection="vancouver-french"');
  expect(output).toContain('href="/guide/dentists/collection/vancouver-french/" rel="prev"');
  expect(output).toContain('aria-label="Curated collections"');
  expect(nodes.filter(node => seoClass(node, "bk-directory-item"))).toHaveLength(1);
  expect(nodes.some(node => node.tag === "link" && node.attributes.get("rel") === "canonical" && node.attributes.get("href") === `https://field.example${path}`)).toBe(true);
  const schemas = nodes.filter(node => node.tag === "script" && node.attributes.get("type") === "application/ld+json").map(node => JSON.parse(node.children.filter(child => typeof child === "string").join("")));
  expect(schemas.find(value => value["@type"] === "CollectionPage")).toMatchObject({ url: `https://field.example${path}`, mainEntity: { itemListElement: [{ url: "https://field.example/guide/dentists/park-family-dentistry/" }] } });
  const maps = buildSitemaps(rendered.kept, rendered);
  for (const path of paths) expect(maps.pages).toContain(`https://field.example${path}`);
  expect(maps.pages).not.toContain("empty-city");
  const index = JSON.parse(directoryIndex(rendered.kept, site.config.directories![0]!));
  expect(index[1].facets.language).toEqual(["english", "french"]);
  expect(index[1].collections).toContain("vancouver-french");
  expect(index[1].localities[0]).toEqual({ country: "ca", region: "bc", city: "vancouver" });
  expect(directoryCollectionSlugs(site.rows[0]!.data, site.config.directories![0]!)).toEqual(["vancouver-french", "cleaning"]);
  expect(rendered.pages.get("/guide/dentists/harbor-dental-collective/")).toContain("English, French");
  expect(JSON.parse(directoryIndex(rendered.kept, site.config.directories![1]!))).toHaveLength(2);
});

it("retains curated HTML in off mode and keeps Pagefind attributes separate from bulk JSON URLs", () => {
  const { root } = fixture(), site = loadSite(root), directory = site.config.directories![0]!;
  directory.search = "off"; directory.searchProvider = "pagefind";
  const rendered = renderAll(site, extraPaths(site)), output = rendered.pages.get("/guide/dentists/collection/vancouver-french/")!;
  expect(rendered.report.errors).toEqual([]);
  expect(output).not.toContain("data-directory-index"); expect(output).not.toContain("data-search-provider"); expect(output).not.toContain("data-facet=");
  expect(output).toContain("Harbor Dental Collective"); expect(output).toContain("Explore collections");
  directory.search = "client";
  const client = renderAll(site, extraPaths(site)).pages.get("/guide/dentists/")!;
  expect(client).toContain('data-search-provider="pagefind"'); expect(client).toContain('data-pagefind-path="/guide/pagefind/"');
  expect(client).toContain('data-directory-index=""'); expect(client).toContain('data-facet="language"');
});

it("handles slashless collection routes without multiplying categories or letters", () => {
  const { root } = fixture(), site = loadSite(root); site.config.trailingSlash = false; site.config.basePath = "";
  const listings = directoryBrowseListings(site.config, site.config.directories![0]!, site.rows);
  expect(listings.some(listing => listing.path === "/dentists/collection/vancouver-french/page/2")).toBe(true);
  expect(listings.some(listing => /collection.+(?:category|letter)/.test(listing.path))).toBe(false);
  expect(listings.filter(listing => listing.collection === "vancouver-french").map(listing => listing.count)).toEqual([2, 2]);
});

it("exposes one noindex global search page for Pagefind and omits it from sitemaps", () => {
  const { root } = fixture(), site = loadSite(root);
  expect(renderAll(site, extraPaths(site)).pages.has("/guide/search/")).toBe(false);
  site.config.directories![0]!.searchProvider = "pagefind";
  const rendered = renderAll(site, extraPaths(site)), output = rendered.pages.get("/guide/search/")!;
  expect(rendered.report.errors).toEqual([]);
  expect(output).toContain("<h1>Search</h1>");
  expect(output).toContain('name="robots" content="noindex, nofollow"');
  expect(output).toContain('data-family=""');
  expect(output).toContain('data-pagefind-path="/guide/pagefind/"');
  expect(output).not.toContain("bk-directory-item");
  expect(rendered.pages.get("/guide/dentists/")).toContain('href="/guide/search/">Search</a>');
  expect(Object.values(buildSitemaps(rendered.kept, rendered)).join("")).not.toContain("https://field.example/guide/search/");
  site.config.directories![0]!.search = "off";
  expect(renderAll(site, extraPaths(site)).pages.has("/guide/search/")).toBe(false);
});


it("serves noindex-follow browse pages with self canonicals while preserving listing checks", () => {
  const { root } = fixture(), site = loadSite(root), directory = site.config.directories![0]!;
  directory.indexing = { category: false };
  directory.collections![0]!.index = false;
  const rendered = renderAll(site, extraPaths(site));
  expect(rendered.report.errors).toEqual([]);
  for (const path of ["/guide/dentists/letter/h/", "/guide/dentists/category/care/page/2/", "/guide/dentists/collection/vancouver-french/page/2/"]) {
    const output = rendered.pages.get(path)!;
    expect(output).toContain('name="robots" content="noindex, follow"');
    expect(output).toContain(`rel="canonical" href="https://field.example${path}"`);
    expect(directorySeoChecks(site, rendered.pages).find(check => check.path === path && check.check === "Directory indexing")?.status).toBe("green");
  }
  const letterPath = "/guide/dentists/letter/h/";
  const markdown = pageMarkdownFiles(site, rendered.pages).find(file => file.pagePath === letterPath)!;
  expect(markdown.markdown).toContain("noindex: true");
  expect(markdown.markdown).toContain(`url: "https://field.example${letterPath}"`);
  const maps = buildSitemaps(rendered.kept, rendered);
  expect(maps.pages).not.toContain(`https://field.example${letterPath}`);
  expect(maps.pages).not.toContain("https://field.example/guide/dentists/category/care/page/2/");
  expect(maps.pages).toContain("https://field.example/guide/dentists/");
  const detailPath = "/guide/dentists/harbor-dental-collective/", detail = rendered.pages.get(detailPath)!;
  expect(detail).toContain('name="robots" content="index, follow');
  const altered = new Map(rendered.pages); altered.set(detailPath, detail.replace('content="index, follow', 'content="noindex, follow'));
  expect(directorySeoChecks(site, altered).find(check => check.path === detailPath && check.check === "Directory indexing")?.status).toBe("red");
  altered.set(letterPath, rendered.pages.get(letterPath)!.replace("noindex, follow", "noindex, nofollow"));
  expect(directorySeoChecks(site, altered).find(check => check.path === letterPath && check.check === "Directory indexing")?.status).toBe("red");
});


it("loads and validates directory indexing configuration", () => {
  const { root, config } = fixture(), directory = config.directories[0]! as DirectoryConfig;
  directory.indexing = { root: false, letter: true, collection: false };
  directory.collections![0]!.index = true;
  writeFileSync(join(root, "blog.config.json"), JSON.stringify(config));
  const loaded = loadConfig(root).directories![0]!;
  expect(loaded.indexing).toEqual(directory.indexing);
  expect(loaded.collections![0]!.index).toBe(true);
  directory.indexing = { letter: "no" } as unknown as DirectoryConfig["indexing"];
  writeFileSync(join(root, "blog.config.json"), JSON.stringify(config));
  expect(() => loadConfig(root)).toThrow(/boolean/);
});
