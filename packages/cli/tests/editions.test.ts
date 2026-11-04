import { afterEach, expect, it } from "vitest";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runBuild } from "../src/commands/build.js";
import { runCheck } from "../src/commands/check.js";
import { runTheme } from "../src/commands/theme.js";
import { parseArgs } from "../src/commands/shared.js";
import { loadConfig } from "../src/core/config.js";
import { renderBody } from "../src/core/markdown.js";
import { articleBody, articleContents } from "../src/core/article.js";
import { imageSize } from "../src/core/cover.js";

const temporary: string[] = [];
afterEach(() => { for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true }); });
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-editions-")); temporary.push(root);
  cpSync(new URL("./fixtures/site", import.meta.url), root, { recursive: true });
  return root;
}
it("selects all four themes without losing centrally configured brand values", async () => {
  const root = fixture();
  const configFile = join(root, "blog.config.json");
  const raw = JSON.parse(readFileSync(configFile, "utf8"));
  raw.brand = { ...raw.brand, accent: "#b04232" };
  writeFileSync(configFile, JSON.stringify(raw));
  const original = loadConfig(root).brand;
  for (const name of ["editorial", "studio", "guide", "ledger"]) {
    const { flags } = parseArgs(["--root", root]);
    await runTheme(["use", name], flags, true);
    expect(loadConfig(root).theme).toBe(name);
    expect(loadConfig(root).brand.accent).toBe(original.accent);
    expect(loadConfig(root).brand.logo).toBe(original.logo);
  }
  const before = readFileSync(join(root, "blog.config.json"), "utf8");
  await expect(runTheme(["use", "typo"], parseArgs(["--root", root]).flags, true)).rejects.toThrow("Unknown theme");
  expect(readFileSync(join(root, "blog.config.json"), "utf8")).toBe(before);
});
it("rejects invalid global campaign configuration before emitting a build or crashing check", async () => {
  const root = fixture(), out = join(root, "dist");
  writeFileSync(join(root, "growth.json"), "{invalid");
  const { flags } = parseArgs(["--root", root, "--out", out]);
  const built = await runBuild([], flags, true);
  expect(built.ok).toBe(false);
  expect(built.errors[0]?.code).toBe("growth-config");
  expect(existsSync(out)).toBe(false);
  const checked = runCheck([], parseArgs(["--root", root]).flags, true);
  expect(checked.ok).toBe(false);
  expect(checked.errors[0]?.message).toContain("parse");
});
it("keeps repeated section links distinct and inserts campaigns outside paragraphs and tables", () => {
  const html = renderBody("Opening paragraph.\n\n## Review\n\nFirst section.\n\n| Item | Value |\n| --- | --- |\n| A | B |\n\n## Review\n\nSecond section.", "fixture", "");
  const contents = articleContents(html);
  expect(contents).toContain('href="#review"');
  expect(contents).toContain('href="#review-2"');
  const body = articleBody(html, "AFTER_INTRO", "MIDDLE");
  expect(body).toContain('</p>\nAFTER_INTRO<h2 id="review">');
  expect(body).toContain('MIDDLE<h2 id="review-2">');
  expect(body).not.toMatch(/<table[^>]*>[\s\S]*MIDDLE[\s\S]*<\/table>/);
});
it("reserves the actual SVG cover dimensions rather than a fallback aspect ratio", () => {
  expect(imageSize(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675"></svg>'))).toEqual({ width: 1200, height: 675 });
});

it("keeps historical articles published when rebuilding a theme preview on a later day", async () => {
  const root = fixture(), out = join(root, "dist-preview");
  for (const slug of ["alpha", "beta"]) {
    const changed = new Date("2026-01-03T00:00:00Z");
    utimesSync(join(root, "content", "posts", `${slug}.md`), changed, changed);
  }
  const before = readFileSync(join(root, "content/posts/alpha.md"), "utf8");
  const result = await runTheme(["preview"], parseArgs(["--root", root, "--out", out]).flags, true);
  expect(result.data.themes).toEqual(["editorial", "studio", "guide"]);
  expect(result.errors.filter(item => item.code === "STALE-DATE")).toEqual([]);
  for (const theme of ["blog", "editorial", "studio", "guide"]) {
    expect(existsSync(join(out, `${theme}/alpha/index.html`))).toBe(true);
    expect(readFileSync(join(out, `${theme}/alpha/index.html`), "utf8")).toContain(`href="/${theme}/category/news/"`);
  }
  const gallery = readFileSync(join(out, "index.html"), "utf8");
  expect(gallery).toContain('href="/guide/"');
  expect(gallery).toMatch(/class="theme guide"[^>]*>[\s\S]*?Good advice,<br>one step at a time\./);
  expect(gallery).not.toContain('href="/ledger/"');
  expect(readFileSync(join(root, "content/posts/alpha.md"), "utf8")).toBe(before);
});
