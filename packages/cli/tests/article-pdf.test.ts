import { expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { articlePdf, articlePdfPath, articleReadingBlocks, writeArticlePdfs } from "../src/core/article-pdf.js";
import { extraPaths, themeAssetIssues } from "../src/core/emit.js";
import { loadSite } from "../src/core/site.js";
import { runBuild } from "../src/commands/build.js";

const fixture = new URL("./fixtures/site", import.meta.url).pathname;

it("creates a parseable multipage reading PDF with Unicode title, article text and source attribution", async () => {
  const site = loadSite(fixture), post = { ...site.posts.find(post => post.slug === "alpha")! };
  post.title = "Café, Αθήνα, Москва — a reading guide";
  post.canonicalUrl = "https://original.example.test/reading-guide/";
  post.source = `## Start with a clear question\n\nCafé owners in Αθήνα and Москва can follow the same editorial process. Keep the author’s evidence visible and the reader’s next step clear.\n\n${"A useful article gives the reader practical evidence, explains the limitations, and makes each next action easy to follow. ".repeat(400)}\n\n::: cta\n:::\n\n<div><h2>Authored HTML heading</h2><p>This paragraph remains in the reading copy.</p><form><label>Private form copy</label></form><nav>Navigation copy</nav><script>hidden script copy</script></div>\n\n## Final checkpoint\n\nThis is the final paragraph after the long article.`;
  const blocks = articleReadingBlocks(post).map(block => block.text).join("\n");
  expect(blocks).toContain("Café owners in Αθήνα and Москва");
  expect(blocks).toContain("Authored HTML heading");
  expect(blocks).toContain("This paragraph remains");
  expect(blocks).not.toMatch(/Private form|Navigation copy|hidden script|Try Fixture|bkcomponent/);
  const bytes = await articlePdf(site.config, post);
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  const parsed = await PDFDocument.load(bytes);
  expect(parsed.getTitle()).toBe(post.title);
  expect(parsed.getAuthor()).toBe("Ann");
  expect(parsed.getPageCount()).toBeGreaterThan(2);
  expect(bytes.toString("latin1")).toContain("https://original.example.test/reading-guide/");
  expect(bytes.toString("latin1")).toContain("/FontFile2");
  expect(bytes.toString("latin1")).toContain("/ToUnicode");
  const short = await PDFDocument.load(await articlePdf(site.config, { ...post, source: "## A short reading copy\n\nCafé owners in Αθήνα and Москва can read this single page offline." }));
  expect(short.getPageCount()).toBe(1);
}, 30000);

it("emits retained article PDFs, prevents static collisions and removes only unchanged owned stale downloads", async () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-pdf-")), out = join(root, "output");
  try {
    cpSync(fixture, root, { recursive: true });
    const site = loadSite(root), alpha = site.posts.find(post => post.slug === "alpha")!, beta = site.posts.find(post => post.slug === "beta")!;
    const privatePost = { ...alpha, slug: "private-post", draft: true }, noindexPost = { ...alpha, slug: "staff-only", noindex: true };
    expect(articlePdfPath(site.config, alpha.slug)).toBe("/blog/downloads/alpha.pdf");
    expect(() => articlePdfPath(site.config, "../outside")).toThrow("Invalid");
    expect(extraPaths(site).has("/blog/downloads/alpha.pdf")).toBe(true);
    await writeArticlePdfs(root, site.config, [alpha, beta, privatePost, noindexPost], out);
    const alphaFile = join(out, "blog/downloads/alpha.pdf"), betaFile = join(out, "blog/downloads/beta.pdf");
    expect((await PDFDocument.load(readFileSync(alphaFile))).getTitle()).toBe(alpha.title);
    expect(existsSync(join(out, "blog/downloads/private-post.pdf"))).toBe(false);
    expect(existsSync(join(out, "blog/downloads/staff-only.pdf"))).toBe(false);
    const ownerFile = join(out, "blog/downloads/owner-guide.pdf"); writeFileSync(ownerFile, "owner's document");
    await writeArticlePdfs(root, site.config, [alpha], out);
    expect(existsSync(betaFile)).toBe(false);
    expect(readFileSync(ownerFile, "utf8")).toBe("owner's document");
    site.config.article!.downloadPdf = false;
    await writeArticlePdfs(root, site.config, [alpha], out);
    expect(existsSync(alphaFile)).toBe(false);
    expect(extraPaths(site).has("/blog/downloads/alpha.pdf")).toBe(false);
    site.config.article!.downloadPdf = true;
    await writeArticlePdfs(root, site.config, [alpha], out);
    writeFileSync(alphaFile, "owner modified this previously generated PDF");
    await writeArticlePdfs(root, site.config, [], out);
    expect(readFileSync(alphaFile, "utf8")).toContain("owner modified");

    mkdirSync(join(root, "static/downloads"), { recursive: true });
    writeFileSync(join(root, "static/downloads/alpha.pdf"), "owner asset");
    expect(themeAssetIssues(site)).toContainEqual(expect.objectContaining({ code: "theme-asset", path: "static/downloads/alpha.pdf" }));
    const refused = join(root, "refused");
    const result = await runBuild([], { values: new Map([["root", root], ["out", refused]]), bools: new Set() }, true);
    expect(result.ok).toBe(false); expect(existsSync(refused)).toBe(false);
    expect(readFileSync(join(root, "static/downloads/alpha.pdf"), "utf8")).toBe("owner asset");
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 30000);


it("renders long unbroken code into a readable PDF without dropping text", async () => {
  const site = loadSite(fixture), original = site.posts.find(post => post.slug === "alpha")!;
  const sample = "`a".repeat(20000), post = { ...original, source: `Before marker.\n\n<pre><code>${sample}</code></pre>\n\nAfter marker.` };
  const pdf = await articlePdf(site.config, post), parsed = await PDFDocument.load(pdf);
  expect(parsed.getPageCount()).toBeGreaterThan(1);
  const extracted = spawnSync("pdftotext", ["-layout", "-", "-"], { input: pdf, encoding: "utf8" });
  if (extracted.error && (extracted.error as NodeJS.ErrnoException).code === "ENOENT") return;
  expect(extracted.status, extracted.stderr).toBe(0);
  expect(extracted.stdout).toContain("Before marker.");
  expect(extracted.stdout).toContain("After marker.");
  const body = extracted.stdout.split("Before marker.")[1]!.split("After marker.")[0]!;
  expect(body.replace(/[^`a]/g, "")).toBe(sample);
}, 15000);

it("wraps long Unicode runs without splitting or dropping combined characters", async () => {
  const site = loadSite(fixture), original = site.posts.find(post => post.slug === "alpha")!;
  const sample = `${"Ж".repeat(10000)} ${"q\u0301".repeat(300)}`;
  const post = { ...original, source: `Before marker.\n\n<pre><code>${sample}</code></pre>\n\nAfter marker.` };
  const pdf = await articlePdf(site.config, post);
  expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(1);
  const extracted = spawnSync("pdftotext", ["-layout", "-", "-"], { input: pdf, encoding: "utf8" });
  if (extracted.error && (extracted.error as NodeJS.ErrnoException).code === "ENOENT") return;
  expect(extracted.status, extracted.stderr).toBe(0);
  const body = extracted.stdout.split("Before marker.")[1]!.split("After marker.")[0]!;
  expect(body.replace(/[^Жq\u0301]/gu, "")).toBe(sample.replace(/\s/g, ""));
}, 15000);

it("omits hidden HTML from PDF reading text, including branches spanning Markdown blocks", () => {
  const site = loadSite(fixture), original = site.posts.find(post => post.slug === "alpha")!;
  const post = { ...original, source: 'Visible <span hidden>INLINE SECRET</span> text. [Source](https://example.test/source)\n\n<div><p>Public</p><div style="display:none">BLOCK SECRET</div><p>Done.</p></div>\n\n<div hidden>\n\nMULTIBLOCK SECRET\n\n</div>\n\nAfter.' };
  const text = articleReadingBlocks(post).map(block => block.text).join("\n");
  expect(text).toContain("Visible text.");
  expect(text).toContain("Source (https://example.test/source)");
  expect(text).toContain("Public");
  expect(text).toContain("After.");
  expect(text).not.toMatch(/INLINE SECRET|BLOCK SECRET|MULTIBLOCK SECRET/);
});

it("preserves visible prose after nested hidden branches and keeps literal code samples", async () => {
  const site = loadSite(fixture), original = site.posts.find(post => post.slug === "alpha")!;
  const post = { ...original, source: 'Before.\n\n<div aria-hidden="true">\n\n<div>\n\nPRIVATE WORDS\n\n</div>\n\n</div>\n\nVisible after.\n\n```html\n<div hidden>Literal example</div>\n```' };
  const blocks = articleReadingBlocks(post).map(block => block.text).join("\n");
  expect(blocks).toContain("Visible after.");
  expect(blocks).toContain("<div hidden>Literal example</div>");
  expect(blocks).not.toContain("PRIVATE WORDS");
  const extracted = spawnSync("pdftotext", ["-layout", "-", "-"], { input: await articlePdf(site.config, post), encoding: "utf8" });
  if (extracted.error && (extracted.error as NodeJS.ErrnoException).code === "ENOENT") return;
  expect(extracted.status, extracted.stderr).toBe(0);
  expect(extracted.stdout).toContain("Visible after.");
  expect(extracted.stdout).toContain("Literal example");
  expect(extracted.stdout).not.toContain("PRIVATE WORDS");
});
