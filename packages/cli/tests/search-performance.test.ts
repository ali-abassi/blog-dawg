import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { analyzeSearchPerformance, SEARCH_PERFORMANCE_LIMITS, type SearchPerformanceInput } from "../src/core/search-performance.js";
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function file(body: string): string { const dir = mkdtempSync(join(tmpdir(), "blogdawg-search-")); dirs.push(dir); const path = join(dir, "export.csv"); writeFileSync(path, body); return path; }
function input(body: string, options: Partial<SearchPerformanceInput> = {}): SearchPerformanceInput { return { file: file(body), origin: "https://demo.test", basePath: "/blog", searchType: "web", ...options }; }
const PAGES = "Top pages,Clicks,Impressions,CTR,Position\n";
const JOINT = "Query,Page,Clicks,Impressions,CTR,Position\n";
const DATES = { currentStart: "2026-10-08", currentEnd: "2026-10-14", previousStart: "2026-10-01", previousEnd: "2026-10-07" };
it("supports BOM, quoted commas/newlines/quotes and impression-weighted metrics", () => {
  const body = '\uFEFF' + JOINT + '"what, \"\"really\"\"\nworks",https://demo.test/blog/a,20,100,20%,4\r\nsecond,https://demo.test/blog/b,0,900,0%,14\r\n';
  const result = analyzeSearchPerformance(input(body));
  expect(result.rows[0]?.query).toBe('what, "really"\nworks');
  expect(result.provenance.current.dimensions).toBe("query-page");
  expect(result.provenance.current.sha256).toMatch(/^[a-f0-9]{64}$/);
  expect(result.provenance.current.bytes).toBe(Buffer.byteLength(body));
  expect(result.totals.current).toEqual({ clicks: 20, impressions: 1000, ctr: 0.02, position: 13 });
});
it("compares matched rows only for explicit equivalent periods, leaving absent rows unknown", () => {
  const old = file(PAGES + 'https://demo.test/blog/a,10,100,10%,8\nhttps://demo.test/blog/old,30,300,10%,5\n');
  const result = analyzeSearchPerformance(input(PAGES + 'https://demo.test/blog/a,5,100,5%,9\nhttps://demo.test/blog/new,2,100,2%,12\n', { previousFile: old, ...DATES }));
  expect(result.comparison).toMatchObject({ enabled: true, matchedRows: 1, missingPreviousRows: 1, missingCurrentRows: 1 });
  expect(result.rows[0]?.change).toEqual({ clicks: -5, impressions: 0, ctrPoints: -5, position: 1, clickRatio: -0.5 });
  expect(result.rows[1]?.previous).toBeNull(); expect(result.rows[1]?.change).toBeNull();
  const declines = result.recommendations.filter((item) => item.kind === "click-decline-review");
  expect(declines).toHaveLength(1); expect(declines[0]?.page).toBe("https://demo.test/blog/a");
  expect(declines[0]?.limitations.join(" ")).toContain("not evidence of an algorithm penalty");
});
it("suppresses comparisons for absent dates, unequal duration, overlaps and unknown/mismatched type", () => {
  const old = file(PAGES + 'https://demo.test/blog/a,10,100,10%,8\n');
  for (const options of [{}, { ...DATES, currentEnd: "2026-10-15" }, { ...DATES, previousEnd: "2026-10-09" }, { ...DATES, previousSearchType: "image" as const }, { ...DATES, searchType: undefined }]) {
    const result = analyzeSearchPerformance(input(PAGES + 'https://demo.test/blog/a,5,100,5%,9\n', { previousFile: old, ...options }));
    expect(result.comparison.enabled).toBe(false); expect(result.rows[0]?.change).toBeNull(); expect(result.rows[0]?.previous?.clicks).toBe(10);
    expect(result.recommendations.some((item) => item.kind === "click-decline-review")).toBe(false); expect(result.warnings.length).toBeGreaterThan(0);
  }
});
it("requires real joint rows for multi-URL signals and does not fabricate query/page pairs", () => {
  const queries = analyzeSearchPerformance(input("Top queries,Clicks,Impressions,CTR,Position\nhow to publish,5,100,5%,8\n"));
  expect(queries.scope.pageScopeVerified).toBe(false); expect(queries.rows[0]?.page).toBeNull();
  expect(queries.recommendations.some((item) => item.kind === "query-url-review")).toBe(false);
  const pages = file(PAGES + 'https://demo.test/blog/a,5,100,5%,8\n');
  expect(() => analyzeSearchPerformance(input("Query,Clicks,Impressions,CTR,Position\nquery,5,100,5%,8\n", { previousFile: pages }))).toThrow("same dimensions");
  const joint = analyzeSearchPerformance(input(JOINT + 'publish,https://demo.test/blog/a,5,100,5%,8\npublish,https://demo.test/blog/b,2,100,2%,9\n'));
  const signal = joint.recommendations.find((item) => item.kind === "query-url-review");
  expect(signal?.pages).toEqual(["https://demo.test/blog/a", "https://demo.test/blog/b"]);
  expect(signal?.limitations.join(" ")).toContain("not proof of cannibalization");
});
it("rejects foreign/out-of-blog URLs, duplicates and invalid counts/CTR/positions", () => {
  for (const row of ['https://other.test/blog/a,5,100,5%,8', 'https://demo.test/blog/../blog/a,5,100,5%,8', 'https://demo.test/blog/%2e%2e/blog/a,5,100,5%,8', 'https://demo.test/blog/a,0,0,5%,0', 'https://demo.test/blogging/a,5,100,5%,8', 'https://demo.test/blog/a,101,100,5%,8', 'https://demo.test/blog/a,5.5,100,5%,8', 'https://demo.test/blog/a,5,100,0.05,8', 'https://demo.test/blog/a,5,100,105%,8', 'https://demo.test/blog/a,5,100,5%,0', 'https://demo.test/blog/a,5,100,5%,NaN']) expect(() => analyzeSearchPerformance(input(PAGES + row + '\n'))).toThrow("Search performance");
  expect(() => analyzeSearchPerformance(input(PAGES + 'https://demo.test/blog/a,5,100,5%,8\nhttps://demo.test/blog/a,2,100,2%,9\n'))).toThrow("duplicate dimensional row");
});
it("rejects malformed CSV, invalid dates, oversized files and unrelated dimensions", () => {
  expect(() => analyzeSearchPerformance(input(JOINT + '"unclosed,https://demo.test/blog/a,1,100,1%,8'))).toThrow("unclosed");
  expect(() => analyzeSearchPerformance(input(JOINT + '"query"oops,https://demo.test/blog/a,1,100,1%,8'))).toThrow("closing CSV quote");
  expect(() => analyzeSearchPerformance(input(PAGES + 'https://demo.test/blog/a,1,100,1%,8\n', { currentStart: "2026-02-30", currentEnd: "2026-03-07" }))).toThrow("invalid calendar date");
  expect(() => analyzeSearchPerformance(input("Country,Clicks,Impressions,CTR,Position\nCanada,1,100,1%,8\n"))).toThrow("Unsupported");
  expect(() => analyzeSearchPerformance(input("x".repeat(SEARCH_PERFORMANCE_LIMITS.bytes + 1)))).toThrow("bytes");
});
it("keeps zero-impression uncertainty, computes actual CTR and supports grouped counts", () => {
  const result = analyzeSearchPerformance(input(PAGES + 'https://demo.test/blog/a,0,0,0%,0\nhttps://demo.test/blog/b,1,"1,000",0.10%,5\nhttps://demo.test/blog/c,1,200,1%,6\n'));
  expect(result.rows[0]).toMatchObject({ ctr: null, position: null });
  expect(result.rows[2]?.ctr).toBe(0.005); expect(result.warnings.some((warning) => warning.includes("supplied CTR"))).toBe(true);
});
it("handles explicit Discover Pages without inventing average search position", () => {
  const result = analyzeSearchPerformance(input("Top pages,Clicks,Impressions,CTR\nhttps://demo.test/blog/a,5,100,5%\n", { searchType: "discover" }));
  expect(result.totals.current.position).toBeNull(); expect(result.rows[0]?.position).toBeNull();
  expect(() => analyzeSearchPerformance(input("Top queries,Clicks,Impressions,CTR\nquery,5,100,5%\n", { searchType: "discover" }))).toThrow("Discover supports only");
});

it("enforces the row bound before interpreting or aggregating data", () => {
  const body = PAGES + Array.from({ length: SEARCH_PERFORMANCE_LIMITS.rows + 1 }, (_, index) => `https://demo.test/blog/p${index},0,1,0%,8`).join("\n");
  expect(() => analyzeSearchPerformance(input(body))).toThrow("data rows");
});
