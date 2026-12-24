// What a first-time user reads when a command cannot do what was asked.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

const CLI = new URL("../dist/cli.js", import.meta.url).pathname;
const scratch = mkdtempSync(join(tmpdir(), "blogdawg-errors-"));
const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: scratch, encoding: "utf8" });

beforeAll(() => { expect(cli("init", "blog").status).toBe(0); });
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

it("says why init refused instead of exiting silently", () => {
  const run = cli("init", "blog");
  expect(run.status).toBe(1);
  expect(run.stdout + run.stderr).toContain("blog/blog.config.json already exists (use --force to overwrite).");
});
