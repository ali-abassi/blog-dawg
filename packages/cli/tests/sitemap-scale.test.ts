import { expect, it } from "vitest";
import { sitemapChunks, sitemapIndex, sitemapXml, type SitemapUrl } from "../src/core/sitemap.js";

const entry = (slug: string, images: string[] = []): SitemapUrl => ({ loc: `https://example.test/${slug}/`, lastmod: "2026-10-25", images });
const count = (xml: string): number => (xml.match(/<url>/g) ?? []).length;

it("splits on the configured URL boundary and preserves the existing XML format", () => {
  const urls = [entry("a"), entry("b"), entry("c"), entry("d"), entry("e")];
  const chunks = sitemapChunks(urls, 2);
  expect(chunks).toEqual([sitemapXml(urls.slice(0, 2)), sitemapXml(urls.slice(2, 4)), sitemapXml(urls.slice(4))]);
  expect(chunks.map(count)).toEqual([2, 2, 1]);
});

it("uses the exact UTF-8 document size at the byte boundary, including separators", () => {
  const urls = [entry("one"), entry("two"), entry("end")], maximum = Buffer.byteLength(sitemapXml(urls.slice(0, 2)));
  const exact = sitemapChunks(urls, 45000, maximum);
  expect(exact.map(count)).toEqual([2, 1]);
  expect(Buffer.byteLength(exact[0]!)).toBe(maximum);
  expect(sitemapChunks(urls, 45000, maximum - 1).map(count)).toEqual([1, 1, 1]);
  expect(exact.every(xml => Buffer.byteLength(xml) <= maximum)).toBe(true);
});

it("accounts for escaped Unicode and the image namespace only in the chunk that needs it", () => {
  const plain = entry("plain"), pictured = entry("café-東京?left=1&right=2", ["https://example.test/画像.png?size=2&label=你好"]);
  const imageXml = sitemapXml([pictured]), maximum = Buffer.byteLength(imageXml);
  expect(maximum).toBeGreaterThan(imageXml.length);
  const chunks = sitemapChunks([plain, pictured], 45000, maximum);
  expect(chunks).toEqual([sitemapXml([plain]), imageXml]);
  expect(chunks[0]).not.toContain("xmlns:image");
  expect(chunks[1]).toContain("xmlns:image");
  expect(chunks[1]).toContain("&amp;right=2");
  expect(chunks[1]).toContain("&amp;label=你好");
  expect(() => sitemapChunks([pictured], 45000, maximum - 1)).toThrow("entry 1 exceeds");
});

it("preserves duplicate URLs and their original order", () => {
  const urls = [entry("same"), entry("different"), entry("same")];
  expect(sitemapChunks(urls, 1)).toEqual(urls.map(url => sitemapXml([url])));
  expect(urls.map(url => url.loc)).toEqual(["https://example.test/same/", "https://example.test/different/", "https://example.test/same/"]);
});

it("returns one valid empty sitemap and omits missing lastmod from index entries", () => {
  expect(sitemapChunks([])).toEqual([sitemapXml([])]);
  const index = sitemapIndex(["https://example.test/sitemap-a.xml?a=1&b=2"], "");
  expect(index).toContain("<sitemapindex"); expect(index).toContain("&amp;b=2"); expect(index).not.toContain("lastmod");
  expect(sitemapIndex(["https://example.test/sitemap-a.xml"], "2026-10-25")).toContain("<lastmod>2026-10-25</lastmod>");
});

it("rejects an oversized individual entry without exposing its potentially large content", () => {
  const large = entry("private-long-content-".repeat(300));
  expect(() => sitemapChunks([entry("small"), large], 45000, 500)).toThrow("Sitemap entry 2 exceeds the 500-byte XML document limit.");
});

it("rejects invalid capacities instead of producing documents outside the conservative limits", () => {
  for (const limit of [0, -1, 1.5, NaN, Infinity, 45001]) expect(() => sitemapChunks([], limit)).toThrow("maxUrls");
  for (const limit of [0, -1, 1.5, NaN, Infinity, 45 * 1024 * 1024 + 1]) expect(() => sitemapChunks([], 1, limit)).toThrow("maxBytes");
  expect(() => sitemapChunks([], 1, 1)).toThrow("empty XML document");
});

it("shards a 45,001-URL inventory at the default limit without losing an entry", () => {
  const urls = Array.from({ length: 45001 }, (_, index) => entry(`listing-${index}`));
  const chunks = sitemapChunks(urls);
  expect(chunks.map(count)).toEqual([45000, 1]);
  expect(chunks.every(xml => Buffer.byteLength(xml) <= 45 * 1024 * 1024)).toBe(true);
  expect(chunks[0]).toContain("https://example.test/listing-44999/");
  expect(chunks[1]).toContain("https://example.test/listing-45000/");
});
