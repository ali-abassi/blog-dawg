// Read a site's visual identity from the live page (computed styles in a real browser, so sites
// that render with JavaScript work too) and turn it into Blog Dawg brand tokens: colours, type,
// radius, logo, plus the header and footer markup and the copy that shows the brand's voice.
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { Browser } from "./chrome.js";
import type { BrandTokens } from "./types.js";

export interface Styled { tag: string; text: string; color: string; background: string; fontFamily: string; fontSize: string; fontWeight: string; letterSpacing: string; lineHeight: string; borderRadius: string; borderColor: string; borderWidth: string; boxShadow: string; padding: string; textTransform: string }
export interface Capture {
  url: string; capturedAt: string; title: string; description: string; themeColor: string; pageBg: string;
  body: Styled | null; h1: Styled | null; h2: Styled | null; p: Styled | null; small: Styled | null; code: Styled | null; card: Styled | null;
  buttons: Styled[]; links: string[]; header: (Styled & { height: number; html: string }) | null; footer: (Styled & { html: string }) | null;
  logo: { src?: string; svg?: string } | null; icon: string; vars: Record<string, string>; fonts: string[];
  copy: { headline: string; sub: string; ctas: string[] };
}

const PROBE = `(() => {
  const visible = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const first = sel => [...document.querySelectorAll(sel)].find(visible) || null;
  const pick = el => { if (!el) return null; const s = getComputedStyle(el); return { tag: el.tagName.toLowerCase(), text: (el.innerText || "").trim().replace(/\\s+/g, " ").slice(0, 120), color: s.color, background: s.backgroundColor, fontFamily: s.fontFamily, fontSize: s.fontSize, fontWeight: s.fontWeight, letterSpacing: s.letterSpacing, lineHeight: s.lineHeight, borderRadius: s.borderTopLeftRadius, borderColor: s.borderTopColor, borderWidth: s.borderTopWidth, boxShadow: s.boxShadow, padding: s.padding, textTransform: s.textTransform }; };
  const bg = el => { while (el) { const c = getComputedStyle(el).backgroundColor; if (c && c !== "rgba(0, 0, 0, 0)" && c !== "transparent") return c; el = el.parentElement; } return "rgb(255, 255, 255)"; };
  const onscreen = el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.top >= -2 && r.width >= 24 && r.height >= 16 && !/skip to|skip-link|sr-only|visually-hidden/i.test((el.innerText || "") + " " + el.className); };
  const filled = el => { const s = getComputedStyle(el); return onscreen(el) && s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "transparent" && parseFloat(s.paddingLeft) >= 8; };
  const buttons = [...document.querySelectorAll("a, button")].filter(visible).filter(filled).slice(0, 10).map(pick);
  const links = [...document.querySelectorAll("main a, article a, p a, a")].filter(visible).slice(0, 40).map(el => getComputedStyle(el).color);
  const vars = {};
  for (const sheet of document.styleSheets) { try { for (const rule of sheet.cssRules) { if (rule.selectorText && /^(:root|html|body)(,|$)/.test(rule.selectorText.trim())) { for (const name of rule.style) if (name.startsWith("--")) vars[name] = rule.style.getPropertyValue(name).trim(); } } } catch (e) {} }
  const header = first("header, [role=banner], nav");
  const footer = first("footer, [role=contentinfo]");
  const mark = header ? [...header.querySelectorAll("img[src], svg")].find(visible) : null;
  const h1 = first("h1");
  return { title: document.title, description: (document.querySelector("meta[name=description]") || {}).content || "", themeColor: (document.querySelector("meta[name=theme-color]") || {}).content || "",
    pageBg: bg(document.body), body: pick(document.body), h1: pick(h1), h2: pick(first("h2")), p: pick(first("main p, article p, p")), small: pick(first("small, figcaption, footer p, footer a")), code: pick(first("code, pre")), card: pick(first("[class*=card], article, [class*=tile]")),
    buttons, links, header: header ? Object.assign(pick(header), { height: header.getBoundingClientRect().height, html: header.outerHTML.slice(0, 12000) }) : null,
    footer: footer ? Object.assign(pick(footer), { html: footer.outerHTML.slice(0, 12000) }) : null,
    logo: mark ? (mark.tagName === "IMG" ? { src: mark.currentSrc || mark.src } : { svg: mark.outerHTML.slice(0, 6000) }) : null,
    icon: (document.querySelector("link[rel~=icon]") || {}).href || "", vars,
    fonts: [...new Set([...document.fonts].filter(f => f.status === "loaded").map(f => f.family.replace(/["']/g, "")))].slice(0, 12),
    copy: { headline: h1 ? h1.innerText.trim().slice(0, 200) : "", sub: ((h1 && h1.parentElement && h1.parentElement.querySelector("p")) || first("main p") || { innerText: "" }).innerText.trim().slice(0, 300), ctas: buttons.map(b => b.text).filter(Boolean).slice(0, 6) } };
})()`;

export async function captureSite(url: string, outDir: string, widths = [1440]): Promise<{ capture: Capture; shots: string[] }> {
  const browser = await Browser.launch();
  try {
    mkdirSync(outDir, { recursive: true });
    const shots: string[] = [];
    let capture: Capture | null = null;
    for (const width of widths) {
      const page = await browser.page(url, width);
      if (!capture) capture = { ...(await page.evaluate<Omit<Capture, "url" | "capturedAt">>(PROBE)), url, capturedAt: new Date().toISOString() };
      const file = join(outDir, `site-${width}.png`);
      writeFileSync(file, await page.screenshot());
      shots.push(file);
    }
    writeFileSync(join(outDir, "capture.json"), `${JSON.stringify(capture, null, 2)}\n`);
    if (capture!.header?.html) writeFileSync(join(outDir, "header.html"), capture!.header.html);
    if (capture!.footer?.html) writeFileSync(join(outDir, "footer.html"), capture!.footer.html);
    return { capture: capture!, shots };
  } finally { browser.close(); }
}

export async function screenshotPages(urls: string[], width: number, outDir: string, prefix: string): Promise<string[]> {
  const browser = await Browser.launch();
  try {
    mkdirSync(outDir, { recursive: true });
    const out: string[] = [];
    for (const [index, url] of urls.entries()) {
      const page = await browser.page(url, width);
      const file = join(outDir, `${prefix}-${index + 1}-${width}.png`);
      writeFileSync(file, await page.screenshot(1800));
      out.push(file);
    }
    return out;
  } finally { browser.close(); }
}

// Two screenshots side by side, scaled to the same width, for an eyes-on comparison.
export async function sideBySide(left: string, right: string, file: string): Promise<string> {
  const width = 900;
  const [a, b] = await Promise.all([left, right].map(path => sharp(path).resize({ width }).png().toBuffer()));
  const ma = await sharp(a!).metadata(), mb = await sharp(b!).metadata();
  const height = Math.max(ma.height ?? 0, mb.height ?? 0);
  await sharp({ create: { width: width * 2 + 24, height, channels: 3, background: { r: 128, g: 128, b: 128 } } })
    .composite([{ input: a!, left: 0, top: 0 }, { input: b!, left: width + 24, top: 0 }]).png().toFile(file);
  return file;
}

// ---------------------------------------------------------------- colour maths

type Rgb = [number, number, number];
export function parseColor(value: string | undefined): Rgb | null {
  if (!value) return null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (hex) { const h = hex[1]!.length === 3 ? hex[1]!.split("").map(c => c + c).join("") : hex[1]!; return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)) as Rgb; }
  const rgb = /rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+%?))?\s*\)/i.exec(value);
  if (!rgb) return null;
  const alpha = rgb[4] === undefined ? 1 : rgb[4].endsWith("%") ? Number(rgb[4].slice(0, -1)) / 100 : Number(rgb[4]);
  if (alpha < 0.5) return null;
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])].map(Math.round) as Rgb;
}
export const toHex = (rgb: Rgb): string => `#${rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map(i => a[i]! + (b[i]! - a[i]!) * t) as Rgb;
function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return Math.round(((x! + 0.05) / (y! + 0.05)) * 100) / 100;
}
const saturation = (rgb: Rgb) => { const max = Math.max(...rgb), min = Math.min(...rgb); return max === 0 ? 0 : (max - min) / max; };
const distance = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// ---------------------------------------------------------------- tokens

export interface BrandProposal { tokens: Partial<BrandTokens>; theme: "editorial" | "guide" | "studio"; notes: string[]; contrast: Record<string, number>; logoUrl: string; logoSvg: string; accentCandidates: { color: string; score: number; from: string }[] }

const SERIF = /serif/i, SANS = /sans-serif|system-ui|-apple-system|helvetica|arial|inter\b|sf pro|segoe/i;
const isSerif = (family: string) => SERIF.test(family.replace(/sans-serif/gi, "")) || /georgia|times|garamond|merriweather|playfair|lora|tiempos|source serif|libre baskerville|crimson|charter|newsreader|fraunces/i.test(family);

export function proposeBrand(capture: Capture): BrandProposal {
  const notes: string[] = [];
  const paper = parseColor(capture.pageBg) ?? [255, 255, 255];
  const ink = parseColor(capture.h1?.color) ?? parseColor(capture.body?.color) ?? [17, 17, 17];
  const body = parseColor(capture.p?.color) ?? ink;
  // Score saturated colours: brand-named CSS variables count most, then repeated use on buttons
  // and links, then the theme colour. The top three go into the proposal for a human or agent to
  // confirm against the screenshots, because one promo button can outshout the real brand colour.
  const scores = new Map<string, { rgb: Rgb; score: number; from: Set<string> }>();
  const vote = (rgb: Rgb | null, weight: number, from: string) => {
    if (!rgb || saturation(rgb) <= 0.25 || distance(rgb, paper) <= 60 || distance(rgb, ink) <= 40) return;
    const key = toHex(rgb), entry = scores.get(key) ?? { rgb, score: 0, from: new Set<string>() };
    entry.score += weight; entry.from.add(from); scores.set(key, entry);
  };
  for (const [name, value] of Object.entries(capture.vars)) if (/brand|accent|primary|cta|link/i.test(name)) vote(parseColor(value), 3, `css ${name}`);
  for (const item of capture.buttons) vote(parseColor(item.background), 1.5, "button");
  for (const link of capture.links) vote(parseColor(link), 1, "link");
  vote(parseColor(capture.themeColor), 2, "theme-color");
  const ranked = [...scores.values()].sort((a, b) => b.score - a.score);
  let accent: Rgb = ranked[0]?.rgb ?? ink;
  const alternatives = ranked.slice(0, 3).map(item => ({ color: toHex(item.rgb), score: Math.round(item.score * 10) / 10, from: [...item.from].join(", ") }));
  if (!ranked.length) notes.push("No saturated brand colour on buttons, links or brand variables; the accent falls back to the text colour. Set brand.accent by hand.");
  else if (ranked[0]!.score < 2.5) notes.push(`The accent ${alternatives[0]!.color} rests on one element (${alternatives[0]!.from}); confirm it against the screenshot or the design system before applying.`);
  else if (ranked.length > 1 && ranked[1]!.score >= ranked[0]!.score * 0.6) notes.push(`Accent is ambiguous: ${alternatives.map(item => `${item.color} (${item.from})`).join(" vs ")}. Confirm against the screenshot or the design system.`);
  // Links in body copy need 4.5:1; darken (or lighten on dark sites) the accent until they read.
  let steps = 0;
  while (contrast(accent, paper) < 4.5 && steps < 20) { accent = mix(accent, luminance(paper) > 0.5 ? [0, 0, 0] : [255, 255, 255], 0.08); steps++; }
  if (steps) notes.push(`Accent adjusted ${steps} step(s) toward ${luminance(paper) > 0.5 ? "black" : "white"} so links reach 4.5:1 contrast on the background.`);
  const smallColor = parseColor(capture.small?.color);
  let muted = smallColor && distance(smallColor, ink) > 30 ? smallColor : mix(body, paper, 0.35);
  steps = 0;
  while (contrast(muted, paper) < 4.5 && steps < 20) { muted = mix(muted, ink, 0.1); steps++; }
  const border = parseColor(capture.card?.borderColor) ?? parseColor(capture.header?.borderColor);
  const hairline = border && distance(border, paper) > 8 && distance(border, ink) > 60 ? border : mix(paper, ink, 0.12);
  const cardBg = parseColor(capture.card?.background);
  const wash = cardBg && distance(cardBg, paper) > 3 && distance(cardBg, paper) < 60 ? cardBg : mix(paper, luminance(paper) > 0.5 ? [255, 255, 255] : ink, 0.5);
  // Corner radius for cards and images comes from the site's cards; pill buttons (9999px) are a
  // component style for brand.css, not the base radius.
  const radii = capture.buttons.map(item => parseFloat(item.borderRadius)).filter(value => Number.isFinite(value) && value < 100).sort((a, b) => a - b);
  const cardRadius = parseFloat(capture.card?.borderRadius ?? "");
  const radius = Math.min(24, Math.round(Number.isFinite(cardRadius) ? cardRadius : radii[Math.floor(radii.length / 2)] ?? 6));
  if (capture.buttons.some(item => parseFloat(item.borderRadius) >= 100)) notes.push("The site uses pill-shaped buttons; give .bk-button and .bk-cta border-radius: 999px in static/brand.css.");
  const display = capture.h1?.fontFamily || capture.body?.fontFamily || "";
  const text = capture.p?.fontFamily || capture.body?.fontFamily || "";
  const mono = capture.code?.fontFamily || "ui-monospace, SFMono-Regular, Menlo, monospace";
  const theme = isSerif(display) && !SANS.test(display.split(",")[0] ?? "") ? "editorial" : "guide";
  notes.push(theme === "editorial" ? "Serif headings: the editorial theme matches best." : "Sans-serif headings: the guide theme matches best (studio suits image-led sites).");
  const result: BrandProposal = {
    tokens: { accent: toHex(accent), ink: toHex(ink), paper: toHex(paper), muted: toHex(muted), hairline: toHex(hairline), wash: toHex(wash), radius, fontDisplay: display, fontBody: text, fontMono: mono },
    theme, notes, contrast: { inkOnPaper: contrast(ink, paper), accentOnPaper: contrast(accent, paper), mutedOnPaper: contrast(muted, paper) },
    logoUrl: capture.logo?.src ?? "", logoSvg: capture.logo?.svg ?? "", accentCandidates: alternatives,
  };
  if (result.contrast.inkOnPaper! < 7) notes.push(`Body text contrast is ${result.contrast.inkOnPaper}:1; 7:1 reads best for long articles.`);
  return result;
}
