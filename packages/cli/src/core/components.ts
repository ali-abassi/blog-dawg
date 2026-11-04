import { CARD_WIDTH, thumbAttr } from "./thumbs.js";
import { escapeAttr, escapeHtml, slugifyText } from "./util.js";
import type { FaqEntry } from "./types.js";

const OPEN = /^:::\s*([a-z]+)(?:\s+(.*))?$/;
const CLOSE = /^:::\s*$/;

export interface ComponentBlock {
  kind: string;
  args: string;
  body: string;
  line: number;
}

function scanBody(lines: string[], start: number): { body: string; close: number } {
  const body: string[] = [];
  let close = start + 1;
  while (close < lines.length && !CLOSE.test(lines[close] ?? "")) {
    body.push(lines[close] ?? "");
    close += 1;
  }
  return { body: body.join("\n").trim(), close };
}

function guardKeptLine(line: string, index: number, where: string): void {
  if (!line.startsWith(":::")) return;
  throw new Error(`${where} line ${index + 1}: a ::: line opens "::: <kind> [args]" or closes one (":::").`);
}

function liftBlock(lines: string[], index: number, where: string, open: RegExpExecArray, blocks: ComponentBlock[], kept: string[]): number {
  const { body, close } = scanBody(lines, index);
  const kind = open[1] ?? "";
  if (close >= lines.length) throw new Error(`${where} line ${index + 1}: unclosed ::: ${kind} block.`);
  blocks.push({ kind, args: (open[2] ?? "").trim(), body, line: index + 1 });
  kept.push(`bkcomponent${blocks.length}qz`);
  return close + 1;
}

function liftOne(lines: string[], index: number, where: string, blocks: ComponentBlock[], kept: string[]): number {
  const line = lines[index] ?? "";
  const open = OPEN.exec(line);
  if (!open) {
    guardKeptLine(line, index, where);
    kept.push(line);
    return index + 1;
  }
  return liftBlock(lines, index, where, open, blocks, kept);
}

export function liftBlocks(source: string, where: string): { body: string; blocks: ComponentBlock[] } {
  const lines = source.split("\n");
  const blocks: ComponentBlock[] = [];
  const kept: string[] = [];
  let index = 0;
  while (index < lines.length) {
    index = liftOne(lines, index, where, blocks, kept);
  }
  return { body: kept.join("\n"), blocks };
}

function argsOf(args: string, count: number, where: string): string[] {
  const parts = args.split("|").map((part) => part.trim());
  if (parts.length < count || (parts[0] ?? "") === "") throw new Error(`${where}: needs ${count} "|" sections, got "${args}".`);
  return parts;
}

function calloutKind(args: string, where: string, line: number): string {
  const kind = args === "" ? "note" : args;
  if (kind === "note" || kind === "tip" || kind === "warning") return kind;
  throw new Error(`${where} line ${line}: callout kinds are note, tip, warning — got "${args}".`);
}

function renderCallout(block: ComponentBlock, where: string, inline: (md: string) => string): string {
  if (block.body === "") throw new Error(`${where} line ${block.line}: a callout needs its body.`);
  const kind = calloutKind(block.args, where, block.line);
  return `<aside class="bk-callout bk-callout-${kind}">${inline(block.body)}</aside>`;
}

function figureParts(parts: string[]): { src: string; alt: string; rest: string[] } {
  return { src: parts[0] ?? "", alt: parts[1] ?? "", rest: parts.slice(2) };
}

function guardFigureAlt(alt: string, rest: string[], where: string, line: number): void {
  if (alt !== "" || rest.includes("decorative")) return;
  throw new Error(`${where} line ${line}: a figure needs alt text or the "decorative" flag.`);
}

function figureSize(rest: string[]): string {
  return rest.find((part) => /^\d+x\d+$/.test(part)) ?? "";
}

function figureCaption(rest: string[], size: string): string {
  return rest.find((part) => part !== "decorative" && part !== size) ?? "";
}

function figureWidth(size: string): string {
  const dims = /^(\d+)x(\d+)$/.exec(size);
  if (!dims) return "";
  return ` width="${dims[1]}" height="${dims[2]}"`;
}

function renderFigure(block: ComponentBlock, where: string): string {
  const { src, alt, rest } = figureParts(argsOf(block.args, 2, `${where} line ${block.line}`));
  guardFigureAlt(alt, rest, where, block.line);
  const size = figureSize(rest);
  const caption = figureCaption(rest, size);
  const cap = caption === "" ? "" : `<figcaption>${escapeHtml(caption)}</figcaption>`;
  return `<figure class="bk-figure"><img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}" loading="lazy" decoding="async"${figureWidth(size)}>${cap}</figure>`;
}

export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false, closed = false, wasQuoted = false;
  function flushCell(): void { row.push(wasQuoted ? cell : cell.trim()); cell = ""; closed = false; wasQuoted = false; }
  function flushRow(): void { flushCell(); if (row.some(value => value !== "")) rows.push(row); row = []; }
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[index + 1] === '"') { cell += '"'; index += 1; }
      else { quoted = false; closed = true; }
    } else if (char === ",") flushCell();
    else if (char === "\n") flushRow();
    else if (char === '"') {
      if (cell.trim() !== "" || closed) throw new Error("Malformed CSV quote.");
      cell = ""; quoted = true; wasQuoted = true;
    } else if (closed) { if (!/\s/.test(char)) throw new Error("Unexpected text after CSV closing quote."); }
    else cell += char;
  }
  if (quoted) throw new Error("Unclosed CSV quote.");
  if (cell !== "" || row.length > 0 || wasQuoted) flushRow();
  return rows;
}

function renderTable(block: ComponentBlock, where: string): string {
  const rows = parseCsv(block.body);
  if (rows.length < 2) throw new Error(`${where} line ${block.line}: a table needs a header row and at least one body row.`);
  const header = rows[0] ?? [];
  const head = header.map((cell) => `<th scope="col">${escapeHtml(cell)}</th>`).join("");
  const bodyRows = rows.slice(1).map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("");
  const caption = block.args === "" ? "" : `<caption>${escapeHtml(block.args)}</caption>`;
  return `<div class="bk-table"><table>${caption}<thead><tr>${head}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
}

function exampleParts(parts: string[]): { title: string; facts: string; link: string; image: string } {
  return { title: parts[0] ?? "", facts: parts[1] ?? "", link: parts[2] ?? "", image: parts[3] ?? "" };
}

function exampleWhy(body: string, inline: (md: string) => string): string {
  return body
    .split(/\n\s*\n/)
    .map((paragraph) => `<p>${inline(paragraph.replace(/\n/g, " "))}</p>`)
    .join("");
}

function renderExample(block: ComponentBlock, where: string, inline: (md: string) => string): string {
  const { title, facts, link, image } = exampleParts(argsOf(block.args, 3, `${where} line ${block.line}`));
  if (block.body === "") throw new Error(`${where} line ${block.line}: an example card needs its why-it-works lines.`);
  const why = exampleWhy(block.body, inline);
  const rel = /^https?:\/\//i.test(link) ? ' rel="noopener"' : "";
  const media = image === "" ? "" : `<a class="bk-example-media" href="${escapeAttr(link)}"${rel}><img src="${escapeAttr(image)}" alt="${escapeAttr(title)}" ${thumbAttr(CARD_WIDTH)} loading="lazy" decoding="async"></a>`;
  return `<figure class="bk-example">${media}<figcaption><p class="bk-example-title"><a href="${escapeAttr(link)}"${rel}>${escapeHtml(title)}</a></p><p class="bk-example-facts">${escapeHtml(facts)}</p>${why}</figcaption></figure>`;
}

export function faqFromBody(body: string): FaqEntry[] {
  const pairs: FaqEntry[] = [];
  const pattern = /^###\s+(.+)$/gm;
  const questions: { question: string; at: number; start: number }[] = [];
  let match = pattern.exec(body);
  while (match) {
    questions.push({ question: (match[1] ?? "").trim(), at: match.index, start: match.index + match[0].length });
    match = pattern.exec(body);
  }
  questions.forEach((entry, order) => {
    const next = questions[order + 1];
    const answer = body.slice(entry.start, next ? next.at : undefined).trim();
    if (entry.question !== "" && answer !== "") pairs.push({ question: entry.question, answer });
  });
  return pairs;
}

function renderFaq(block: ComponentBlock, where: string, inline: (md: string) => string): string {
  const pairs = faqFromBody(block.body);
  if (pairs.length === 0) throw new Error(`${where} line ${block.line}: an FAQ block needs "### Question" headings with answers.`);
  const items = pairs
    .map((pair) => `<div class="bk-faq-item"><h3 id="${slugifyText(pair.question)}">${escapeHtml(pair.question)}</h3><p>${inline(pair.answer)}</p></div>`)
    .join("");
  return `<section class="bk-faq" aria-label="Frequently asked questions">${items}</section>`;
}

export interface ComponentContext {
  ctaHtml: string;
  inline: (md: string) => string;
}

type BlockRenderer = (block: ComponentBlock, where: string, context: ComponentContext) => string;

const RENDERERS: Record<string, BlockRenderer> = {
  callout: (block, where, context) => renderCallout(block, where, context.inline),
  figure: (block, where) => renderFigure(block, where),
  table: (block, where) => renderTable(block, where),
  example: (block, where, context) => renderExample(block, where, context.inline),
  faq: (block, where, context) => renderFaq(block, where, context.inline),
  cta: (_block, _where, context) => context.ctaHtml,
};

export function renderBlock(block: ComponentBlock, where: string, context: ComponentContext): string {
  const render = Object.hasOwn(RENDERERS, block.kind) ? RENDERERS[block.kind] : undefined;
  if (!render) throw new Error(`${where} line ${block.line}: unknown component ":::${block.kind}" — want callout, figure, table, example, faq, or cta.`);
  return render(block, where, context);
}
