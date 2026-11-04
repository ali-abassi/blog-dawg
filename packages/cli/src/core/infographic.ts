import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import type { Font } from "fontkit";
import { escapeHtml } from "./util.js";
import { canonicalPath, pagePath, pageUrl, outputFile } from "./urls.js";
import type { BlogConfig, GateIssue, Post } from "./types.js";

export interface InfographicSpec {
  title: string;
  subtitle: string;
  items: { title: string; body: string }[];
  sources: string[];
  sourceDigest?: string;
}
export type InfographicFormat = "inline" | "pinterest" | "x";
export const INFOGRAPHIC_SIZES = { inline: [1200, 1400], pinterest: [1000, 1500], x: [1200, 675] } as const;
const fontFiles = ["NotoSans-Regular.ttf", "NotoSans-Bold.ttf"].map(name => fileURLToPath(new URL(`../assets/fonts/${name}`, import.meta.url)));
let bundledFonts: Font[] | null | undefined;
function rasterFont(svg: string): ConstructorParameters<typeof Resvg>[1] {
  // Checks render HTML/SVG only; load fontkit and font tables when exporting PNGs.
  try {
    if (bundledFonts === undefined) {
      const { openSync } = createRequire(import.meta.url)("fontkit") as typeof import("fontkit");
      bundledFonts = fontFiles.map(file => {
        const font = openSync(file);
        if (!("hasGlyphForCodePoint" in font)) throw new Error("Expected a bundled font, not a collection.");
        return font;
      });
    }
    if (bundledFonts === null) return undefined;
    const supported = [...svg].every(char => /\s/u.test(char) || bundledFonts!.every(font => font.hasGlyphForCodePoint(char.codePointAt(0)!)));
    return { font: { fontFiles, loadSystemFonts: !supported, defaultFontFamily: "Noto Sans", sansSerifFamily: "Noto Sans" } };
  } catch {
    // Preserve the previous renderer fallback if packaged fonts cannot be read.
    bundledFonts = null;
    return undefined;
  }
}
export function sourceDigest(post: Post): string { return createHash("sha256").update(post.source).digest("hex"); }
function textOnly(value: string): string {
  return value.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
}
function boundedText(value: unknown, key: string, maximum: number, empty = false): string {
  if (typeof value !== "string" || (!empty && value.trim() === "") || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw new Error(`Infographic ${key} must be ${empty ? "0" : "1"}–${maximum} characters.`);
  return value.trim();
}
function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Infographic data must contain JSON objects.");
  return value as Record<string, unknown>;
}
export function validateInfographic(value: unknown, post?: Post): InfographicSpec {
  const data = record(value);
  if (!Array.isArray(data.items) || data.items.length < 2 || data.items.length > 5) throw new Error("Infographic needs 2–5 useful items.");
  if (!Array.isArray(data.sources) || data.sources.length > 8) throw new Error("Infographic sources must be an array of at most 8 source URLs.");
  const sources = data.sources.map((source) => {
    const url = boundedText(source, "source URL", 500);
    if (!/^https?:\/\/[^\s<>]+$/.test(url)) throw new Error("Infographic sources must use http(s) URLs.");
    return url;
  });
  const spec: InfographicSpec = {
    title: boundedText(data.title, "title", 96), subtitle: boundedText(data.subtitle ?? "", "subtitle", 140, true),
    items: data.items.map((item) => { const row = record(item); return { title: boundedText(row.title, "item title", 70), body: boundedText(row.body ?? "", "item body", 150, true) }; }), sources,
  };
  if (data.sourceDigest !== undefined) {
    const digest = boundedText(data.sourceDigest, "sourceDigest", 64);
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error("Infographic sourceDigest must be a SHA-256 digest.");
    if (post && digest !== sourceDigest(post)) throw new Error(`Infographic for ${post.slug} is stale: source changed. Review its data and import it again.`);
    spec.sourceDigest = digest;
  }
  return spec;
}
function completeSentence(html: string): string {
  const sentences = textOnly(html).split(/(?<=[.!?])\s+(?=[A-Z0-9])/);
  return sentences.map((sentence) => sentence.trim()).find((sentence) => sentence.length > 15 && sentence.length <= 150) ?? "";
}
function shortHeading(title: string): string {
  if (title.length <= 70) return title;
  return title.split(/[:—–]/)[0]?.trim().slice(0, 70).replace(/\s+\S*$/, "") ?? "";
}
export function deriveInfographic(config: BlogConfig, post: Post): InfographicSpec {
  const sections = [...post.html.matchAll(/<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>([\s\S]*?)(?=<h[123]\b|$)/g)];
  const items = sections.map((section) => ({ title: shortHeading(textOnly(section[1] ?? "")), body: completeSentence(section[2] ?? "") })).filter((item) => item.body !== "").slice(0, 5);
  if (items.length < 2) {
    const paragraphs = [...post.html.matchAll(/<(?:p|li)\b[^>]*>([\s\S]*?)<\/(?:p|li)>/g)].flatMap((part) => textOnly(part[1] ?? "").split(/(?<=[.!?])\s+(?=[A-Z0-9])/)).filter((sentence) => sentence.length > 15 && sentence.length <= 150).slice(0, 8);
    for (const body of paragraphs) { if (items.length >= 5) break; if (!items.some((item) => item.body === body)) items.push({ title: "From the article", body }); }
  }
  if (items.length < 2) throw new Error(`Cannot derive a useful infographic for ${post.slug}; add two substantive sections or content/infographics/${post.slug}.json.`);
  const title = post.title.length <= 96 ? post.title : shortHeading(post.title);
  return validateInfographic({ title, subtitle: "Key ideas from the article", items, sources: [pageUrl(config, post.slug)], sourceDigest: sourceDigest(post) }, post);
}
function guardSlug(slug: string): void { if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error(`Invalid infographic post slug: ${slug}`); }
export function infographicSpecPath(root: string, post: Post): string { guardSlug(post.slug); return join(root, "content", "infographics", `${post.slug}.json`); }
export function loadInfographic(root: string, config: BlogConfig, post: Post): InfographicSpec {
  const file = infographicSpecPath(root, post);
  return existsSync(file) ? validateInfographic(JSON.parse(readFileSync(file, "utf8")), post) : deriveInfographic(config, post);
}

function wrap(value: string, width: number): string[] {
  const words = value.match(new RegExp(`.{1,${width}}(?:\\s|$)|.{1,${width}}`, "g")) ?? [];
  return words.map((word) => word.trim()).filter(Boolean);
}
function textLines(value: string, x: number, y: number, width: number, size: number, fill: string, weight = 400, maxPixels = width * size * 0.6): string {

  return wrap(value, width).map((line, i) => {
    const advance = [...line].reduce((sum, char) => sum + (/\s/.test(char) ? 0.32 : /[ilI.,'!:;|]/.test(char) ? 0.3 : /[MW@%]/.test(char) ? 0.95 : /[mw]/.test(char) ? 0.85 : char.charCodeAt(0) > 127 ? 1 : 0.6), 0) * size;
    const textLength = Math.min(maxPixels, advance);
    return `<text x="${x}" y="${y + i * size * 1.3}" font-size="${size}" font-weight="${weight}" fill="${escapeHtml(fill)}" textLength="${textLength}" lengthAdjust="spacingAndGlyphs">${escapeHtml(line)}</text>`;
  }).join("");
}
export function infographicSvg(config: BlogConfig, post: Post, spec: InfographicSpec, format: InfographicFormat): string {
  const [width, height] = INFOGRAPHIC_SIZES[format];
  const b = config.brand;
  const isX = format === "x";
  const inset = 64;
  const titleSize = isX ? 39 : 48;
  const titleWidth = isX ? 45 : format === "pinterest" ? 32 : 40;
  const titleRows = wrap(spec.title, titleWidth).length;
  const subtitleY = 155 + (titleRows - 1) * titleSize * 1.3;
  const contentY = Math.max(isX ? 290 : format === "pinterest" ? 370 : 300, subtitleY + (isX ? 100 : 120));
  const cols = isX ? 3 : 1;
  const cellW = (width - 2 * inset - (cols - 1) * 20) / cols;
  const rowH = isX ? 135 : (height - contentY - 110) / spec.items.length;
  const displayItems = isX ? spec.items.slice(0, 3) : spec.items;
  const cards = displayItems.map((item, index) => {
    const x = inset + (index % cols) * (cellW + 20), y = contentY + Math.floor(index / cols) * rowH;
    const headSize = isX ? 22 : format === "pinterest" ? 29 : 27;
    const bodySize = isX ? 17 : 22;
    const headingChars = isX ? 25 : format === "pinterest" ? 43 : 58;
    const bodyChars = isX ? 31 : format === "pinterest" ? 62 : 77;
    const headingRows = wrap(item.title, headingChars).length;
    return `<path d="M${x} ${y - 20}h${cellW}" stroke="${escapeHtml(b.hairline)}"/>`
      + textLines(String(index + 1).padStart(2, "0"), x, y + 12, 4, isX ? 15 : 18, b.accent, 600)
      + textLines(item.title, x + (isX ? 30 : 50), y + 12, headingChars, headSize, b.ink, 600, cellW - (isX ? 30 : 50))
      + textLines(item.body, x + (isX ? 30 : 50), y + 24 + headingRows * headSize * 1.3, bodyChars, bodySize, b.muted, 400, cellW - (isX ? 30 : 50));
  }).join("");
  const url = pageUrl(config, post.slug).replace(/^https?:\/\//, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(spec.title)}"><title>${escapeHtml(spec.title)}</title><desc>${escapeHtml(spec.items.map((item) => `${item.title}. ${item.body}`).join(" "))}</desc><rect width="${width}" height="${height}" fill="${escapeHtml(b.paper)}"/><g font-family="Noto Sans, DejaVu Sans, Arial, sans-serif">`
    + `<rect x="${inset}" y="54" width="40" height="5" rx="2" fill="${escapeHtml(b.accent)}"/>`
    + textLines(config.siteName.toUpperCase(), inset + 57, 62, 60, 16, b.muted, 600)
    + textLines(spec.title, inset, 145, titleWidth, titleSize, b.ink, 600, width - 2 * inset)
    + textLines(isX && spec.items.length > 3 ? "Selected ideas · Full infographic in the article" : spec.subtitle, inset, subtitleY + 48, isX ? 105 : 70, isX ? 18 : 22, b.muted, 400, width - 2 * inset)
    + cards + `<path d="M${inset} ${height - 75}h${width - 2 * inset}" stroke="${escapeHtml(b.hairline)}"/>`
    + textLines(url, inset, height - 39, Math.max(url.length, 1), 16, b.muted, 400, width - 2 * inset) + `</g></svg>`;
}
function asset(config: BlogConfig, post: Post, suffix: string): string { guardSlug(post.slug); return `${config.basePath}/infographics/${post.slug}-${suffix}`; }
export function infographicPaths(config: BlogConfig, posts: Post[]): string[] {
  if (config.article?.infographic === false) return [];
  return posts.filter((post) => !post.draft && !post.noindex).flatMap((post) => ["inline.svg", "pinterest.svg", "pinterest.png", "x.svg", "x.png", "caption.txt"].map((suffix) => asset(config, post, suffix)));
}
export function renderInfographic(root: string, config: BlogConfig, post: Post): string {
  if (post.draft || post.noindex || config.article?.infographic === false) return "";
  const spec = loadInfographic(root, config, post);
  const e = escapeHtml;
  const rows = spec.items.map((item, i) => `<li><span class="bk-infographic-number" aria-hidden="true">${String(i + 1).padStart(2, "0")}</span><div><strong>${e(item.title)}</strong><p>${e(item.body)}</p></div></li>`).join("");

  return `<figure id="bk-visual-${e(post.slug)}" class="bk-infographic" aria-label="Visual summary"><div class="bk-infographic-canvas"><p class="bk-infographic-kicker">${e(config.siteName)} · At a glance</p><h2>${e(spec.title)}</h2><p class="bk-infographic-subtitle">${e(spec.subtitle)}</p><ol>${rows}</ol><p class="bk-infographic-source">From this article · ${e(config.siteName)}</p></div><figcaption>An original visual summary of this article.<div>Save the infographic: <a href="${e(asset(config, post, "inline.svg"))}" download>Full-size SVG</a> · <a href="${e(asset(config, post, "pinterest.png"))}" download>Pinterest PNG</a> · <a href="${e(asset(config, post, "x.png"))}" download>X PNG</a> · <a href="${e(asset(config, post, "caption.txt"))}" download>Caption + source links</a></div></figcaption></figure>`;
}
export function writeInfographics(root: string, config: BlogConfig, posts: Post[], outDir: string): string[] {
  const written: string[] = [];
  if (config.article?.infographic === false) return written;
  for (const post of posts.filter((item) => !item.draft && !item.noindex)) {
    const spec = loadInfographic(root, config, post);
    for (const format of ["inline", "pinterest", "x"] as const) {
      const svg = infographicSvg(config, post, spec, format);
      const path = outputFile(outDir, asset(config, post, `${format}.svg`));
      mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, svg); written.push(path);
      if (format !== "inline") { const pngPath = path.replace(/\.svg$/, ".png"); writeFileSync(pngPath, new Resvg(svg, rasterFont(svg)).render().asPng()); written.push(pngPath); }
    }
    const caption = outputFile(outDir, asset(config, post, "caption.txt"));
    writeFileSync(caption, `${spec.title}\n\n${spec.items.map((item) => `${item.title}: ${item.body}`).join("\n")}\n\nRead the article: ${pageUrl(config, post.slug)}\nSources:\n${spec.sources.join("\n")}\n\nVisual derived from article content; verify before sharing.\n`); written.push(caption);
  }
  return written;
}

export function infographicIssues(root: string, config: BlogConfig, posts: Post[]): GateIssue[] {
  const issues: GateIssue[] = [];
  if (config.article?.infographic === false) return issues;
  for (const post of posts.filter((item) => !item.draft && !item.noindex)) {
    try { loadInfographic(root, config, post); }
    catch (error) { issues.push({ code: "INFOGRAPHIC-DATA", path: canonicalPath(config, pagePath(config, post.slug)), message: error instanceof Error ? error.message : "Infographic data could not be read. Review the article and its infographic specification." }); }
  }
  return issues;
}
