import { afterEach, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportLeads } from "../src/core/lead-server.js";
import { loadDataset, parsePost } from "../src/core/content.js";
import { outputFile } from "../src/core/urls.js";
import { brokenLinkGate, canonicalGate, orphanGate } from "../src/core/linkgates.js";
import { parseCsv } from "../src/core/components.js";
import { makeConfig } from "./helpers.js";
import { writeGrowth } from "../src/core/growth.js";
import { writeImages } from "../src/core/images.js";
const roots: string[] = [];
function directory(): string { const root = mkdtempSync(join(tmpdir(), "blogdawg-core-safety-")); roots.push(root); return root; }
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
it("rejects lead exports through existing static aliases and source casing variants before exposing private records", () => {
  const parent = directory(), root = join(parent, "blog"), shared = join(parent, "shared");
  mkdirSync(join(root, "static"), { recursive: true }); mkdirSync(shared); mkdirSync(join(root, ".blogdawg"));
  const saved = `${JSON.stringify({ email: "private@example.test", post: "alpha", created: "2026-01-02", consent: true, scope: "post", key: "alpha" })}\n`;
  writeFileSync(join(root, ".blogdawg/leads.jsonl"), saved);
  symlinkSync(shared, join(root, "static/shared"));
  expect(() => exportLeads(root, join(shared, "private.csv"))).toThrow(/public|static|publish/i);
  expect(existsSync(join(shared, "private.csv"))).toBe(false);
  if (existsSync(join(parent, "BLOG"))) {
    expect(() => exportLeads(root, join(parent, "BLOG/static/private.csv"))).toThrow(/root|public|static|publish/i);
    expect(existsSync(join(root, "static/private.csv"))).toBe(false);
  }
  expect(readFileSync(join(root, ".blogdawg/leads.jsonl"), "utf8")).toBe(saved);
});
it("refuses dangling config symlinks without replacing links or touching their targets", () => {
  const root = directory(), missing = join(root, "missing.json");
  for (const [name, write] of [["growth.json", () => writeGrowth(root, { version: 1, campaigns: [], placements: [], optins: [] })], ["images.json", () => writeImages(root, { version: 1, images: [] })]] as const) {
    symlinkSync(missing, join(root, name)); expect(write).toThrow(/symlink/i); expect(existsSync(missing)).toBe(false);
  }
});
it("rejects unsafe emitted paths instead of escaping the chosen output directory", () => {
  for (const path of ["/blog/../../private.txt", "/blog/%2e%2e/private.txt", "/blog/a\\..\\private.txt", "//other/file", "/blog/a?download=1"]) expect(() => outputFile("/tmp/output", path)).toThrow(/path|traversal|URL/i);
  expect(outputFile("/tmp/output", "/blog/valid/", false)).toBe("/tmp/output/blog/valid.html");
});
it("does not silently discard mixed dataset entries or prototype property fields", () => {
  const root = directory(), file = join(root, "rows.json");
  for (const body of ['[{"slug":"example","items":[{"title":"First"},"lost item"]}]', '[{"slug":"example","__proto__":{"title":"hidden"}}]']) {
    writeFileSync(file, body); expect(() => loadDataset(file)).toThrow();
  }
});
it("preserves quoted multiline CSV values and rejects malformed or duplicate headers", () => {
  const body = '\uFEFFslug,title,body\r\nfirst,"A, title","First paragraph\n\nSecond paragraph"\r\n';
  expect(parseCsv(body)).toEqual([["slug", "title", "body"], ["first", "A, title", "First paragraph\n\nSecond paragraph"]]);
  const root = directory(), file = join(root, "rows.csv");
  for (const csv of ['slug,slug\na,b\n', 'slug,title\na,"unclosed\n', 'slug,title\na,title,unexpected\n']) { writeFileSync(file, csv); expect(() => loadDataset(file)).toThrow(); }
});
it("rejects impossible publication dates from authored Markdown", () => {
  expect(() => parsePost("example", "---\ntitle: A real article\ndescription: A specific account of an editorial process.\ndate: 2026-02-30\n---\n\nA complete explanation.", "article.md", "2026-01-01", "")).toThrow(/date|calendar/i);
});
it("checks same-site absolute and single-quoted links, including hashes after query strings", () => {
  const config = makeConfig(), pages = new Map([["/blog/a/", '<a href="https://demo.test/blog/missing/">Missing</a><a href=\'../b/?source=review#absent\'>Reference</a>'], ["/blog/b/", '<h1 id="present">Target</h1>']]);
  const issues = brokenLinkGate(config, pages, new Set(pages.keys()), new Set());
  expect(issues).toContainEqual(expect.objectContaining({ code: "BROKEN-LINK", message: expect.stringContaining("missing/") }));
  expect(issues).toContainEqual(expect.objectContaining({ code: "BROKEN-LINK", message: expect.stringContaining("#absent") }));
  expect(canonicalGate(config, new Map([["/blog/a/", '<head><link href="https://demo.test/blog/a/" rel="canonical"></head>']]))).toEqual([]);
});

it("counts same-origin absolute editorial links as real inbound links", () => {
  const pages = new Map([["/blog/", '<a href="https://demo.test/blog/article/?from=home#answer">Read article</a>'], ["/blog/article/", '<h1 id="answer">Answer</h1>']]);
  expect(orphanGate(pages, new Set(["/blog/"]), "https://demo.test")).toEqual([]);
});
