import { afterEach, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { atomicReplaceFile, runConfig } from "../src/commands/config.js";
import { runPage, runPost } from "../src/commands/post.js";
import { parseArgs } from "../src/commands/shared.js";
import { loadConfig } from "../src/core/config.js";
import { parsePost } from "../src/core/content.js";
import { readGrowth } from "../src/core/growth.js";
import { readImages } from "../src/core/images.js";
import { splitMatter } from "../src/core/frontmatter.js";
const roots: string[] = [];
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-config-cli-")); roots.push(root);
  cpSync(resolve("tests/fixtures/site"), root, { recursive: true }); return root;
}
function config(root: string, argv: string[]) { const args = parseArgs([...argv, "--root", root]); return runConfig(args.positional, args.flags, true); }
function document(root: string, argv: string[], page = false) { const args = parseArgs([...argv, "--root", root]); return (page ? runPage : runPost)(args.positional, args.flags, true); }
function siteText(root: string) { return readFileSync(join(root, "blog.config.json"), "utf8"); }
function postText(root: string) { return readFileSync(join(root, "content/posts/alpha.md"), "utf8"); }
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it("configures nested brand, navigation, author and topic arrays without changing unrelated properties", () => {
  const root = fixture(), original = JSON.parse(siteText(root));
  config(root, ["set", "site", "brand.accent", '"#275bca"']);
  config(root, ["set", "site", "nav.links", '[{"label":"All stories","href":"/blog/"}]']);
  config(root, ["set", "site", "nav.links[0].label", '"Stories"']);
  config(root, ["set", "site", "authors.0.name", '"Ann Example"']);
  config(root, ["set", "site", "hubs.0.heading", '"From the newsroom"']);
  const updated = JSON.parse(siteText(root));
  expect(updated.origin).toBe(original.origin); expect(updated.templates).toEqual(original.templates);
  expect(loadConfig(root)).toMatchObject({ brand: { accent: "#275bca" }, navLinks: [{ label: "Stories", href: "/blog/" }], authors: [{ name: "Ann Example" }], hubs: [{ heading: "From the newsroom" }, {}] });
  config(root, ["set", "site", "nav.links.1", '{"label":"About","href":"/about/"}']);
  config(root, ["unset", "site", "nav.links.0"]);
  expect(loadConfig(root).navLinks).toEqual([{ label: "About", href: "/about/" }]);
});
it("validates candidates before replacement, including required fields and dry runs", () => {
  const root = fixture(), original = siteText(root);
  expect(() => config(root, ["set", "site", "origin", '"http://invalid.example"'])).toThrow();
  expect(() => config(root, ["unset", "site", "siteName"])).toThrow();
  expect(() => config(root, ["set", "site", "nav.links", '{}'])).toThrow();
  expect(siteText(root)).toBe(original);
  expect(() => config(root, ["set", "site", "siteName", '\"Should not save\"', "--dryrun"])).toThrow("Unsupported");
  expect(siteText(root)).toBe(original);
  expect(config(root, ["set", "site", "siteName", '"Dry run only"', "--dry-run"]).data.dryRun).toBe(true);
  expect(siteText(root)).toBe(original); expect(readdirSync(root).filter((name) => name.endsWith(".tmp"))).toEqual([]);
});
it("rejects prototype pollution, traversal, array holes, nonfinite numbers and symlink targets", () => {
  const root = fixture(), original = siteText(root);
  for (const path of ["__proto__.polluted", "brand.constructor.prototype.polluted", "brand.__proto__", "../other"]) expect(() => config(root, ["set", "site", path, '"yes"'])).toThrow();
  expect(() => config(root, ["set", "site", "brand", '{"__proto__":{"polluted":true}}'])).toThrow();
  expect(() => config(root, ["set", "site", "brand.radius", "1e999"])).toThrow("finite");
  expect(() => config(root, ["set", "site", "authors.99", '{"id":"new","name":"New"}'])).toThrow("range");
  expect(() => config(root, ["get", "../blog.config.json"])).toThrow("allowlisted");
  expect(({} as Record<string, unknown>).polluted).toBeUndefined(); expect(siteText(root)).toBe(original);
  const path = join(root, "images.json"); symlinkSync(join(root, "blog.config.json"), path);
  expect(() => config(root, ["set", "images", "version", "1"])).toThrow("symlinks"); expect(siteText(root)).toBe(original);
});
it("rejects unsupported nested settings for both set and import without changing the active configuration", () => {
  const root = fixture(), original = siteText(root);
  const cases = [
    ["brand.acent", '\"#ff0000\"'], ["nav.typo", '\"Ignored\"'], ["authors[0].naem", '\"Typo\"'],
    ["publisher.nmae", '\"Typo\"'], ["home.coverStripp", "4"], ["hubs.0.blub", '\"Typo\"'],
    ["hubs.0.facts", '[{"label":"Fact","value":"True","typo":"Ignored"}]'],
    ["hubs.0.examples", '[{"title":"Example","facts":"A fact","link":"/example/","typo":"Ignored"}]'],
    ["hubs.0.link", '{"label":"Example","href":"/example/","typo":"Ignored"}'],
    ["cta.href", '\"/ignored\"'], ["analytics.trackingId", '\"Ignored\"'],
    ["templates.essay.minWord", "20"], ["families", '[{"name":"extra","urlPattern":"extra/{slug}","template":"extra.html","titleCompose":"{title}","descriptionCompose":"{description}","typo":true}]'],
  ];
  for (const [path, value] of cases) {
    expect(() => config(root, ["set", "site", path!, value!])).toThrow("unknown key");
    expect(siteText(root)).toBe(original);
  }
  const candidate = JSON.parse(original); candidate.authors[0].naem = "Typo";
  const input = join(root, "invalid-nested-import.json"); writeFileSync(input, JSON.stringify(candidate));
  expect(() => config(root, ["import", "site", "--file", input])).toThrow("unknown key"); expect(siteText(root)).toBe(original);
  expect(() => config(root, ["set", "site", "trailingSlash", '\"false\"'])).toThrow("true or false"); expect(siteText(root)).toBe(original);
});
it("retains intentional free-form record keys and documented legacy config metadata", () => {
  const root = fixture();
  config(root, ["set", "site", "verification", '{"custom-search-engine":"public-proof"}']);
  config(root, ["set", "site", "authors.0.socials", '{"bluesky":"ann.example","mastodon":"https://social.example/@ann"}']);
  config(root, ["set", "site", "templates.custom-family", '{"minWords":400,"minExamples":0,"uniqueDataRatio":0.4}']);
  config(root, ["set", "site", "analytics", '{"provider":"none","snippet":""}']);
  config(root, ["set", "site", "hubs.0.kind", '\"category\"']);
  const current = loadConfig(root);
  expect(current.verification["custom-search-engine"]).toBe("public-proof"); expect(current.authors[0]?.socials.bluesky).toBe("ann.example"); expect(current.templateMinimums["custom-family"]?.minWords).toBe(400);
  expect(current.hubs[0]?.kind).toBe("category");
  expect(() => config(root, ["set", "site", "hubs.0.kind", '\"format\"'])).toThrow("prefix");
});
it("supports complete growth/image imports and validates against their existing schemas", () => {
  const root = fixture(), input = join(root, "growth-input.json");
  writeFileSync(input, JSON.stringify({ version: 1, campaigns: [{ id: "guide", title: "A guide", body: "A useful next step", href: "/blog/guide/", label: "Read more", image: "" }], placements: [{ scope: "site", key: "", slot: "after-intro", campaign: "guide", enabled: true }], optins: [] }));
  config(root, ["import", "growth", "--file", input]); config(root, ["set", "growth", "campaigns.0.title", '"One central update"']);
  expect(readGrowth(root).campaigns[0]?.title).toBe("One central update");
  config(root, ["set", "images", "images", '[{"id":"inline","scope":"site","key":"","slot":"mid-article","src":"/blog/image.svg","alt":"A real chart","caption":"Example","enabled":true}]']);
  expect(readImages(root).images[0]?.alt).toBe("A real chart");
  const previous = readFileSync(join(root, "growth.json"), "utf8");
  expect(() => config(root, ["set", "growth", "campaigns.0.href", '"javascript:alert(1)"'])).toThrow();
  expect(readFileSync(join(root, "growth.json"), "utf8")).toBe(previous);
  expect(config(root, ["validate", "all"]).ok).toBe(true);
});
it("redacts credential-like values even on direct gets, and exports privately without printing contents", () => {
  const root = fixture();
  config(root, ["set", "site", "verification", '{"apiKey":"do-not-print-this","google":"public-verification"}']);
  expect(JSON.stringify(config(root, ["get", "site"]))).not.toContain("do-not-print-this");
  expect(JSON.stringify(config(root, ["get", "site", "verification.apiKey"]))).not.toContain("do-not-print-this");
  config(root, ["set", "site", "nav.homeUrl", '"https://example.test/?token=do-not-print-url"']);
  expect(JSON.stringify(config(root, ["get", "site", "nav.homeUrl"]))).not.toContain("do-not-print-url");
  const out = join(root, "site-export.json"), result = config(root, ["export", "site", "--out", out]);
  expect(JSON.stringify(result)).not.toContain("do-not-print-this"); expect(JSON.parse(readFileSync(out, "utf8"))).toEqual(JSON.parse(siteText(root)));
  expect(statSync(out).mode & 0o777).toBe(0o600); expect(() => config(root, ["export", "site", "--out", out])).toThrow("new file");
});
it("imports to recover malformed configuration and reports validation failures without changing it", () => {
  const root = fixture(), input = join(root, "replacement.json"), original = siteText(root); writeFileSync(input, original); writeFileSync(join(root, "blog.config.json"), "{");
  expect(config(root, ["validate", "site"]).ok).toBe(false);
  config(root, ["import", "site", "--file", input]); expect(loadConfig(root).siteName).toBe("Fixture");
  const file = join(root, "concurrent.txt"); writeFileSync(file, "new content");
  expect(() => atomicReplaceFile(file, "replacement", "old content")).toThrow("changed"); expect(readFileSync(file, "utf8")).toBe("new content");
  expect(readdirSync(root).filter((name) => name.endsWith(".tmp"))).toEqual([]);
});
it("updates article metadata/body atomically, preserves unrelated metadata and never silently bumps dates", () => {
  const root = fixture(), source = join(root, "body.md"), original = splitMatter(postText(root), "alpha");
  writeFileSync(source, "\nA genuinely revised article body.\n");
  const result = document(root, ["update", "alpha", "--title", "Updated article title", "--body-file", source, "--featured", "true", "--cover", "/blog/cover.svg", "--cover-alt", "A practical diagram"]);
  const matter = splitMatter(postText(root), "alpha");
  expect(matter.fields.get("date")).toBe(original.fields.get("date")); expect(matter.fields.get("updated")).toBe(original.fields.get("updated"));
  expect(matter.fields.get("tags")).toBe(original.fields.get("tags")); expect(matter.fields.get("coverAlt")).toBe("A practical diagram"); expect(matter.body).toBe("\nA genuinely revised article body.\n");
  expect(result.warnings.join(" ")).toContain("preserved");
  document(root, ["update", "alpha", "--updated", "2026-02-01", "--draft", "true", "--noindex", "false", "--author", "ann"]);
  const post = parsePost("alpha", postText(root), "alpha", "2026-02-01", ""); expect(post.updated).toBe("2026-02-01"); expect(post.draft).toBe(true);
  expect(document(root, ["get", "alpha"]).data.metadata).toContainEqual({ key: "title", value: "Updated article title" });
});
it("rejects frontmatter injection, invalid dates/booleans/references and escaped content directories without mutations", () => {
  const root = fixture(), original = postText(root);
  for (const args of [["--title", "Injected\ndraft: false"], ["--updated", "2026-02-30"], ["--updated", "2020-01-01"], ["--draft", "maybe"], ["--author", "missing"], ["--hubs", "category/missing"], ["--cover", "javascript:alert(1)"]]) expect(() => document(root, ["update", "alpha", ...args])).toThrow();
  expect(postText(root)).toBe(original);
  document(root, ["update", "alpha", "--title", "Dry run", "--dry-run"]); expect(postText(root)).toBe(original);
  expect(() => document(root, ["update", "../alpha", "--title", "Escaped"])).toThrow("slug");
  const external = mkdtempSync(join(tmpdir(), "blogdawg-external-posts-")); roots.push(external); cpSync(join(root, "content/posts"), external, { recursive: true }); rmSync(join(root, "content/posts"), { recursive: true }); symlinkSync(external, join(root, "content/posts"));
  expect(() => document(root, ["update", "alpha", "--title", "Escaped"])).toThrow("inside"); expect(readFileSync(join(external, "alpha.md"), "utf8")).toBe(original);
});
it("updates authored standalone pages through the same safe body/metadata route", () => {
  const root = fixture(), body = join(root, "about-body.md"); writeFileSync(body, "\nThe updated about page.\n");
  document(root, ["update", "about", "--title", "About our publication", "--description", "Who writes this publication.", "--body-file", body, "--draft", "false"], true);
  const page = splitMatter(readFileSync(join(root, "content/pages/about.md"), "utf8"), "about"); expect(page.fields.get("title")).toBe("About our publication"); expect(page.body).toBe("\nThe updated about page.\n");
  expect(() => document(root, ["update", "about", "--date", "2026-01-01"], true)).toThrow("Unsupported page");
});
