import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { analyzeAiSearchPerformance, type AiPerformanceInput } from "../src/core/ai-search-performance.js";
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture(current: string, previous?: string): AiPerformanceInput {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-ai-performance-")); roots.push(root);
  const file = join(root, "current.csv"); writeFileSync(file, current);
  const input: AiPerformanceInput = { file, origin: "https://example.test", basePath: "/blog", dimension: "page", searchType: "text", currentStart: "2026-10-08", currentEnd: "2026-10-14", previousStart: "2026-10-01", previousEnd: "2026-10-07" };
  if (previous !== undefined) { input.previousFile = join(root, "previous.csv"); writeFileSync(input.previousFile, previous); }
  else { delete input.previousStart; delete input.previousEnd; }
  return input;
}
it("imports quoted BOM CSV, compares only exact rows, and treats zeros and absent rows as unknown", () => {
  const input = fixture("\uFEFFTop pages,Impressions\r\nhttps://example.test/blog/a,\"1,200\"\r\nhttps://example.test/blog/zero,0\r\nhttps://example.test/blog/new,100\r\n", "Pages,Impressions\nhttps://example.test/blog/a,1500\nhttps://example.test/blog/zero,300\nhttps://example.test/blog/old,200\n");
  const result = analyzeAiSearchPerformance(input);
  expect(result.comparison).toMatchObject({ enabled: true, matchedRows: 2, missingPreviousRows: 1, missingCurrentRows: 1 });
  expect(result.rows[0]).toMatchObject({ impressions: 1200, previous: { impressions: 1500 }, change: -300 });
  expect(result.rows[1]).toMatchObject({ exportedImpressions: 0, impressions: null, change: null });
  expect(result.rows[2]).toMatchObject({ previous: null, change: null });
  expect(result.provenance.current).toMatchObject({ report: "Google AI Search performance", dimension: "page", searchType: "text", rows: 3 });
  expect(JSON.stringify(result)).not.toMatch(/"(clicks|ctr|position|query)":/);
  expect(result.limitations.join(" ")).toContain("do not add its impressions");
});
it("does not compare unknown types, unequal periods, or overlapping periods", () => {
  const input = fixture("Page,Impressions\nhttps://example.test/blog/a,10\n", "Page,Impressions\nhttps://example.test/blog/a,20\n");
  delete input.searchType;
  expect(analyzeAiSearchPerformance(input).comparison).toMatchObject({ enabled: false, reason: expect.stringContaining("unknown") });
  input.searchType = "text"; input.previousEnd = "2026-10-06";
  expect(analyzeAiSearchPerformance(input).comparison).toMatchObject({ enabled: false, reason: expect.stringContaining("durations differ") });
  input.previousEnd = "2026-10-08";
  expect(analyzeAiSearchPerformance(input).comparison).toMatchObject({ enabled: false, reason: expect.stringContaining("overlaps") });
});
it("does not claim to compare distinct calendar-date keys across nonoverlapping periods", () => {
  const input = fixture("Date,Impressions\n2026-10-08,10\n2026-10-09,30\n", "Date,Impressions\n2026-10-01,20\n2026-10-02,40\n");
  input.dimension = "date";
  const result = analyzeAiSearchPerformance(input);
  expect(result.comparison).toMatchObject({ enabled: false, matchedRows: 0, reason: expect.stringContaining("calendar-date") });
  expect(result.rows.every(row => row.change === null)).toBe(true);
  expect(result.warnings.some(warning => warning.includes("absent from"))).toBe(false);
});
it("rejects wrong dimensions, duplicates, foreign or traversing URLs, and invalid dates", () => {
  for (const body of ["Queries,Impressions\nfoo,10\n", "Page,Impressions\nhttps://evil.test/blog/a,10\n", "Page,Impressions\nhttps://example.test/blog/%2e%2e/a,10\n", "Page,Impressions\nhttps://example.test/blog/a,1\nhttps://example.test/blog/a,2\n", "Page,Impressions\n\"https://example.test/blog/a,10\n"]) {
    expect(() => analyzeAiSearchPerformance(fixture(body))).toThrow();
  }
  const input = fixture("Date,Impressions\n2026-10-07,10\n"); input.dimension = "date";
  expect(() => analyzeAiSearchPerformance(input)).toThrow("outside its declared period");
});
it("accepts country and device dimensions without claiming page scope", () => {
  for (const [dimension, header, value] of [["country", "Countries", "Canada"], ["device", "Devices", "Mobile"]] as const) {
    const input = fixture(`${header},Impressions\n${value},42\n`); input.dimension = dimension;
    expect(analyzeAiSearchPerformance(input)).toMatchObject({ scope: { pageScopeVerified: false }, rows: [{ value, impressions: 42 }] });
  }
});
