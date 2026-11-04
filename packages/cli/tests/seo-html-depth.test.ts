import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { seoElements, seoHtml, seoReadableElements, seoText } from "../src/core/seo-html.js";

it("reads deeply nested content without overflowing and preserves document order", () => {
  const html = `<main><h1>Title</h1>${"<div>".repeat(3000)}<p>Useful &amp; clear</p>${"</div>".repeat(3000)}<p>After</p></main>`;
  const tree = seoHtml(html), all = seoElements(tree), visible = seoReadableElements(tree);
  expect(all).toHaveLength(3004); expect(visible).toHaveLength(3004);
  expect(all.slice(0, 3).map(node => node.tag)).toEqual(["main", "h1", "div"]);
  expect(all.slice(-2).map(node => node.tag)).toEqual(["p", "p"]);
  expect(seoText(tree)).toBe("Title Useful & clear After");
});

it("omits hidden, excluded, and snippet-protected branches without changing visible text", () => {
  const tree = seoHtml('<main><p>Before <strong>bold &amp; plain</strong></p><div hidden><p>Hidden</p></div><section data-nosnippet>Visible only</section><aside class="skip">Excluded</aside><p>After<br>more</p></main>');
  expect(seoText(tree)).toBe("Before bold & plain Visible only Excluded After more");
  expect(seoText(tree, { snippet: true, omitClasses: new Set(["skip"]) })).toBe("Before bold & plain After more");
  expect(seoReadableElements(tree).filter(node => node.tag === "p")).toHaveLength(2);
});


it("builds a deeply nested article with matching readable HTML and Markdown through the CLI", () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-deep-article-"));
  try {
    cpSync(resolve("tests/fixtures/site"), root, { recursive: true });
    const posts = join(root, "content/posts");
    for (const name of readdirSync(posts)) utimesSync(join(posts, name), new Date("2020-01-01"), new Date("2020-01-01"));
    const post = join(posts, "alpha.md"), value = "A nested observation.";
    writeFileSync(post, `${readFileSync(post, "utf8")}\n\n${"<div>".repeat(3000)}${value}${"</div>".repeat(3000)}\n`);
    utimesSync(post, new Date("2020-01-01"), new Date("2020-01-01"));
    const out = join(root, "out"), result = spawnSync(process.execPath, [resolve("dist/cli.js"), "build", "--root", root, "--out", out, "--json"], { encoding: "utf8", timeout: 30000 });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(readFileSync(join(out, "blog/alpha/index.html"), "utf8")).toContain(value);
    expect(readFileSync(join(out, "blog/alpha.md"), "utf8")).toContain(value);
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 45000);
