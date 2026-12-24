import type { Font } from "fontkit";
import { marked, type Token, type Tokens } from "marked";
import { decodeHTML } from "entities";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { liftBlocks, parseCsv } from "./components.js";
import { postUrl } from "./pagebits.js";
import { seoConcealed, seoElements, seoHtml, type SeoElement } from "./seo-html.js";
import { outputFile } from "./urls.js";
import type { BlogConfig, Post } from "./types.js";
import { stateDir } from "./state.js";

const regularFont = fileURLToPath(new URL("../assets/fonts/NotoSans-Regular.ttf", import.meta.url));
const boldFont = fileURLToPath(new URL("../assets/fonts/NotoSans-Bold.ttf", import.meta.url));
let fontCoverage: Font | undefined;
interface ReadingBlock { kind: "heading" | "paragraph" | "code"; text: string; level?: number }

export function articlePdfPath(config: BlogConfig, slug: string): string {
  if (!/^[a-z0-9-]+$/.test(slug)) throw new Error(`Invalid article PDF slug: ${slug}`);
  return `${config.basePath}/downloads/${slug}.pdf`;
}

function readingHtml(source: string, inline = false): string {
  const pending: (SeoElement | string | { close: string })[] = [seoHtml(source)];
  let result = "";
  while (pending.length) {
    const item = pending.pop()!;
    if (typeof item === "string") { result += decodeHTML(item); continue; }
    if ("close" in item) { result += item.close; continue; }
    if (seoConcealed(item) || ["form", "nav", "iframe", "input", "button", "select"].includes(item.tag)) continue;
    if (inline && item.tag === "img") { result += `Figure: ${item.attributes.get("alt") ?? ""}`; continue; }
    const href = inline && item.tag === "a" ? item.attributes.get("href") ?? "" : "";
    const close = /^https?:\/\//i.test(href) ? ` (${href})` : /^(?:br|p|div|h[1-6]|li|blockquote|tr|section)$/.test(item.tag) ? "\n" : "";
    if (close) pending.push({ close });
    for (let index = item.children.length - 1; index >= 0; index--) pending.push(item.children[index]!);
  }
  return result.replace(/[\t ]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function inlineText(source: string): string {
  return readingHtml(marked.parseInline(source, { async: false }) as string, true);
}

function htmlReadingText(html: string): string { return readingHtml(html); }

function readingSource(post: Post): string {
  const lifted = liftBlocks(post.source, `PDF ${post.slug}`);
  return lifted.body.replace(/bkcomponent(\d+)qz/g, (_, index: string) => {
    const block = lifted.blocks[Number(index) - 1];
    if (!block || block.kind === "cta") return "";
    const args = block.args.split("|").map(part => part.trim());
    if (block.kind === "figure") return `Figure: ${args.slice(1).filter(part => part && part !== "decorative" && !/^\d+x\d+$/.test(part)).join(". ")}`;
    if (block.kind === "table") return `${block.args}\n\n${parseCsv(block.body).map(row => row.join(" · ")).join("\n\n")}`;
    if (block.kind === "example") return `### ${args[0] ?? "Example"}\n\n${args[1] ?? ""}\n\n${block.body}`;
    return block.body;
  });
}

export function articleReadingBlocks(post: Post): ReadingBlock[] {
  const blocks: ReadingBlock[] = [];
  const open: { tag: string; raw: string; hidden: boolean }[] = [];
  const voidTags = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
  function trackHtml(html: string): void {
    const tags = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<\/?([a-z][\w:-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
    for (let match = tags.exec(html); match; match = tags.exec(html)) {
      const tag = match[1]?.toLowerCase(); if (!tag) continue;
      if (match[0].startsWith("</")) {
        let index = open.length - 1; while (index >= 0 && open[index]!.tag !== tag) index--;
        if (index >= 0) open.length = index;
      } else if (["script", "style", "textarea"].includes(tag)) {
        const close = new RegExp(`<\\/${tag}\\s*>`, "gi"); close.lastIndex = tags.lastIndex;
        const ending = close.exec(html);
        if (!ending) open.push({ tag, raw: match[0], hidden: true });
        tags.lastIndex = ending ? close.lastIndex : html.length;
      } else if (!voidTags.has(tag)) {
        const node = seoElements(seoHtml(match[0]))[0]!;
        open.push({ tag, raw: match[0], hidden: seoConcealed(node) || ["form", "nav", "iframe", "button", "select"].includes(tag) });
      }
    }
  }
  function visit(tokens: Token[], prefix = ""): void {
    for (const token of tokens) {
      if (token.type === "html") {
        const text = htmlReadingText(open.map(item => item.raw).join("") + token.text);
        if (text) blocks.push({ kind: "paragraph", text });
        trackHtml(token.text);
        continue;
      }
      if (open.some(item => item.hidden)) continue;
      if (token.type === "heading") blocks.push({ kind: "heading", text: inlineText(token.text), level: token.depth });
      else if (token.type === "paragraph" || token.type === "text") blocks.push({ kind: "paragraph", text: prefix + inlineText(token.text) });
      else if (token.type === "code") blocks.push({ kind: "code", text: token.text });
      else if (token.type === "blockquote") visit(token.tokens ?? []);
      else if (token.type === "list") {
        const list = token as Tokens.List;
        list.items.forEach((item, i) => visit(item.tokens, list.ordered ? `${Number(list.start) + i}. ` : "• "));
      } else if (token.type === "table") {
        const table = token as Tokens.Table;
        const headings = table.header.map(cell => inlineText(cell.text));
        for (const row of table.rows) blocks.push({ kind: "paragraph", text: row.map((cell, i) => `${headings[i] ?? ""}: ${inlineText(cell.text)}`).join(" · ") });
      }
    }
  }
  visit(marked.lexer(readingSource(post)));
  return blocks.filter(block => block.text.trim() !== "");
}

function wrapLongText(value: string): string {
  return value.replace(/\S{256,}/gu, run => {
    const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(run);
    let result = "", count = 0;
    for (const { segment } of segments) {
      if (count && count % 64 === 0) result += "\n";
      result += segment; count++;
    }
    return result;
  });
}

export async function articlePdf(config: BlogConfig, post: Post): Promise<Buffer> {
  // Most commands never write a PDF, so the PDF and font libraries load here, not at start-up.
  const [{ default: PDFDocument }, { openSync }] = await Promise.all([import("pdfkit"), import("fontkit")]);
  fontCoverage ??= openSync(regularFont) as Font;
  const unsupported = new Set<string>();
  function text(value: string): string {
    return [...value.normalize("NFC").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")].map(char => {
      const code = char.codePointAt(0)!;
      if (/\s/.test(char) || fontCoverage!.hasGlyphForCodePoint(code)) return char;
      const label = `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
      unsupported.add(label);
      return `[${label}]`;
    }).join("");
  }
  const names = post.authors.map(id => config.authors.find(author => author.id === id)?.name).filter(Boolean).join(", ") || config.siteName;
  const source = post.canonicalUrl || postUrl(config, post);
  const doc = new PDFDocument({ size: "A4", margins: { top: 58, bottom: 62, left: 60, right: 60 }, bufferPages: true,
    info: { Title: post.title, Author: names, Subject: post.description, Creator: "Blog Dawg article download", CreationDate: new Date(`${post.date}T00:00:00Z`), ModDate: new Date(`${post.updated || post.date}T00:00:00Z`) } });
  const chunks: Buffer[] = [];
  const completed = new Promise<Buffer>((done, reject) => { doc.on("data", chunk => chunks.push(Buffer.from(chunk))); doc.once("end", () => done(Buffer.concat(chunks))); doc.once("error", reject); });
  doc.registerFont("Article", regularFont).registerFont("ArticleBold", boldFont);
  const width = doc.page.width - 120;
  doc.font("Article").fontSize(10).fillColor("#626c64").text(text(config.siteName), { width });
  doc.moveDown(1.4).font("ArticleBold").fontSize(27).fillColor("#28332d").text(text(post.title), { width, lineGap: 3 });
  doc.moveDown(0.7).font("Article").fontSize(10).fillColor("#626c64").text(text(`${names} · Published ${post.date}${post.updated !== post.date ? ` · Updated ${post.updated}` : ""}`), { width });
  doc.moveDown(0.4).fontSize(8).fillColor("#256f9d").text(text(source), { width, link: source, lineGap: 2 });
  doc.moveDown(1).fontSize(12).fillColor("#414b45").text(text(post.description), { width, lineGap: 4 });
  doc.moveDown(1.4);
  for (const block of articleReadingBlocks(post)) {
    const heading = block.kind === "heading";
    if (heading && doc.y > doc.page.height - 145) doc.addPage();
    if (heading) doc.moveDown(0.55);
    doc.font(heading ? "ArticleBold" : "Article").fontSize(heading ? (block.level === 1 || block.level === 2 ? 17 : 13) : block.kind === "code" ? 9 : 11)
      .fillColor("#28332d").text(wrapLongText(text(block.text)), { width, lineGap: heading ? 3 : 4 });
    doc.moveDown(heading ? 0.55 : 0.85);
  }
  if (unsupported.size) doc.moveDown(1).font("Article").fillColor("#626c64").fontSize(8).text("Characters outside this edition's embedded font are preserved as [U+...] Unicode labels. The original text is available at the article URL on the first page.", { width, lineGap: 3 });
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font("Article").fontSize(8).fillColor("#626c64").text(`${i + 1} / ${range.count}`, 60, doc.page.height - 36, { width, align: "right", lineBreak: false });
    doc.page.margins.bottom = bottom;
  }
  doc.end();
  return completed;
}

interface PdfManifest { version: 1; out: string; files: Record<string, string> }
function digest(data: Buffer): string { return createHash("sha256").update(data).digest("hex"); }
function safeManagedPath(path: string): boolean {
  return path.startsWith("/") && !path.includes("\\") && !path.split("/").some(part => part === "." || part === "..") && /\/downloads\/[a-z0-9-]+\.pdf$/.test(path);
}
function rejectSymlinks(path: string, boundary: string): void {
  let current = resolve(path);
  const stop = resolve(boundary);
  while (current === stop || current.startsWith(`${stop}/`)) {
    if (existsSync(current) && lstatSync(current).isSymbolicLink()) throw new Error(`Article PDF paths cannot use symlinks: ${current}`);
    if (current === stop) break;
    current = dirname(current);
  }
}

export async function writeArticlePdfs(root: string, config: BlogConfig, posts: Post[], outDir: string, trackOutput = true): Promise<string[]> {
  const out = resolve(outDir), key = createHash("sha256").update(out).digest("hex");
  const manifestPath = join(stateDir(root), "pdf-builds", `${key}.json`);
  rejectSymlinks(manifestPath, root);
  let previous: Record<string, string> = {};
  if (trackOutput && existsSync(manifestPath)) {
    if (lstatSync(manifestPath).isSymbolicLink()) throw new Error("Article PDF manifest cannot be a symlink.");
    const saved = JSON.parse(readFileSync(manifestPath, "utf8")) as PdfManifest;
    if (saved.version !== 1 || saved.out !== out || !saved.files || typeof saved.files !== "object") throw new Error("Invalid article PDF build manifest.");
    previous = saved.files;
  }
  const files: Record<string, string> = {}, written: string[] = [];
  const selected = config.article?.downloadPdf === false ? [] : posts.filter(post => !post.draft && !post.noindex);
  for (const post of selected) {
    const path = articlePdfPath(config, post.slug), target = outputFile(out, path);
    if (files[path]) throw new Error(`Duplicate article PDF output: ${path}`);
    rejectSymlinks(target, out);
    mkdirSync(dirname(target), { recursive: true });
    const data = await articlePdf(config, post);
    writeFileSync(target, data);
    files[path] = digest(data); written.push(target);
  }
  for (const [path, hash] of Object.entries(previous)) {
    if (files[path] || !safeManagedPath(path) || !/^[a-f0-9]{64}$/.test(hash)) continue;
    const target = outputFile(out, path);
    rejectSymlinks(target, out);
    if (existsSync(target) && !lstatSync(target).isSymbolicLink() && lstatSync(target).isFile() && digest(readFileSync(target)) === hash) unlinkSync(target);
  }
  if (trackOutput && (selected.length || existsSync(manifestPath))) {
    mkdirSync(dirname(manifestPath), { recursive: true, mode: 0o700 });
    const pending = `${manifestPath}.${process.pid}.tmp`;
    writeFileSync(pending, JSON.stringify({ version: 1, out, files } satisfies PdfManifest), { mode: 0o600 });
    renameSync(pending, manifestPath);
  }
  return written;
}
