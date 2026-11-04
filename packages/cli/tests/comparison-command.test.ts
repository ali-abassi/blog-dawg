import { afterEach, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runCompare } from "../src/commands/compare.js";
import { parseArgs } from "../src/commands/shared.js";
const root = resolve("../../examples/showcase-blog");
const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });
function command(extra: string[]) { const args = parseArgs(["resources", "--items", "audience-question-map,claim-evidence-ledger", "--root", root, ...extra]); return runCompare(args.positional, args.flags, true); }
it("exports a retained directory draft safely and enforces explicit replacement and dry-run", () => {
  const folder = mkdtempSync(join(tmpdir(), "comparison-")); folders.push(folder); const output = join(folder, "draft.md");
  const dry = command(["--out", output, "--dry-run"]); expect(dry.data.dryRun).toBe(true); expect(existsSync(output)).toBe(false);
  const written = command(["--out", output]); expect(written.data.file).toBe(output); expect(readFileSync(output, "utf8")).toContain("Working draft");
  expect(() => command(["--out", output])).toThrow(/already exists/); command(["--out", output, "--replace"]);
  expect(() => command(["--out", join(root, "content", "data", "resources.json"), "--replace"])).toThrow(/outside|inside/);
  expect(() => command(["--bogus", "value"])).toThrow(/Unsupported/);
});
it("refuses to overwrite its review source even with --replace", () => {
  const folder = mkdtempSync(join(tmpdir(), "comparison-review-")); folders.push(folder); const source = join(folder, "review.json");
  const slugs = ["audience-question-map", "claim-evidence-ledger"];
  writeFileSync(source, JSON.stringify({ version: 1, methodology: "Reviewed", verdict: "Different uses", limitations: ["No testing"], items: slugs.map(slug => ({ slug, evidence: [{ claim: "Details", url: "https://example.com/", date: "2026-01-01", reviewer: "Maya" }] })) }));
  const before = readFileSync(source, "utf8"); expect(() => command(["--review", source, "--out", source, "--replace"])).toThrow(/review source/); expect(readFileSync(source, "utf8")).toBe(before);
});
