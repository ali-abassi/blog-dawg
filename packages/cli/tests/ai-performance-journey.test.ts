import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
const roots: string[] = [], CLI = new URL("../dist/cli.js", import.meta.url).pathname;
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
it("imports the real command journey in human and JSON modes without changing inputs", () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-ai-journey-")); roots.push(root);
  const config = join(root, "blog.config.json"), file = join(root, "ai.csv"), previous = join(root, "old.csv");
  writeFileSync(config, JSON.stringify({ siteName: "Test", description: "Synthetic data", origin: "https://sample.test", basePath: "/blog" }));
  writeFileSync(file, "Top pages,Impressions\nhttps://sample.test/blog/example,120\n"); writeFileSync(previous, "Page,Impressions\nhttps://sample.test/blog/example,200\n");
  const before = [config, file, previous].map((p) => readFileSync(p, "utf8"));
  const args = [CLI, "ai-performance", "--root", root, "--file", file, "--previous-file", previous, "--dimension", "page", "--search-type", "text", "--current-start", "2026-10-08", "--current-end", "2026-10-14", "--previous-start", "2026-10-01", "--previous-end", "2026-10-07"];
  const human = spawnSync(process.execPath, args, { encoding: "utf8" }); expect(human.status, human.stderr).toBe(0); expect(human.stdout).toContain("changed from 200 to 120 (-80)"); expect(human.stdout).toContain("do not add its impressions");
  const json = spawnSync(process.execPath, [...args, "--json"], { encoding: "utf8" }); expect(json.status, json.stderr).toBe(0); expect(JSON.parse(json.stdout).data.rows[0].change).toBe(-80);
  const bad = spawnSync(process.execPath, [...args, "--dimension", "query", "--json"], { encoding: "utf8" }); expect(bad.status).not.toBe(0);
  expect([config, file, previous].map((p) => readFileSync(p, "utf8"))).toEqual(before);
});
