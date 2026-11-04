import { afterEach, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runFile } from "../src/commands/file.js";
import { parseArgs } from "../src/commands/shared.js";
import { loadSite } from "../src/core/site.js";
import { renderHome } from "../src/core/pages.js";
const roots: string[] = [];
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-file-cli-")); roots.push(root); cpSync(resolve("tests/fixtures/site"), root, { recursive: true }); return root;
}
function input(root: string, name: string, contents: string | Buffer): string { const file = join(root, name); writeFileSync(file, contents); return file; }
function command(root: string, argv: string[]) { const parsed = parseArgs([...argv, "--root", root]); return runFile(parsed.positional, parsed.flags, true); }
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
it("imports biographies, new pages, resources and supported overrides that the real loaders consume", () => {
  const root = fixture();
  command(root, ["import", "author", "ann", "--from", input(root, "bio.md", "Ann writes practical guides about publishing.\n"), "--replace"]);
  command(root, ["import", "page", "contact", "--from", input(root, "contact-source.md", "---\ntitle: Contact\ndescription: How to reach the editors.\n---\n\nContact the editors about corrections.\n")]);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675"><rect width="1200" height="675"/></svg>';
  command(root, ["import", "asset", "images/process.svg", "--from", input(root, "process-source.svg", svg)]);
  command(root, ["import", "asset", "custom.css", "--from", input(root, "styles.css", ".owner-style { color: blue; }\n")]);
  command(root, ["import", "template", "site.html", "--from", input(root, "shell.html", '<!doctype html><html lang="{{lang}}"><head>{{{head}}}</head><body data-owner="custom">{{{header}}}<main>{{{main}}}</main>{{{footer}}}</body></html>')]);
  const site = loadSite(root); expect(site.authors.find((author) => author.id === "ann")?.html).toContain("Ann writes practical guides"); expect(site.pages.find((page) => page.slug === "contact")?.html).toContain("Contact the editors");
  expect(renderHome(site, 1).html).toContain('data-owner="custom"'); expect(readFileSync(join(root, "static/images/process.svg"), "utf8")).toBe(svg);
  expect(statSync(join(root, "authors/ann.md")).mode & 0o777).toBe(0o600);
  const rows = command(root, ["list"]).data.files as Record<string, unknown>[];
  expect(rows).toContainEqual(expect.objectContaining({ surface: "page", id: "contact", exists: true }));
  expect(rows).toContainEqual(expect.objectContaining({ surface: "asset", id: "images/process.svg", exists: true }));
});
it("requires explicit replacement, validates before mutation and leaves dry runs untouched", () => {
  const root = fixture(), target = join(root, "content/pages/about.md"), original = readFileSync(target, "utf8");
  const good = input(root, "valid.md", "---\ntitle: Updated about\ndescription: The editors and their work.\n---\n\nAn updated biography.\n"), bad = input(root, "invalid.md", "A page without required frontmatter.\n");
  expect(() => command(root, ["import", "page", "about", "--from", good])).toThrow("--replace");
  expect(() => command(root, ["import", "page", "about", "--from", bad, "--replace"])).toThrow("front matter");
  expect(readFileSync(target, "utf8")).toBe(original);
  expect(command(root, ["import", "page", "about", "--from", good, "--replace", "--dry-run"]).data.dryRun).toBe(true); expect(readFileSync(target, "utf8")).toBe(original);
  command(root, ["import", "page", "about", "--from", good, "--replace"]); expect(readFileSync(target, "utf8")).toContain("Updated about");
  const future = join(root, "static/new/place.txt"); command(root, ["import", "asset", "new/place.txt", "--from", good, "--dry-run"]); expect(existsSync(future)).toBe(false); expect(existsSync(join(root, "static/new"))).toBe(false);
});
it("rejects traversal, unmanaged surfaces, executables, unknown authors and invalid templates", () => {
  const root = fixture(), source = input(root, "source.txt", "Useful resource.");
  for (const path of ["../escape.txt", "/absolute.txt", "folder/../../escape.txt", "folder/%2e%2e/escape.txt", "folder\\escape.txt", ".env", "execute.js", "page.html"]) expect(() => command(root, ["import", "asset", path, "--from", source])).toThrow();
  expect(() => command(root, ["import", "author", "unknown", "--from", source])).toThrow("configured");
  expect(() => command(root, ["import", "template", "unregistered.html", "--from", source])).toThrow("supported");
  const bad = input(root, "bad-shell.html", "<html>{{{head}}}<main>{{{main}}}</main>{{#unclosed}}</html>");
  expect(() => command(root, ["import", "template", "site.html", "--from", bad])).toThrow("unclosed"); expect(existsSync(join(root, "templates"))).toBe(false);
  expect(() => command(root, ["import", "template", "site.html", "--from", source])).toThrow("placeholders");
});
it("rejects source/destination symlinks and escaping parent directories without writing through them", () => {
  const root = fixture(), outside = mkdtempSync(join(tmpdir(), "blogdawg-file-outside-")); roots.push(outside);
  const source = input(root, "source.txt", "Private resource."), linked = join(root, "linked.txt"); symlinkSync(source, linked);
  expect(() => command(root, ["import", "asset", "resource.txt", "--from", linked])).toThrow("symlink");
  symlinkSync(outside, join(root, "static/escape")); expect(() => command(root, ["import", "asset", "escape/resource.txt", "--from", source])).toThrow("Symlinks"); expect(readdirSync(outside)).toEqual([]);
  command(root, ["import", "asset", "resource.txt", "--from", source]);
  const exportLink = join(root, "export-link"); symlinkSync(outside, exportLink); expect(() => command(root, ["export", "asset", "resource.txt", "--out", join(exportLink, "resource.txt")])).toThrow("symlink"); expect(readdirSync(outside)).toEqual([]);
});
it("bounds assets, enforces UTF-8 text, and exports exact binary bytes with private permissions", () => {
  const root = fixture(), large = input(root, "large.pdf", Buffer.alloc(20 * 1024 * 1024 + 1));
  expect(() => command(root, ["import", "asset", "large.pdf", "--from", large])).toThrow("20 MiB"); expect(existsSync(join(root, "static/large.pdf"))).toBe(false);
  const invalid = input(root, "invalid.txt", Buffer.from([0xc3, 0x28])); expect(() => command(root, ["import", "asset", "invalid.txt", "--from", invalid])).toThrow("UTF-8");
  const original = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x01]), binary = input(root, "source.pdf", original);
  command(root, ["import", "asset", "resources/checklist.pdf", "--from", binary]); const output = join(root, "exported.pdf");
  expect(command(root, ["export", "asset", "resources/checklist.pdf", "--out", output]).data.bytes).toBe(original.length); expect(readFileSync(output)).toEqual(original); expect(statSync(output).mode & 0o777).toBe(0o600);
  expect(() => command(root, ["export", "asset", "resources/checklist.pdf", "--out", output])).toThrow("--replace");
});
