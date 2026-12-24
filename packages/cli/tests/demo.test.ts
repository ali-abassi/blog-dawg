// The README quick start builds examples/demo-blog from a fresh git clone, so the
// example has to pass the gates in place, against its real history (not a copy).
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

const CLI = new URL("../dist/cli.js", import.meta.url).pathname;

it.each(["demo-blog", "showcase-blog"])("examples/%s passes check in the repository", name => {
  const root = new URL(`../../../examples/${name}`, import.meta.url).pathname;
  const run = spawnSync(process.execPath, [CLI, "check", "--root", root, "--json"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  const out = JSON.parse(run.stdout) as { errors: { code: string; path: string }[] };
  expect(out.errors).toEqual([]);
});
