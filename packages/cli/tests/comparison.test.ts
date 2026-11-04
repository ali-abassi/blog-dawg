import { expect, it } from "vitest";
import { createComparison, validateComparisonReview } from "../src/core/comparison.js";
import type { Site } from "../src/core/site.js";
import type { RenderedSite } from "../src/core/build.js";
import type { GeneratedRow } from "../src/core/types.js";

function fixture() {
  const rows = ["alpha", "beta"].map((slug, index) => ({ family: "tools", slug, title: slug, description: `Description of ${slug}`, path: `tools/${slug}`, html: "", words: 0, faq: [], hubs: [], data: { bestFor: index ? "Teams" : "Individuals", pricing: index ? "" : "$10", facts: [{ label: "Seats", value: index ? "Five" : "One" }] }, sources: [`https://${slug}.example/source`], snapshot: "2026-01-01", draft: false, noindex: false } as GeneratedRow));
  const site = { config: { origin: "https://publisher.example", basePath: "/blog", trailingSlash: true, directories: [{ family: "tools" }] }, rows } as Site;
  const rendered = { kept: { ...site, rows: [...rows] }, pages: new Map(), omitted: [], report: { errors: [], warnings: [] }, known: new Set(), skip: new Set() } as RenderedSite;
  return { site, rendered, rows };
}
const review = { version: 1, methodology: "Compared published terms", verdict: "Each fits a different audience", limitations: ["No hands-on testing"], items: ["alpha", "beta"].map(slug => ({ slug, evidence: [{ claim: "Plan details", url: `https://${slug}.example/pricing`, date: "2026-01-02", reviewer: "Maya" }] })) };
it("creates an explicit working draft with recorded facts, unknowns, provenance and review evidence", () => {
  const { site, rendered } = fixture(); const result = createComparison(site, rendered, "tools", ["alpha", "beta"], review);
  expect(result.markdown).toContain("Working draft"); expect(result.markdown).toContain("| alpha | Individuals | $10 | 2026-01-01 |");
  expect(result.markdown).toContain("| beta | Teams | Unknown | 2026-01-01 |"); expect(result.markdown).toContain("| Seats | One | Five |");
  expect(result.markdown).toContain("https://alpha.example/source"); expect(result.markdown).toContain("https://beta.example/pricing"); expect(result.markdown).toContain("No hands-on testing");
  expect(result.items[0]?.evidence[0]?.reviewer).toBe("Maya");
  expect(result.markdown).toContain("Profile: [alpha](https://publisher.example/blog/tools/alpha/)");
  expect(result.markdown).not.toMatch(/^# /m);
});
it("rejects unselected, duplicate, nonpublic, omitted and excessive items", () => {
  const { site, rendered, rows } = fixture();
  for (const slugs of [["alpha"], ["alpha", "alpha"], ["alpha", "missing"], Array(9).fill("alpha")]) expect(() => createComparison(site, rendered, "tools", slugs)).toThrow();
  rows[1]!.draft = true; expect(() => createComparison(site, rendered, "tools", ["alpha", "beta"])).toThrow(/draft/);
  rows[1]!.draft = false; rows[1]!.noindex = true; expect(() => createComparison(site, rendered, "tools", ["alpha", "beta"])).toThrow(/noindex/);
  rows[1]!.noindex = false; rendered.kept.rows = [rows[0]!]; expect(() => createComparison(site, rendered, "tools", ["alpha", "beta"])).toThrow(/omitted/);
});
it("validates reviews without asserting their factual accuracy", () => {
  expect(validateComparisonReview(review, ["alpha", "beta"]).methodology).toContain("published terms");
  for (const change of [
    { version: 2 }, { limitations: [] }, { items: review.items.slice(0, 1) },
    { items: [{ ...review.items[0], evidence: [{ ...review.items[0]!.evidence[0], url: "http://bad.example" }] }, review.items[1]] },
    { items: [{ ...review.items[0], evidence: [{ ...review.items[0]!.evidence[0], date: "2026-02-30" }] }, review.items[1]] },
    { surprise: true },
  ]) expect(() => validateComparisonReview({ ...review, ...change }, ["alpha", "beta"])).toThrow();
  const { site, rendered } = fixture(); expect(createComparison(site, rendered, "tools", ["alpha", "beta"]).markdown).toContain("have not yet been supplied");
});
