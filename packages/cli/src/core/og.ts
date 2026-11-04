import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { escapeHtml } from "./util.js";
import type { BlogConfig } from "./types.js";

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

function overflowWord(rows: string[], word: string, lines: number): void {
  if (rows.length < lines) {
    rows.push(word);
    return;
  }
  rows[rows.length - 1] = `${(rows[rows.length - 1] ?? "").replace(/…$/, "")}…`;
}

function placeWord(rows: string[], word: string, width: number, lines: number): void {
  const current = rows[rows.length - 1] ?? "";
  if (current !== "" && `${current} ${word}`.length <= width) {
    rows[rows.length - 1] = `${current} ${word}`;
    return;
  }
  overflowWord(rows, word, lines);
}

export function wrapTitle(title: string, width = 26, lines = 4): string[] {
  const rows: string[] = [];
  for (const word of title.split(/\s+/).filter((entry) => entry !== "")) placeWord(rows, word, width, lines);
  return rows;
}

export interface OgInput {
  title: string;
  kicker: string;
  stats: string;
}

export function ogSvg(config: BlogConfig, input: OgInput): string {
  const rows = wrapTitle(input.title);
  const brand = config.brand;
  const text = rows
    .map((row, index) => `<text x="80" y="${300 + index * 68}" font-size="56" font-weight="600" letter-spacing="-1.5">${escapeHtml(row)}</text>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}" role="img" aria-label="${escapeHtml(input.title)}">`
    + `<rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="${escapeHtml(brand.paper)}"/>`
    + `<rect x="80" y="120" width="72" height="8" rx="4" fill="${escapeHtml(brand.accent)}"/>`
    + `<text x="80" y="196" font-family="system-ui, sans-serif" font-size="30" fill="${escapeHtml(brand.muted)}">${escapeHtml(input.kicker)}</text>`
    + `<g font-family="system-ui, sans-serif" fill="${escapeHtml(brand.ink)}">${text}</g>`
    + `<text x="80" y="560" font-family="system-ui, sans-serif" font-size="26" fill="${escapeHtml(brand.muted)}">${escapeHtml(input.stats)}</text>`
    + `</svg>`;
}

export function ogPng(svg: string): Buffer {
  const fontFiles = ["NotoSans-Regular.ttf", "NotoSans-Bold.ttf"].map(name => fileURLToPath(new URL(`../assets/fonts/${name}`, import.meta.url)));
  const resvg = new Resvg(svg, { font: { loadSystemFonts: false, fontFiles, defaultFontFamily: "Noto Sans", sansSerifFamily: "Noto Sans" }, fitTo: { mode: "width", value: OG_WIDTH } });
  const rendered = resvg.render();
  return Buffer.from(rendered.asPng());
}
