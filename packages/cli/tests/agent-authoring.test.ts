import { afterEach, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runInit } from "../src/commands/init.js";
import { runNew } from "../src/commands/new.js";
import { runGenerate } from "../src/commands/generate.js";
import { runList } from "../src/commands/list.js";
import { runConfig } from "../src/commands/config.js";
import { runPost, runPage } from "../src/commands/post.js";
import { runFile } from "../src/commands/file.js";
import { runCampaign } from "../src/commands/campaign.js";
import { runImage } from "../src/commands/image.js";
import { runOptin } from "../src/commands/optin.js";
import { runBuild } from "../src/commands/build.js";
import { loadConfig } from "../src/core/config.js";
import { loadSite } from "../src/core/site.js";
import { parseArgs, type Envelope, type Flags } from "../src/commands/shared.js";

const roots: string[] = [];
function temp(): string { const root = mkdtempSync(join(tmpdir(), "blogdawg-agent-authoring-")); roots.push(root); return root; }
function fixture(): string { const root = temp(); cpSync(resolve("tests/fixtures/site"), root, { recursive: true }); return root; }
function command(root: string, run: (args: string[], flags: Flags, json: boolean) => Envelope, argv: string[]): Envelope {
  const parsed = parseArgs([...argv, "--root", root]); return run(parsed.positional, parsed.flags, true);
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it("initializes a quoted publication at a custom mount, exposes its draft pages, and validates before creating files", () => {
  const root = temp(), name = 'Maya’s "Field Notes"';
  command(root, runInit, ["journal", "--site", name, "--origin", "https://example.test", "--base-path", "/journal", "--theme", "guide"]);
  const blog = join(root, "journal");
  expect(loadConfig(blog)).toMatchObject({ siteName: name, basePath: "/journal", theme: "guide" });
  expect(loadSite(blog).authors[0]?.html).toContain("Field Notes");
  expect(existsSync(join(blog, "authors/team.md"))).toBe(true);
  expect(command(blog, runList, ["drafts"]).data.rows).toContainEqual(expect.objectContaining({ kind: "page", slug: "about", status: "draft" }));
  for (const [name, extra] of [["bad-theme", ["--theme", "missing"]], ["bad-origin", ["--origin", "invalid"]], ["bad-title", ["--site", "Title\ndraft: false"]]] as const) {
    expect(() => command(root, runInit, [name, ...extra])).toThrow(); expect(existsSync(join(root, name))).toBe(false);
  }
  const outside = temp(); symlinkSync(outside, join(root, "linked"));
  expect(() => command(root, runInit, ["linked"])).toThrow("symlink"); expect(readdirSync(outside)).toEqual([]);
});

it("round-trips complete article/page content and exposes structured config and binary file reads", () => {
  const root = fixture(), original = readFileSync(join(root, "content/posts/alpha.md"), "utf8");
  expect(command(root, runPost, ["get", "alpha"]).data.source).toBe(original);
  const replacement = join(root, "replacement.md"); writeFileSync(replacement, "## Updated section\n\nThis is the complete replacement body.\n");
  command(root, runPost, ["update", "alpha", "--body-file", replacement]);
  expect(command(root, runPost, ["get", "alpha"]).data.body).toContain("complete replacement body");
  expect(command(root, runPage, ["get", "about"]).data.body).toEqual(expect.any(String));
  expect(command(root, runConfig, ["get", "site", "authors"]).data.value).toEqual(expect.arrayContaining([expect.objectContaining({ id: "ann" })]));
  command(root, runFile, ["import", "asset", "resources/notes.txt", "--from", replacement]);
  expect(command(root, runFile, ["get", "asset", "resources/notes.txt"]).data).toMatchObject({ encoding: "utf8", content: readFileSync(replacement, "utf8") });
  const binary = join(root, "source.pdf"), bytes = Buffer.from([37, 80, 68, 70, 0, 255]); writeFileSync(binary, bytes);
  command(root, runFile, ["import", "asset", "notes.pdf", "--from", binary]);
  expect(command(root, runFile, ["get", "asset", "notes.pdf"]).data).toMatchObject({ encoding: "base64", content: bytes.toString("base64"), bytes: bytes.length });
  expect(() => command(root, runPost, ["get", "alpha", "--title", "Ignored"])).toThrow("Unsupported");
});

it("creates normalized generated drafts with accurate overridden URLs and protects existing or escaping paths", () => {
  const root = fixture(), row = { slug: "original-term", term: "Useful term", definition: "An explanation of the term.", description: "A useful term and its meaning.", title: "Useful term", wordCount: 42, featured: false };
  const argv = ["page", "--template", "glossary", "--data", JSON.stringify(row), "--slug", "custom-term"];
  const result = command(root, runNew, argv), path = join(root, "content/generated/glossary/custom-term.json");
  expect(result.data.path).toContain("custom-term");
  expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ slug: "custom-term", draft: "true", wordCount: "42", featured: "false" });
  expect(command(root, runList, ["rows"]).data.rows).toContainEqual(expect.objectContaining({ slug: "glossary/custom-term", data: expect.objectContaining({ wordCount: "42" }) }));
  const before = readFileSync(path, "utf8"); expect(() => command(root, runNew, argv)).toThrow("already exists"); expect(readFileSync(path, "utf8")).toBe(before);
  expect(() => command(root, runNew, [...argv.slice(0, -1), "../../../escape"])).toThrow("--slug"); expect(existsSync(join(root, "escape.json"))).toBe(false);
  expect(() => command(root, runNew, ["post", "--title", "Injected\ndraft: false", "--slug", "unsafe"])).toThrow("single line");
  expect(() => command(root, runNew, ["post", "--title", "Useful article", "--author", "unknown"])).toThrow("configured");
  command(root, runNew, ["post", "--title", "Useful article", "--template", "how-to"]);
  expect(command(root, runPost, ["get", "useful-article"]).data.metadata).toEqual(expect.arrayContaining([{ key: "author", value: "ann" }, { key: "draft", value: "true" }, { key: "template", value: "how-to" }]));
});

it("validates replacement datasets before touching the working family source and fails gated generation honestly", () => {
  const root = fixture(), target = join(root, "content/data/glossary.json"); mkdirSync(join(root, "content/data"), { recursive: true });
  const good = [{ slug: "one", term: "One", definition: "The first term.", draft: true }]; writeFileSync(target, JSON.stringify(good));
  const malformed = join(root, "input.json"); writeFileSync(malformed, '[{"term":');
  expect(() => command(root, runGenerate, ["glossary", "--data", malformed])).toThrow(); expect(JSON.parse(readFileSync(target, "utf8"))).toEqual(good);
  writeFileSync(malformed, JSON.stringify([{ slug: "two", term: "Two", definition: "Short." }]));
  const dry = command(root, runGenerate, ["glossary", "--data", malformed, "--out", "-"]); expect(dry.ok).toBe(true); expect(JSON.parse(readFileSync(target, "utf8"))).toEqual(good);
  const saved = command(root, runGenerate, ["glossary", "--data", malformed]); expect(saved.ok).toBe(false); expect(saved.errors.length).toBeGreaterThan(0); expect(JSON.parse(readFileSync(target, "utf8"))[0].term).toBe("Two");
});

it("rejects unsupported mutation flags and source-directory build targets without changing authored files", async () => {
  const root = fixture();
  for (const [run, argv, file] of [
    [runCampaign, ["set", "guide", "--title", "Guide", "--href", "/guide", "--label", "Read", "--dry-run"], "growth.json"],
    [runImage, ["set", "figure", "--src", "/figure.svg", "--alt", "Figure", "--dry-run"], "images.json"],
    [runOptin, ["set", "--title", "Subscribe", "--dry-run"], "growth.json"],
  ] as const) {
    const path = join(root, file), before = existsSync(path) ? readFileSync(path, "utf8") : undefined;
    expect(() => command(root, run, [...argv])).toThrow("Unsupported"); expect(existsSync(path) ? readFileSync(path, "utf8") : undefined).toBe(before);
  }
  const original = readFileSync(join(root, "content/posts/alpha.md"), "utf8");
  for (const output of [root, join(root, "content"), join(root, "static/nested"), join(root, "authors")]) {
    const parsed = parseArgs(["--root", root, "--out", output]); await expect(runBuild([], parsed.flags, true)).rejects.toThrow("overwrite");
  }
  expect(readFileSync(join(root, "content/posts/alpha.md"), "utf8")).toBe(original);
});
