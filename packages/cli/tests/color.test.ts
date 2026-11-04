import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ACCENT_PALETTE, accentAttr, accentCss, defaultAccent } from "../src/core/accent.js";
import { loadConfig } from "../src/core/config.js";
import { parsePost } from "../src/core/content.js";
import { coverIdentity, coverSize, FALLBACK_SIZE, imageSize } from "../src/core/cover.js";
import { renderHome, renderPost } from "../src/core/pages.js";
import { renderHub } from "../src/core/pages2.js";
import { loadSite, type Site } from "../src/core/site.js";

const FIXTURE = new URL("./fixtures/site", import.meta.url).pathname;

function riff(chunk: string, payload: Buffer): Buffer {
  const head = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.from(chunk, "ascii")]);
  return Buffer.concat([head, Buffer.alloc(4), payload, Buffer.alloc(32)]);
}

function webpX(width: number, height: number): Buffer {
  const payload = Buffer.alloc(14);
  payload.writeUIntLE(width - 1, 4, 3);
  payload.writeUIntLE(height - 1, 7, 3);
  return riff("VP8X", payload);
}

function webpLossless(width: number, height: number): Buffer {
  const payload = Buffer.alloc(9);
  payload.writeUInt32LE((width - 1) | ((height - 1) << 14), 1);
  return riff("VP8L", payload);
}

function webpLossy(width: number, height: number): Buffer {
  const payload = Buffer.alloc(14);
  payload.writeUInt16LE(width, 6);
  payload.writeUInt16LE(height, 8);
  return riff("VP8 ", payload);
}

function png(width: number, height: number): Buffer {
  const buf = Buffer.alloc(40);
  buf.writeUInt32BE(0x89504e47, 0);
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function jpeg(width: number, height: number): Buffer {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]);
  const sof = Buffer.alloc(19);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.alloc(16)]);
}

it("reads WebP, PNG, and JPEG pixel sizes and rejects unknown data", () => {
  expect(imageSize(webpX(1200, 2134))).toEqual({ width: 1200, height: 2134 });
  expect(imageSize(webpLossless(640, 645))).toEqual({ width: 640, height: 645 });
  expect(imageSize(webpLossy(1200, 1200))).toEqual({ width: 1200, height: 1200 });
  expect(imageSize(png(800, 400))).toEqual({ width: 800, height: 400 });
  expect(imageSize(jpeg(1200, 630))).toEqual({ width: 1200, height: 630 });
  expect(imageSize(Buffer.alloc(64))).toBeNull();
  expect(imageSize(Buffer.from("<svg/>"))).toBeNull();
});

function siteWithCovers(): Site {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-color-"));
  mkdirSync(join(root, "static", "covers"), { recursive: true });
  writeFileSync(join(root, "static", "covers", "tall.webp"), webpX(1200, 2134));
  writeFileSync(join(root, "static", "covers", "tall-copy.webp"), webpX(1200, 2134));
  const site = loadSite(FIXTURE);
  for (const post of site.posts) post.mtime = post.updated;
  return { ...site, root };
}

it("falls back to the share-card size for remote, missing, and unreadable covers", () => {
  const site = siteWithCovers();
  expect(coverSize(site, "/blog/covers/tall.webp")).toEqual({ width: 1200, height: 2134 });
  expect(coverSize(site, "https://cdn.test/a.webp")).toEqual(FALLBACK_SIZE);
  expect(coverSize(site, "/blog/covers/missing.webp")).toEqual(FALLBACK_SIZE);
  expect(coverSize(site, "/blog/covers")).toEqual(FALLBACK_SIZE);
});

it("shows the cover as an eager, sized hero under the post title with the hub chip above", () => {
  const site = siteWithCovers();
  const post = site.posts.find((entry) => entry.slug === "alpha");
  if (!post) throw new Error("fixture post missing");
  post.cover = "/blog/covers/tall.webp";
  post.coverAlt = "A tall cover";
  const html = renderPost(site, post).html;
  expect(html).toContain('<img src="/blog/covers/tall.webp" alt="A tall cover" width="1200" height="2134" loading="eager" fetchpriority="high" decoding="async">');
  expect(html.indexOf("</h1>")).toBeLessThan(html.indexOf('class="bk-hero"'));
  expect(html).toContain('<figure class="bk-hero" data-accent="');
  expect(html).toMatch(/<p class="bk-eyebrow"><a class="bk-chip" data-accent="[0-9a-f]{6}" href="\/blog\/category\/news\/">News<\/a><\/p>/);
});

it("renders no hero for a post without a cover", () => {
  const site = siteWithCovers();
  const post = site.posts.find((entry) => entry.slug === "alpha");
  if (!post) throw new Error("fixture post missing");
  post.cover = "";
  expect(renderPost(site, post).html).not.toContain("bk-hero");
});

it("tints hub pages and tiles with the hub accent", () => {
  const site = siteWithCovers();
  const hub = site.hubs.find((entry) => entry.key === "category/news");
  const config = site.config.hubs.find((entry) => entry.key === "category/news");
  if (!hub || !config) throw new Error("fixture hub missing");
  hub.accent = "#FF375F";
  config.accent = "#FF375F";
  const page = renderHub(site, hub, 1).html;
  expect(page).toContain('<header class="bk-page-head bk-hub-head" data-accent="ff375f">');
  expect(page).toContain('<span class="bk-chip">category</span>');
  expect(page).toContain('<span class="bk-chip" data-accent="ff375f">News</span>');
  expect(renderHome(site, 1).html).toContain('<li data-accent="ff375f"><a href="/blog/category/news/">');
});

function postsWithCovers(site: Site, covers: string[]): void {
  const template = site.posts[0];
  if (!template) throw new Error("fixture post missing");
  site.posts = covers.map((cover, index) => ({ ...template, slug: `strip-${index}`, title: `Strip ${index}`, cover, textCover: false, featured: false }));
  site.config.home.coverStrip = 6;
}

it("shows the cover strip only when configured", () => {
  const site = siteWithCovers();
  postsWithCovers(site, ["/blog/covers/a.webp", "/blog/covers/b.webp", "/blog/covers/c.webp", "/blog/covers/d.webp", "/blog/covers/e.webp"]);
  site.config.home.coverStrip = 0;
  expect(renderHome(site, 1).html).not.toContain("bk-strip");
  site.config.home.coverStrip = 6;
  const html = renderHome(site, 1).html;
  expect(html).toContain('<ul class="bk-strip">');
  expect(html).toContain('tabindex="-1"');
  expect(html.match(/<img src="\/blog\/covers\/[a-e]\.webp" alt=""/g)).toHaveLength(4);
});

it("shows each strip picture once and skips generated text covers", () => {
  const site = siteWithCovers();
  postsWithCovers(site, ["/blog/covers/a.webp", "/blog/covers/a.webp", "/blog/covers/text.webp", "/blog/covers/b.webp", "/blog/covers/c.webp", "/blog/covers/d.webp", "/blog/covers/e.webp"]);
  const text = site.posts[2];
  if (!text) throw new Error("fixture post missing");
  text.textCover = true;
  const strip = renderHome(site, 1).html.match(/<ul class="bk-strip">.*?<\/ul>/s)?.[0] ?? "";
  expect(strip).not.toContain("text.webp");
  expect(strip.match(/covers\/a\.webp/g)).toHaveLength(1);
  expect(strip.match(/<li>/g)).toHaveLength(5);
});

it("treats byte-identical cover files as one picture", () => {
  const site = siteWithCovers();
  expect(coverIdentity(site, "/blog/covers/tall-copy.webp")).toBe(coverIdentity(site, "/blog/covers/tall.webp"));
  expect(coverIdentity(site, "/blog/covers/missing.webp")).toBe("/blog/covers/missing.webp");
  postsWithCovers(site, ["/blog/covers/tall.webp", "/blog/covers/tall-copy.webp", "/blog/covers/b.webp", "/blog/covers/c.webp", "/blog/covers/d.webp"]);
  const strip = renderHome(site, 1).html.match(/<ul class="bk-strip">.*?<\/ul>/s)?.[0] ?? "";
  expect(strip.match(/<li>/g)).toHaveLength(4);
});

it("hides the strip when fewer than four distinct pictures remain", () => {
  const site = siteWithCovers();
  postsWithCovers(site, ["/blog/covers/a.webp", "/blog/covers/a.webp", "/blog/covers/b.webp", "/blog/covers/c.webp"]);
  expect(renderHome(site, 1).html).not.toContain("bk-strip");
});

it("reads coverKind: text from front matter", () => {
  const post = parsePost("t", "---\ntitle: T\ndescription: D\ndate: 2026-01-01\ncoverKind: text\n---\nBody text here.", "t.md", "2026-01-01", "");
  expect(post.textCover).toBe(true);
  expect(parsePost("u", "---\ntitle: T\ndescription: D\ndate: 2026-01-01\n---\nBody text here.", "u.md", "2026-01-01", "").textCover).toBe(false);
});

function configWith(extra: string): string {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-color-config-"));
  const hub = `{ "key": "category/news", "name": "News", "blurb": "News blurbs that stay under the limit."${extra} }`;
  writeFileSync(join(root, "blog.config.json"), `{ "siteName": "T", "origin": "https://t.test", "description": "A tiny test blog.", "hubs": [${hub}] }`);
  return root;
}

it("defaults hub accents from the palette by a stable key hash and honours explicit ones", () => {
  expect(defaultAccent("category/news")).toBe(defaultAccent("category/news"));
  expect(ACCENT_PALETTE).toContain(defaultAccent("category/news"));
  expect(loadConfig(configWith("")).hubs[0]?.accent).toBe(defaultAccent("category/news"));
  expect(loadConfig(configWith(', "accent": "#0A6CFF"')).hubs[0]?.accent).toBe("#0A6CFF");
});

it("rejects malformed accents and cover strip counts", () => {
  expect(() => loadConfig(configWith(', "accent": "blue"'))).toThrow("#RRGGBB");
  const root = configWith("");
  writeFileSync(join(root, "blog.config.json"), '{ "siteName": "T", "origin": "https://t.test", "description": "A tiny test blog.", "home": { "coverStrip": 99 } }');
  expect(() => loadConfig(root)).toThrow("home.coverStrip");
});

it("emits hub accents as data attributes with matching CSS rules, never inline styles (CSP style-src 'self')", () => {
  expect(accentAttr("#FF375F")).toBe('data-accent="ff375f"');
  const css = accentCss(["#FF375F", "#ff375f", "not-a-colour", "#0A6CFF"]);
  expect(css).toBe('[data-accent="ff375f"]{--bk-hub:#FF375F}\n[data-accent="0a6cff"]{--bk-hub:#0A6CFF}\n');
});
