import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { stateDir } from "../src/core/state.js";

const CLI = new URL("../dist/cli.js", import.meta.url).pathname;
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const temp = () => { const dir = mkdtempSync(join(tmpdir(), "blogdawg-rename-")); roots.push(dir); return dir; };
const cli = (args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });

it("moves a pre-rename .blogkit folder to .blogdawg on first use", () => {
  const root = temp();
  mkdirSync(join(root, ".blogkit/results"), { recursive: true });
  writeFileSync(join(root, ".blogkit/indexnow.json"), "{}");
  expect(stateDir(root)).toBe(join(root, ".blogdawg"));
  expect(existsSync(join(root, ".blogdawg/indexnow.json"))).toBe(true);
  expect(existsSync(join(root, ".blogkit"))).toBe(false);
  expect(stateDir(root)).toBe(join(root, ".blogdawg"));
});

it("rebuilds over output made before the rename and replaces the old manifest", () => {
  const dir = temp(), root = join(dir, "blog"), out = join(dir, "dist");
  expect(cli(["init", root, "--site", "Harbor Notes", "--origin", "https://harbor.test"]).status).toBe(0);
  expect(cli(["build", "--root", root, "--out", out]).status).toBe(0);
  renameSync(join(out, "blog/blogdawg-build-manifest.json"), join(out, "blog/blogkit-build-manifest.json"));
  const again = cli(["build", "--root", root, "--out", out]);
  expect(again.status, again.stdout + again.stderr).toBe(0);
  expect(existsSync(join(out, "blog/blogdawg-build-manifest.json"))).toBe(true);
  expect(existsSync(join(out, "blog/blogkit-build-manifest.json"))).toBe(false);
});

it("add replaces the pre-rename package entry", () => {
  const root = temp();
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "harbor-app", devDependencies: { vite: "^8", "@aliabassi/blogkit": "file:vendor/blogdawg/aliabassi-blogkit-0.11.0.tgz" }, scripts: { build: "vite build" } }, null, 2));
  const dry = cli(["add", root, "--origin", "https://harbor.test", "--dry-run", "--json"]);
  expect(dry.status, dry.stdout + dry.stderr).toBe(0);
  const summaries = JSON.parse(dry.stdout).data.changes.map((change: { summary: string }) => change.summary).join("\n");
  expect(summaries).toContain('devDependencies["@aliabassi/blogkit"] removed');
  expect(summaries).toMatch(/devDependencies\["@aliabassi\/blogdawg"\] = file:vendor\/blogdawg\/aliabassi-blogdawg-/);
  expect(readFileSync(join(root, "package.json"), "utf8")).toContain("@aliabassi/blogkit");
});
