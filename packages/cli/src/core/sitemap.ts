import { escapeHtml } from "./util.js";

export interface SitemapUrl {
  loc: string;
  lastmod: string;
  images: string[];
}

function urlEntry(entry: SitemapUrl): string {
  const images = entry.images.map((src) => `    <image:image><image:loc>${escapeHtml(src)}</image:loc></image:image>`).join("\n");
  const imageBlock = images === "" ? "" : `\n${images}`;
  const lastmod = entry.lastmod === "" ? "" : `\n    <lastmod>${escapeHtml(entry.lastmod)}</lastmod>`;
  return `  <url>\n    <loc>${escapeHtml(entry.loc)}</loc>${lastmod}${imageBlock}\n  </url>`;
}

function documentStart(hasImages: boolean): string {
  const ns = hasImages
    ? '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">'
    : '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';
  return `<?xml version="1.0" encoding="UTF-8"?>\n${ns}\n`;
}

function documentXml(entries: string[], hasImages: boolean): string {
  return `${documentStart(hasImages)}${entries.length ? `${entries.join("\n")}\n` : ""}</urlset>\n`;
}

export function sitemapXml(urls: SitemapUrl[]): string {
  return documentXml(urls.map(urlEntry), urls.some(entry => entry.images.length > 0));
}

export function sitemapChunks(urls: SitemapUrl[], maxUrls = 45000, maxBytes = 45 * 1024 * 1024): string[] {
  if (!Number.isSafeInteger(maxUrls) || maxUrls < 1 || maxUrls > 45000) throw new Error("Sitemap maxUrls must be an integer from 1 to 45,000.");
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 45 * 1024 * 1024) throw new Error("Sitemap maxBytes must be an integer from 1 to 45 MiB.");
  const emptyBytes = Buffer.byteLength(documentXml([], false)), imageBytes = Buffer.byteLength(documentXml([], true));
  if (maxBytes < emptyBytes) throw new Error("Sitemap maxBytes cannot fit an empty XML document.");
  const chunks: string[] = [];
  let entries: string[] = [], bytes = 0, hasImages = false;
  for (const [index, url] of urls.entries()) {
    const entry = urlEntry(url), size = Buffer.byteLength(entry) + 1, images = url.images.length > 0;
    if (entries.length && (entries.length === maxUrls || bytes + size + (hasImages || images ? imageBytes : emptyBytes) > maxBytes)) {
      chunks.push(documentXml(entries, hasImages));
      entries = []; bytes = 0; hasImages = false;
    }
    if (size + (images ? imageBytes : emptyBytes) > maxBytes) throw new Error(`Sitemap entry ${index + 1} exceeds the ${maxBytes}-byte XML document limit.`);
    entries.push(entry); bytes += size; hasImages ||= images;
  }
  if (entries.length || chunks.length === 0) chunks.push(documentXml(entries, hasImages));
  return chunks;
}

export function sitemapIndex(locs: string[], lastmod: string): string {
  const modified = lastmod === "" ? "" : `\n    <lastmod>${escapeHtml(lastmod)}</lastmod>`;
  const entries = locs.map((loc) => `  <sitemap>\n    <loc>${escapeHtml(loc)}</loc>${modified}\n  </sitemap>`);
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...entries, "</sitemapindex>", ""].join("\n");
}
