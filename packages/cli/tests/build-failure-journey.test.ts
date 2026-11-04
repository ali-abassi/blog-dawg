import { expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

function snapshot(path: string): Record<string, string> {
  const files: Record<string, string> = {};
  function visit(dir: string, prefix = ""): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const name = `${prefix}${entry.name}`, file = join(dir, entry.name);
      if (entry.isDirectory()) visit(file, `${name}/`);
      else files[name] = createHash("sha256").update(readFileSync(file)).digest("hex");
    }
  }
  visit(path); return files;
}

it("preserves a successful build and unrelated host files when a later CLI build fails content checks", () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-failed-build-")), output = join(root, "output"), fresh = join(root, "fresh");
  const run = (out: string) => spawnSync(process.execPath, [resolve("dist/cli.js"), "build", "--root", root, "--out", out, "--json"], { encoding: "utf8", timeout: 30000 });
  try {
    cpSync(resolve("tests/fixtures/site"), root, { recursive: true });
    const posts = join(root, "content/posts");
    for (const name of readdirSync(posts)) utimesSync(join(posts, name), new Date("2020-01-01"), new Date("2020-01-01"));
    mkdirSync(output); writeFileSync(join(output, "host.txt"), "user-owned file");
    const first = run(output); expect(first.status, first.stdout + first.stderr).toBe(0);
    const before = snapshot(output), post = join(posts, "alpha.md");
    const original = readFileSync(post, "utf8");
    writeFileSync(post, `${original}\n[Broken link](/blog/no-such-page/)\n`);
    utimesSync(post, new Date("2020-01-01"), new Date("2020-01-01"));
    const failed = run(output), result = JSON.parse(failed.stdout);
    expect(failed.status).not.toBe(0); expect(result.errors).toContainEqual(expect.objectContaining({ code: "BROKEN-LINK" }));
    expect(snapshot(output)).toEqual(before);
    const cleanFailure = run(fresh);
    expect(cleanFailure.status).not.toBe(0); expect(existsSync(fresh)).toBe(false);
    writeFileSync(post, original); utimesSync(post, new Date("2020-01-01"), new Date("2020-01-01"));
    const repaired = run(output); expect(repaired.status, repaired.stdout + repaired.stderr).toBe(0);
    expect(readFileSync(join(output, "host.txt"), "utf8")).toBe("user-owned file");
    expect(existsSync(join(output, "blog/alpha/index.html"))).toBe(true);
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 45000);
