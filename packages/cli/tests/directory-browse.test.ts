import { expect, it } from "vitest";
import { directoryRoutePlan, directoryIndexableBrowsePaths } from "../src/core/directory-routes.js";
import { parseDirectoryIndexing, parseDirectoryCollections } from "../src/core/directory-config.js";
import { directoryAlphabet, directoryBrowseListings, directoryLetter } from "../src/core/directory-browse.js";
import type { DirectoryConfig, GeneratedRow } from "../src/core/types.js";
import { makeConfig } from "./helpers.js";

function directory(): DirectoryConfig {
  return { family: "models", title: "Model library", description: "Models for creative work.", pageSize: 2, categories: [{ slug: "motion", name: "Motion", description: "Models for moving images." }, { slug: "writing", name: "Writing", description: "Models for written work." }, { slug: "empty", name: "Upcoming", description: "Models awaiting testing." }] };
}

function row(title: string, slug: string, category = "writing", overrides: Partial<GeneratedRow> = {}): GeneratedRow {
  return { family: "models", slug, title, description: `${title} fixture description.`, path: `models/${slug}`, html: "<p>Fixture body.</p>", words: 80, faq: [], hubs: [], data: { category }, sources: ["https://example.com/reference"], snapshot: "2026-01-02", draft: false, noindex: false, ...overrides };
}

function rows(): GeneratedRow[] {
  return [row("Elephant", "elephant", "motion"), row("42 Frames", "forty-two-frames"), row("École", "ecole", "motion"), row("中文模型", "chinese-model"), row("Beta", "beta"), row("Árbol", "arbol"), row("🚀 Rocket", "rocket"), row("Éclair", "eclair", "motion"), row("Cancelled", "cancelled", "motion", { draft: true }), row("Deleted", "deleted", "motion", { noindex: true }), row("Foreign", "foreign", "motion", { family: "courses" })];
}

it.each([
  ["  Ángström", "a"], ["Éclair", "e"], ["E\u0301clair", "e"], ["Zürich", "z"],
  ["42 Frames", "0-9"], ["３D Studio", "0-9"], ["٣ Camera", "0-9"],
  ["中文模型", "other"], ["Москва", "other"], ["Ωmega", "other"], ["🚀 Rocket", "other"], ["", "other"],
])("groups %s into the %s bucket", (title, bucket) => {
  expect(directoryLetter(title)).toBe(bucket);
});

it("exposes only nonempty alphabet links and published counts in a stable order", () => {
  expect(directoryAlphabet(makeConfig(), directory(), rows())).toEqual([
    { slug: "a", label: "A", count: 1, path: "/blog/models/letter/a/" },
    { slug: "b", label: "B", count: 1, path: "/blog/models/letter/b/" },
    { slug: "e", label: "E", count: 3, path: "/blog/models/letter/e/" },
    { slug: "0-9", label: "0–9", count: 1, path: "/blog/models/letter/0-9/" },
    { slug: "other", label: "Other", count: 2, path: "/blog/models/letter/other/" },
  ]);
});

it("paginates all, category and letter routes without category-letter combinations", () => {
  const listings = directoryBrowseListings(makeConfig(), directory(), rows()), paths = listings.map(listing => listing.path);
  expect(paths).toContain("/blog/models/page/4/");
  expect(paths).toContain("/blog/models/category/motion/page/2/");
  expect(paths).toContain("/blog/models/letter/e/page/2/");
  expect(paths).toContain("/blog/models/letter/0-9/");
  expect(paths).toContain("/blog/models/letter/other/");
  expect(paths.some(path => path.includes("/empty/") || path.includes("/letter/c/"))).toBe(false);
  expect(paths.some(path => path.includes("/category/") && path.includes("/letter/"))).toBe(false);
  expect(new Set(paths).size).toBe(paths.length);
  const first = listings.find(listing => listing.path === "/blog/models/letter/e/")!, second = listings.find(listing => listing.path === "/blog/models/letter/e/page/2/")!;
  expect(first).toMatchObject({ title: "E — Model library", category: "", letter: "e", page: 1, total: 2, base: "/blog/models/letter/e" });
  expect(first.rows.map(entry => entry.title)).toEqual(["Éclair", "École"]);
  expect(second.rows.map(entry => entry.title)).toEqual(["Elephant"]);
  expect(listings.every(listing => listing.rows.length > 0 && listing.rows.length <= 2)).toBe(true);
});

it("honors slashless root and nested mounts for crawlable letter links", () => {
  for (const basePath of ["", "/learn/library"]) {
    const config = { ...makeConfig(), basePath, trailingSlash: false };
    expect(directoryAlphabet(config, directory(), rows()).find(bucket => bucket.slug === "e")?.path).toBe(`${basePath}/models/letter/e`);
    expect(directoryBrowseListings(config, directory(), rows()).some(listing => listing.path === `${basePath}/models/letter/e/page/2`)).toBe(true);
  }
});

it("can disable alphabetical pages while retaining category and all-listing pages", () => {
  const config = makeConfig(), settings = { ...directory(), alphabetical: false };
  expect(directoryAlphabet(config, settings, rows())).toEqual([]);
  const listings = directoryBrowseListings(config, settings, rows());
  expect(listings.some(listing => listing.path === "/blog/models/")).toBe(true);
  expect(listings.some(listing => listing.path === "/blog/models/category/motion/")).toBe(true);
  expect(listings.some(listing => listing.letter !== "" || listing.path.includes("/letter/"))).toBe(false);
  expect(directoryBrowseListings(config, directory(), [])).toEqual([]);
});

it("keeps sorting deterministic without mutating the source inventory", () => {
  const config = makeConfig(), inventory = rows(), original = inventory.map(entry => entry.slug);
  const forward = directoryBrowseListings(config, directory(), inventory), backward = directoryBrowseListings(config, directory(), [...inventory].reverse());
  expect(forward).toEqual(backward);
  expect(inventory.map(entry => entry.slug)).toEqual(original);
  const ties = [row("Same title", "zulu"), row("Same title", "alpha")];
  expect(directoryBrowseListings(config, directory(), ties)[0]!.rows.map(entry => entry.slug)).toEqual(["alpha", "zulu"]);
});


it("plans configured routes and flags identical sets without automatically noindexing single listings", () => {
  const settings: DirectoryConfig = { ...directory(), pageSize: 1, indexing: { category: false, letter: true, collection: false }, collections: [
    { slug: "motion-picks", title: "Motion picks", description: "Selected motion models.", intro: "Motion selections.", filters: { category: "motion" }, index: true },
    { slug: "writing-picks", title: "Writing picks", description: "Selected writing models.", intro: "Writing selections.", filters: { category: "writing" } },
  ] };
  const config = makeConfig(), plan = directoryRoutePlan(config, settings, rows());
  const motion = plan.find(route => route.path === "/blog/models/category/motion/")!;
  const picks = plan.find(route => route.path === "/blog/models/collection/motion-picks/page/2/")!;
  expect(motion).toMatchObject({ type: "category", count: 3, index: false, reason: "Configured category policy" });
  expect(motion.findings).toContainEqual(expect.objectContaining({ code: "IDENTICAL_LISTING_SET", relatedPath: "/blog/models/collection/motion-picks/" }));
  expect(picks).toMatchObject({ type: "collection", count: 3, page: 2, pages: 3, index: true, reason: "Collection override" });
  expect(plan.find(route => route.path === "/blog/models/collection/writing-picks/")?.index).toBe(false);
  expect(plan.find(route => route.path === "/blog/models/letter/a/")).toMatchObject({ index: true, count: 1, findings: expect.arrayContaining([expect.objectContaining({ code: "SINGLE_LISTING" })]) });
  const eligible = directoryIndexableBrowsePaths(config, settings, rows());
  expect(eligible.has("/blog/models/category/motion/")).toBe(false);
  expect(eligible.has("/blog/models/collection/motion-picks/page/2/")).toBe(true);
  const defaults = directoryRoutePlan(config, directory(), rows());
  expect(defaults.find(route => route.type === "letter")?.index).toBe(false);
  expect(defaults.find(route => route.type === "root")?.index).toBe(true);
});

it("validates indexing policy and collection overrides", () => {
  expect(parseDirectoryIndexing({ root: true, letter: false }, "indexing")).toEqual({ root: true, letter: false });
  for (const bad of [{ letter: "false" }, { typo: false }, [], null]) expect(() => parseDirectoryIndexing(bad, "indexing")).toThrow();
  const value = [{ slug: "motion", title: "Motion", description: "Motion models.", intro: "Model picks.", filters: { category: "motion" }, index: false }];
  expect(parseDirectoryCollections(value, [], directory().categories, "collections")[0]?.index).toBe(false);
  expect(() => parseDirectoryCollections([{ ...value[0], index: "false" }], [], directory().categories, "collections")).toThrow();
});
