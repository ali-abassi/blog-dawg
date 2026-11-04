import { atomXml, rssXml, type FeedItem } from "./feed.js";
import { publishedRows, type Site } from "./site.js";
import type { BlogConfig, DirectoryConfig, GeneratedRow } from "./types.js";
import { canonicalPath, pagePath } from "./urls.js";
import { escapeAttr, escapeHtml } from "./util.js";

export type DirectoryFeedFormat = "rss" | "atom";

export function directoryFeedPath(config: BlogConfig, directory: DirectoryConfig, format: DirectoryFeedFormat): string {
  return pagePath(config, `${directory.family}/${format === "rss" ? "feed" : "atom"}.xml`);
}
function summary(value: string, limit: number): string {
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, "").replace(/\s+/g, " ").trim();
  const characters = Array.from(clean);
  return characters.length > limit ? `${characters.slice(0, limit - 1).join("")}…` : clean;
}
function dated(row: GeneratedRow, today: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.snapshot) || row.snapshot > today) return false;
  const date = new Date(`${row.snapshot}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === row.snapshot;
}
function feedItem(site: Site, directory: DirectoryConfig, row: GeneratedRow): FeedItem {
  const link = `${site.config.origin}${canonicalPath(site.config, pagePath(site.config, row.path))}`;
  const description = summary(row.description, 400), category = directory.categories.find(entry => entry.slug === row.data.category);
  return {
    title: summary(row.title, 200), link, guid: link, description,
    html: `<p>${escapeHtml(description)}</p><p><a href="${escapeAttr(link)}">View listing</a></p>`,
    pubDate: row.snapshot, authorName: summary(site.config.publisher.name || site.config.siteName, 200), authorEmail: "",
    categories: category ? [summary(category.name, 100)] : [],
  };
}

export function directoryFeed(site: Site, directory: DirectoryConfig, format: DirectoryFeedFormat): string {
  const today = new Date().toISOString().slice(0, 10);
  const rows = publishedRows(site).filter(row => row.family === directory.family && dated(row, today))
    .sort((a, b) => b.snapshot.localeCompare(a.snapshot) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).slice(0, 50);
  const config = { ...site.config, siteName: summary(`${directory.title} | ${site.config.siteName}`, 200), description: summary(directory.description, 400) };
  const self = `${config.origin}${directoryFeedPath(config, directory, format)}`;
  const home = `${config.origin}${canonicalPath(config, pagePath(config, directory.family))}`;
  const items = rows.map(row => feedItem(site, directory, row));
  const output = format === "rss" ? rssXml(config, self, home, items) : atomXml(config, self, home, items);
  if (items.length) return output;
  return format === "rss" ? output.replace(/\n    <lastBuildDate>[^<]*<\/lastBuildDate>/, "") : output.replace("<updated>2026-01-01T00:00:00Z</updated>", "<updated>1970-01-01T00:00:00Z</updated>");
}
