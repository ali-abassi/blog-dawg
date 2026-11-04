import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { Resvg } from "@resvg/resvg-js";
import { deriveInfographic, infographicIssues, infographicPaths, infographicSvg, loadInfographic, renderInfographic, sourceDigest, validateInfographic, writeInfographics } from "../src/core/infographic.js";
import { SEO_RULES_VERSION, seoReport } from "../src/core/seo.js";
import { loadSite } from "../src/core/site.js";
import { makeConfig, makePost } from "./helpers.js";
const dirs: string[] = [];
function temporary(): string { const dir = mkdtempSync(join(tmpdir(), "blogdawg-infographic-")); dirs.push(dir); return dir; }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { force: true, recursive: true }); });
const post = () => makePost({ title: "A useful publishing checklist", html: "<h2>Choose a source</h2><p>Find the primary research before drafting the article.</p><h2>Check every claim</h2><p>Confirm each statistic against the original source.</p><h2>Publish the article</h2><p>Read the preview and review its source links before publishing.</p>", source: "The original source markdown." });

it("derives factual source summaries and exports distinct PNG compositions with expected dimensions", () => {
  const root = temporary(), config = makeConfig(), article = post();
  const spec = deriveInfographic(config, article);
  expect(spec.items[0]).toEqual({ title: "Choose a source", body: "Find the primary research before drafting the article." });
  expect(spec.sources).toEqual(["https://demo.test/blog/hello/"]);
  const files = writeInfographics(root, config, [article], join(root, "dist"));
  expect(files).toHaveLength(6);
  for (const [format, width, height] of [["pinterest", 1000, 1500], ["x", 1200, 675]] as const) {
    const png = readFileSync(join(root, "dist", "blog", "infographics", `hello-${format}.png`));
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(width); expect(png.readUInt32BE(20)).toBe(height);
  }
  const caption = readFileSync(join(root, "dist/blog/infographics/hello-caption.txt"), "utf8");
  expect(caption).toContain("Find the primary research"); expect(caption).toContain("https://demo.test/blog/hello/");
  const figure = renderInfographic(root, config, article);
  expect(figure).toContain('class="bk-infographic-canvas"'); expect(figure).toContain("Pinterest PNG");
  expect(figure).toContain("Find the primary research before drafting the article.");
  expect(infographicPaths(config, [article, makePost({ slug: "draft", draft: true })])).toHaveLength(6);
});
it("validates specs, refuses stale revisions, and escapes malicious text instead of executing it", () => {
  const root = temporary(), article = post(), config = makeConfig();
  const spec = deriveInfographic(config, article);
  expect(() => validateInfographic({ ...spec, items: [] })).toThrow("2–5");
  expect(() => validateInfographic({ ...spec, sources: ["javascript:alert(1)"] })).toThrow("http(s)");
  expect(() => validateInfographic({ ...spec, title: "x".repeat(97) })).toThrow("96");
  const malicious = { ...spec, title: '<script>alert("no")</script>' };
  const svg = infographicSvg(config, article, validateInfographic(malicious), "inline");
  expect(svg).not.toContain("<script>"); expect(svg).toContain("&lt;script&gt;");
  const dir = join(root, "content/infographics"); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "hello.json"), JSON.stringify({ ...spec, sourceDigest: sourceDigest(article) }));
  expect(loadInfographic(root, config, article).title).toBe(spec.title);
  expect(() => loadInfographic(root, config, { ...article, source: "Edited article" })).toThrow("stale");
});
it("distinguishes measured green, actionable amber, publishing red, and unmeasured live signals", () => {
  const site = loadSite(new URL("./fixtures/site", import.meta.url).pathname);
  site.posts = [post()];
  const report = { errors: [{ code: "THIN", path: "/blog/hello/", message: "Too little original content." }], warnings: [] };
  const seo = seoReport(site, report, new Map([["/blog/hello/", '<link rel="canonical" href="https://demo.test/blog/hello/"><script type="application/ld+json">{"@type":"BlogPosting"}</script>']]));
  expect(SEO_RULES_VERSION).toMatch(/^2026-10-24/);
  expect(seo.summaries.find((item) => item.path === "/blog/hello/")?.status).toBe("red");
  expect(seo.checks.find((item) => item.check === "Descriptive title")?.status).toBe("green");
  expect(seo.checks.find((item) => item.check === "Source links")?.status).toBe("amber");
  expect(seo.checks.find((item) => item.check === "THIN")?.fix).toContain("not a Google ranking requirement");
  expect(seo.checks.find((item) => item.check === "Core Web Vitals")?.status).toBe("unknown");
});

it("reports bad infographic data as a publishing issue without throwing from validation", () => {
  const root = temporary(), article = post(), config = makeConfig();
  const dir = join(root, "content/infographics"); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "hello.json"), "{bad json");
  const issues = infographicIssues(root, config, [article]);
  expect(issues).toHaveLength(1);
  expect(issues[0]?.code).toBe("INFOGRAPHIC-DATA");
  expect(issues[0]?.path).toBe("/blog/hello/");
  expect(infographicIssues(root, config, [{ ...article, draft: true }])).toEqual([]);
});
it("preserves all approved copy in complete inline and Pinterest exports without ellipsis truncation", () => {
  const config = makeConfig(), article = post();
  const spec = validateInfographic({ title: "A source-grounded guide", subtitle: "A practical set of steps", items: [1, 2, 3, 4, 5].map((index) => ({ title: `Read source number ${index} carefully`, body: "Keep the original statement and its context together. Confirm that the source supports the claim before publishing the article." })), sources: ["https://example.test/source"] });
  for (const format of ["inline", "pinterest"] as const) {
    const svg = infographicSvg(config, article, spec, format);
    expect(svg).not.toContain("…");
    expect(svg).toContain("Read source number 5 carefully");
    expect(svg).toContain("publishing the article.");
  }
});

it("keeps the maximum accepted wide-glyph copy inside every export canvas", () => {
  const config = makeConfig(), article = post();
  const spec = validateInfographic({ title: "W".repeat(96), subtitle: "W".repeat(140), items: Array.from({ length: 5 }, () => ({ title: "W".repeat(70), body: "W".repeat(150) })), sources: [] });
  for (const [format, width, height] of [["inline", 1200, 1400], ["pinterest", 1000, 1500], ["x", 1200, 675]] as const) {
    const svg = infographicSvg(config, article, spec, format);
    const box = new Resvg(svg).getBBox();
    expect(box).toBeDefined();
    expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    expect(box!.y + box!.height).toBeLessThanOrEqual(height);
    for (const line of svg.matchAll(/<text x="([\d.]+)"[^>]+textLength="([\d.]+)"/g)) expect(Number(line[1]) + Number(line[2])).toBeLessThanOrEqual(width - 63);
    expect(svg).not.toContain("…");
  }
});
