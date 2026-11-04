// J05–J07 use intentionally synthetic publisher exports, never live metrics.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import type { SearchPerformanceAnalysis } from "../src/core/search-performance.js";
const CLI = new URL("../dist/cli.js", import.meta.url).pathname;
const directories: string[] = [];
afterEach(() => { for (const root of directories.splice(0)) rmSync(root, { recursive: true, force: true }); });
function publisher(): string {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-journey-synthetic-")); directories.push(root);
  writeFileSync(join(root, "blog.config.json"), JSON.stringify({ siteName: "Synthetic Publishing Demo", description: "Clearly labeled synthetic Search Console workflow fixture.", origin: "https://sample.test", basePath: "/blog" }));
  return root;
}
function csv(root: string, name: string, body: string): string { const file = join(root, `synthetic-${name}.csv`); writeFileSync(file, body); return file; }
function run(root: string, args: string[], json = false) { return spawnSync(process.execPath, [CLI, "strategy", "performance", "--root", root, ...args, ...(json ? ["--json"] : [])], { encoding: "utf8", timeout: 20000 }); }
function data(result: ReturnType<typeof run>): SearchPerformanceAnalysis { expect(result.status, result.stderr || result.stdout).toBe(0); const output = JSON.parse(result.stdout); expect(output.ok).toBe(true); return output.data; }
function snapshot(root: string): Record<string, string> { return Object.fromEntries(readdirSync(root).sort().map((file) => [file, readFileSync(join(root, file)).toString("base64")])); }
const PAGES = "Top pages,Clicks,Impressions,CTR,Position\n";
const DATES = ["--current-start", "2026-10-08", "--current-end", "2026-10-14", "--previous-start", "2026-10-01", "--previous-end", "2026-10-07"];

it("J05 · editor compares two Pages exports and can understand a page-specific observed decline in the actual human CLI", () => {
  const root = publisher();
  const current = csv(root, "pages-current", PAGES + "https://sample.test/blog/social-workflow,72,2400,3%,8.4\nhttps://sample.test/blog/content-audit,40,1000,4%,11.5\n");
  const previous = csv(root, "pages-previous", PAGES + "https://sample.test/blog/social-workflow,120,3000,4%,7.1\nhttps://sample.test/blog/content-audit,30,1000,3%,12.4\n");
  const before = snapshot(root), args = ["--file", current, "--previous-file", previous, "--search-type", "web", ...DATES];
  const human = run(root, args); expect(human.status, human.stderr).toBe(0);
  expect(human.stdout).toContain("https://sample.test/blog/social-workflow");
  expect(human.stdout).toContain("72 clicks"); expect(human.stdout).toContain("2400 impressions");
  expect(human.stdout).toContain("changed from 120 to 72 (-48)");
  expect(human.stdout).toContain("2026-10-08"); expect(human.stdout).toContain("2026-10-14");
  expect(human.stdout).toContain("not evidence of an algorithm penalty");
  const output = data(run(root, args, true));
  expect(output.comparison.enabled).toBe(true);
  expect(output.totals.current.clicks).toBe(112); expect(output.totals.current.impressions).toBe(3400);
  expect(output.totals.current.ctr).toBeCloseTo(112 / 3400, 10);
  expect(output.totals.current.position).toBeCloseTo((2400 * 8.4 + 1000 * 11.5) / 3400, 10);
  const decline = output.recommendations.find((item) => item.kind === "click-decline-review");
  expect(decline?.observed).toMatchObject({ clicks: 72, impressions: 2400, ctr: 0.03, position: 8.4 });
  expect(decline?.previous?.clicks).toBe(120); expect(decline?.change?.clicks).toBe(-48);
  expect(snapshot(root)).toEqual(before);
});
it("J06 · editor distinguishes query-only uncertainty from real joint query/page evidence without a fabricated join", () => {
  const root = publisher();
  const queries = csv(root, "queries", "Top queries,Clicks,Impressions,CTR,Position\nsmall business content strategy,12,1200,1%,9.5\n");
  const joint = csv(root, "joint", "Query,Page,Clicks,Impressions,CTR,Position\nsocial content workflow,https://sample.test/blog/social-workflow,20,1000,2%,8\nsocial content workflow,https://sample.test/blog/content-process,8,600,1.33%,9\n");
  const pages = csv(root, "pages", PAGES + "https://sample.test/blog/social-workflow,20,1000,2%,8\n");
  const before = snapshot(root);
  const queryOutput = data(run(root, ["--file", queries, "--search-type", "web"], true));
  expect(queryOutput.scope.pageScopeVerified).toBe(false); expect(queryOutput.rows[0]?.page).toBeNull();
  expect(queryOutput.recommendations.some((item) => item.kind === "query-url-review")).toBe(false);
  const queryHuman = run(root, ["--file", queries, "--search-type", "web"]);
  expect(queryHuman.stdout).toContain("small business content strategy"); expect(queryHuman.stdout).toContain("cannot be verified");
  const jointOutput = data(run(root, ["--file", joint, "--search-type", "web"], true));
  const signal = jointOutput.recommendations.find((item) => item.kind === "query-url-review");
  expect(signal?.pages).toEqual(["https://sample.test/blog/content-process", "https://sample.test/blog/social-workflow"]);
  expect(signal?.observed).toMatchObject({ clicks: 28, impressions: 1600, ctr: 28 / 1600, position: (1000 * 8 + 600 * 9) / 1600 });
  expect(signal?.previous).toBeNull();
  const jointHuman = run(root, ["--file", joint, "--search-type", "web"]);
  expect(jointHuman.stdout).toContain("https://sample.test/blog/content-process"); expect(jointHuman.stdout).toContain("https://sample.test/blog/social-workflow");
  expect(jointHuman.stdout).toContain("not proof of cannibalization or harm");
  const incompatible = run(root, ["--file", queries, "--previous-file", pages, "--search-type", "web", ...DATES], true);
  expect(incompatible.status).toBe(1); expect(JSON.parse(incompatible.stdout).errors[0].message).toContain("same dimensions");
  expect(snapshot(root)).toEqual(before);
});
it("J07 · editor gets useful period/type/missing-row warnings, honest zero-impression values, and unchanged inputs after rejection", () => {
  const root = publisher();
  const current = csv(root, "sparse-current", PAGES + "https://sample.test/blog/social-workflow,0,0,0%,0\nhttps://sample.test/blog/new-page,0,0,0%,0\n");
  const previous = csv(root, "sparse-previous", PAGES + "https://sample.test/blog/social-workflow,10,1000,1%,8\nhttps://sample.test/blog/old-page,30,1500,2%,10\n");
  const base = ["--file", current, "--previous-file", previous], before = snapshot(root);
  const scenarios = [
    { flags: ["--search-type", "web"], reason: "explicit start/end dates" },
    { flags: ["--search-type", "web", ...DATES.slice(0, -1), "2026-10-06"], reason: "durations differ" },
    { flags: ["--search-type", "web", "--previous-search-type", "image", ...DATES], reason: "Search types differ" },
    { flags: [...DATES], reason: "Search type metadata is unknown" },
  ];
  for (const scenario of scenarios) {
    const output = data(run(root, [...base, ...scenario.flags], true));
    expect(output.comparison.enabled).toBe(false); expect(output.warnings.join(" ")).toContain(scenario.reason);
    expect(output.comparison).toMatchObject({ missingPreviousRows: 1, missingCurrentRows: 1 });
    expect(output.rows[0]).toMatchObject({ ctr: null, position: null, change: null });
    expect(output.rows[0]?.previous?.clicks).toBe(10); expect(output.rows[1]?.previous).toBeNull();
    expect(output.recommendations.some((item) => item.kind === "click-decline-review")).toBe(false);
    const human = run(root, [...base, ...scenario.flags]); expect(human.status).toBe(0);
    expect(human.stdout).toContain(scenario.reason); expect(human.stdout).toContain("Missing rows have no zero-filled values");
  }
  const badDate = run(root, [...base, "--search-type", "web", "--current-start", "2026-02-30", "--current-end", "2026-03-07"], true);
  expect(badDate.status).toBe(1); expect(JSON.parse(badDate.stdout).errors[0].message).toContain("invalid calendar date");
  const badType = run(root, [...base, "--search-type", "social"], true);
  expect(badType.status).toBe(2); expect(JSON.parse(badType.stdout).errors[0].message).toContain("--search-type");
  expect(snapshot(root)).toEqual(before);
});
