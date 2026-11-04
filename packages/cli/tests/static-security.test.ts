import { afterEach, expect, it } from "vitest";
import { cpSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { staticFiles } from "../src/core/emit.js";
import { runBuild } from "../src/commands/build.js";

const roots: string[] = [];
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-static-security-")); roots.push(root);
  cpSync(new URL("./fixtures/site", import.meta.url).pathname, root, { recursive: true });
  return root;
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it.each(["file", "directory", "root", "root-file", "broken"])("rejects a %s symlink in static assets", kind => {
  const root = fixture(), assets = join(root, "static"), outside = join(root, ".blogkit");
  mkdirSync(outside, { recursive: true }); writeFileSync(join(outside, "leads.jsonl"), "private marker");
  if (kind === "root" || kind === "root-file") { rmSync(assets, { recursive: true }); symlinkSync(kind === "root" ? outside : join(outside, "leads.jsonl"), assets); }
  else if (kind === "directory") symlinkSync(outside, join(assets, "nested"));
  else if (kind === "broken") symlinkSync(join(outside, "missing"), join(assets, "broken.txt"));
  else symlinkSync(join(outside, "leads.jsonl"), join(assets, "export.txt"));
  expect(() => staticFiles(root)).toThrow(/symlink/i);
});

it("fails a build before publishing an alias to private lead storage", async () => {
  const root = fixture(), privateDir = join(root, ".blogkit"); mkdirSync(privateDir, { recursive: true });
  writeFileSync(join(privateDir, "leads.jsonl"), "private marker");
  symlinkSync(join(privateDir, "leads.jsonl"), join(root, "static/export.txt"));
  const out = join(root, "output");
  await expect(runBuild([], { values: new Map([["root", root], ["out", out]]), bools: new Set() }, true)).rejects.toThrow(/symlink/i);
  expect(() => readFileSync(join(out, "blog/export.txt"))).toThrow();
});

it("rejects a hard link to a private file", () => {
  const root = fixture(), privateFile = join(root, "private.json");
  writeFileSync(privateFile, "private marker"); linkSync(privateFile, join(root, "static/export.json"));
  expect(() => staticFiles(root)).toThrow(/hard.link/i);
});

it.each([".env", ".env.production", ".dev.vars.local", ".git", ".blogdawg", ".blogkit", ".wrangler", "node_modules", "wrangler.json", "wrangler.jsonc", "wrangler.toml"])("rejects private asset name %s in nested directories", name => {
  const root = fixture(), nested = join(root, "static/nested"); mkdirSync(nested);
  writeFileSync(join(nested, name), "private marker");
  expect(() => staticFiles(root)).toThrow(/private static asset/i);
});

it("rejects a private directory even when it contains ordinary filenames", () => {
  const root = fixture(), privateDir = join(root, "static/nested/.blogkit");
  mkdirSync(privateDir, { recursive: true }); writeFileSync(join(privateDir, "export.txt"), "private marker");
  expect(() => staticFiles(root)).toThrow(/private static asset/i);
});

it("copies an ordinary binary asset exactly through the build", async () => {
  const root = fixture(), bytes = Buffer.from(Array.from({ length: 160000 }, (_, i) => i % 256));
  writeFileSync(join(root, "static/example.bin"), bytes);
  const out = join(root, "output");
  const built = await runBuild([], { values: new Map([["root", root], ["out", out]]), bools: new Set() }, true);
  expect(built.ok).toBe(true);
  expect(readFileSync(join(out, "blog/example.bin"))).toEqual(bytes);
}, 20000);
