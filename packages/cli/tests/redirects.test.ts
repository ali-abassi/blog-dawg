import { afterEach, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runRedirects } from "../src/commands/redirects.js";
import { parseArgs } from "../src/commands/shared.js";
import { checkRedirectOutput, cloudflareRedirects, loadRedirects, redirectForRequest, validateRedirects, validateRedirectTargets } from "../src/core/redirects.js";

const roots: string[] = [];
function fixture(): string { const root = mkdtempSync(join(tmpdir(), "blogdawg-redirects-")); roots.push(root); cpSync(resolve("tests/fixtures/site"), root, { recursive: true }); return root; }
function command(root: string, args: string[]) { const parsed = parseArgs([...args, "--root", root]); return runRedirects(parsed.positional, parsed.flags, true); }
function built(root: string): string { const out = join(root, "site"); mkdirSync(join(out, "blog/new"), { recursive: true }); writeFileSync(join(out, "blog/new/index.html"), "New page"); return out; }
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it("validates exact same-origin rules, defaults to permanent and rejects ambiguous maps", () => {
  expect(validateRedirects([{ source: "/old/", target: "/new/" }])).toEqual([{ source: "/old/", target: "/new/", status: 301 }]);
  for (const source of ["https://elsewhere.test/a", "//host/a", "/a%2fb", "/a?x=1", "/a#b", "/a/*", "/a/:id", "/a/../b", "/a\\b", "/a\n", "/café"]) expect(() => validateRedirects([{ source, target: "/new/" }])).toThrow("exact root-relative");
  for (const status of [200, 304, "301", null]) expect(() => validateRedirects([{ source: "/old/", target: "/new/", status }])).toThrow();
  expect(() => validateRedirects([{ source: "/old/", target: "/new/", secret: true }])).toThrow("only source");
  expect(() => validateRedirects([{ source: "/old/", target: "/new/" }, { source: "/old/", target: "/another/" }])).toThrow("Duplicate");
  expect(() => validateRedirects([{ source: "/old", target: "/old/" }])).toThrow("same route");
  expect(() => validateRedirects([{ source: "/a/", target: "/b/" }, { source: "/b", target: "/c/" }])).toThrow("chains and loops");
  expect(() => validateRedirects([{ source: "/a/", target: "/b/" }, { source: "/b/", target: "/a/" }])).toThrow("chains and loops");
});

it("checks retained canonical targets and aliases against content collisions", () => {
  const rules = validateRedirects([{ source: "/old/", target: "/new/" }]);
  expect(() => validateRedirectTargets(rules, ["/new/"])).not.toThrow();
  expect(() => validateRedirectTargets(rules, ["/new/", "/old.html"])).toThrow("collides");
  expect(() => validateRedirectTargets(rules, ["/different/"])).toThrow("not a retained");
});

it("checks actual output files, ignored targets and symlink safety", () => {
  const root = fixture(), out = built(root), rules = validateRedirects([{ source: "/old/", target: "/blog/new/" }]);
  expect(() => checkRedirectOutput(rules, out)).not.toThrow();
  expect(() => checkRedirectOutput(rules, out, true, new Set())).toThrow("missing or excluded");
  writeFileSync(join(out, "old.html"), "Unrelated host page");
  expect(() => checkRedirectOutput(rules, out)).toThrow("collides");
  rmSync(join(out, "old.html")); rmSync(join(out, "blog/new/index.html"));
  symlinkSync(join(root, "blog.config.json"), join(out, "blog/new/index.html"));
  expect(() => checkRedirectOutput(rules, out)).toThrow("symlink");
});

it("matches exact incoming paths and preserves queries without changing unrelated requests", () => {
  const rules = validateRedirects([{ source: "/old/", target: "/new/", status: 308 }]);
  expect(redirectForRequest(rules, "/old/?utm_source=test&x=1")).toEqual({ location: "/new/?utm_source=test&x=1", status: 308 });
  expect(redirectForRequest(rules, "/%6fld/")).toBeUndefined();
  expect(redirectForRequest(rules, "/old")).toBeUndefined();
  expect(redirectForRequest(rules, "/old/?x=\r\nHeader:value")).toBeUndefined();
  expect(redirectForRequest(rules, "/%zz")).toBeUndefined();
  expect(cloudflareRedirects(rules)).toBe("/old/ /new/ 308\n");
  expect(() => cloudflareRedirects(Array.from({ length: 2001 }, (_, i) => ({ source: `/old-${i}/`, target: "/new/", status: 301 })))).toThrow("2,000");
  expect(() => cloudflareRedirects([{ source: `/${"a".repeat(1000)}`, target: "/new/", status: 301 }])).toThrow("1,000");
});

it("manages and exports redirects with atomic replacement and dry runs", () => {
  const root = fixture(), out = built(root), source = join(root, "redirects.json");
  expect(command(root, ["put", "/old/", "--target", "/blog/new/", "--out", out, "--dry-run"]).data).toMatchObject({ dryRun: true, targetsChecked: true });
  expect(existsSync(source)).toBe(false);
  command(root, ["put", "/old/", "--target", "/blog/new/", "--out", out]);
  expect(command(root, ["get", "/old/"]).data.rule).toMatchObject({ status: 301 });
  expect(() => command(root, ["put", "/old/", "--target", "/blog/new/"])).toThrow("--replace");
  command(root, ["put", "/old/", "--target", "/blog/new/", "--status", "302", "--replace"]);
  expect(command(root, ["list"]).data.count).toBe(1);
  expect(command(root, ["check", "--out", out]).data.targetsChecked).toBe(true);
  expect(() => command(root, ["check"])).toThrow("requires --out");
  const exported = join(root, "export.json");
  command(root, ["export", "--out", exported]);
  expect(JSON.parse(readFileSync(exported, "utf8"))[0].status).toBe(302);
  expect(() => command(root, ["export", "--out", exported])).toThrow("new file");
  command(root, ["remove", "/old/", "--dry-run"]); expect(loadRedirects(root)).toHaveLength(1);
  command(root, ["remove", "/old/"]); expect(loadRedirects(root)).toEqual([]);
  command(root, ["import", "--from", exported, "--replace", "--out", out]); expect(loadRedirects(root)).toHaveLength(1);
});

it("does not write on target or schema failure, and refuses source symlinks", () => {
  const root = fixture(), out = built(root), source = join(root, "redirects.json");
  command(root, ["put", "/old/", "--target", "/blog/new/"]);
  const original = readFileSync(source, "utf8");
  expect(() => command(root, ["put", "/another/", "--target", "/missing/", "--out", out])).toThrow("missing");
  expect(readFileSync(source, "utf8")).toBe(original);
  expect(() => command(root, ["put", "/another/", "--target", "https://elsewhere.test/"])).toThrow("exact root-relative");
  expect(readFileSync(source, "utf8")).toBe(original);
  rmSync(source); symlinkSync(join(root, "blog.config.json"), source);
  expect(() => command(root, ["list"])).toThrow("symlink");
});
