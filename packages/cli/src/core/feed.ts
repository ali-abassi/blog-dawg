import { escapeHtml as escapeHtmlText } from "./util.js";
import type { BlogConfig } from "./types.js";

function cleanXml(value: string): string { return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, ""); }
function escapeHtml(value: string): string { return escapeHtmlText(cleanXml(value)); }

export interface FeedItem {
  title: string;
  link: string;
  guid: string;
  description: string;
  html: string;
  pubDate: string;
  updated?: string;
  authorName: string;
  authorEmail: string;
  categories: string[];
}

function rfc822(date: string): string {
  return new Date(`${date}T00:00:00Z`).toUTCString();
}

function latestUpdate(items: FeedItem[]): string {
  return items.reduce((latest, item) => {
    const updated = item.updated ?? item.pubDate;
    return updated > latest ? updated : latest;
  }, items.length ? "" : "2026-01-01");
}

function rssAuthor(item: FeedItem): string {
  if (item.authorEmail !== "") return `\n      <author>${escapeHtml(item.authorEmail)} (${escapeHtml(item.authorName)})</author>`;
  return `\n      <dc:creator>${escapeHtml(item.authorName)}</dc:creator>`;
}

function rssItem(item: FeedItem): string {
  const categories = item.categories.map((category) => `\n      <category>${escapeHtml(category)}</category>`).join("");
  return `    <item>
      <title>${escapeHtml(item.title)}</title>
      <link>${escapeHtml(item.link)}</link>
      <guid>${escapeHtml(item.guid)}</guid>
      <description>${escapeHtml(item.description)}</description>
      <content:encoded><![CDATA[${cleanXml(item.html).replace(/]]>/g, "]]]]><![CDATA[>")}]]></content:encoded>
      <pubDate>${rfc822(item.pubDate)}</pubDate>${rssAuthor(item)}${categories}
    </item>`;
}

export function rssXml(config: BlogConfig, selfUrl: string, blogUrl: string, items: FeedItem[]): string {
  const latest = latestUpdate(items);
  return `<?xml version="1.0" encoding="UTF-8"?>
<?xml-stylesheet type="text/xsl" href="${escapeHtml(`${config.basePath}/feed.xsl`)}"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>${escapeHtml(config.siteName)}</title>
    <link>${escapeHtml(blogUrl)}</link>
    <description>${escapeHtml(config.description)}</description>
    <language>${escapeHtml(config.lang)}</language>
    <lastBuildDate>${rfc822(latest)}</lastBuildDate>
    <atom:link href="${escapeHtml(selfUrl)}" rel="self" type="application/rss+xml"/>
${items.map(rssItem).join("\n")}
  </channel>
</rss>
`;
}

function atomEntry(item: FeedItem): string {
  const categories = item.categories.map((category) => `\n    <category term="${escapeHtml(category)}"/>`).join("");
  return `  <entry>
    <title>${escapeHtml(item.title)}</title>
    <link href="${escapeHtml(item.link)}"/>
    <id>${escapeHtml(item.guid)}</id>
    <summary>${escapeHtml(item.description)}</summary>
    <content type="html"><![CDATA[${cleanXml(item.html).replace(/]]>/g, "]]]]><![CDATA[>")}]]></content>
    <published>${item.pubDate}T00:00:00Z</published>
    <updated>${item.updated ?? item.pubDate}T00:00:00Z</updated>
    <author><name>${escapeHtml(item.authorName)}</name></author>${categories}
  </entry>`;
}

export function atomXml(config: BlogConfig, selfUrl: string, blogUrl: string, items: FeedItem[]): string {
  const latest = latestUpdate(items);
  return `<?xml version="1.0" encoding="UTF-8"?>
<?xml-stylesheet type="text/xsl" href="${escapeHtml(`${config.basePath}/feed.xsl`)}"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${escapeHtml(config.siteName)}</title>
  <link href="${escapeHtml(blogUrl)}"/>
  <link rel="self" href="${escapeHtml(selfUrl)}"/>
  <id>${escapeHtml(blogUrl)}</id>
  <updated>${latest}T00:00:00Z</updated>
  <subtitle>${escapeHtml(config.description)}</subtitle>
${items.map(atomEntry).join("\n")}
</feed>
`;
}

export function feedXsl(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:atom="http://www.w3.org/2005/Atom" exclude-result-prefixes="atom">
  <xsl:output method="html" encoding="UTF-8"/>
  <xsl:template match="/">
    <html><head><title><xsl:value-of select="rss/channel/title | atom:feed/atom:title"/> — feed</title>
    <meta name="viewport" content="width=device-width, initial-scale=1"/>
    <style>body{font-family:system-ui,sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem;line-height:1.6}li{margin:.5rem 0}</style>
    </head><body>
    <h1><xsl:value-of select="rss/channel/title | atom:feed/atom:title"/> — feed</h1>
    <p><xsl:value-of select="rss/channel/description | atom:feed/atom:subtitle"/></p>
    <ul><xsl:for-each select="rss/channel/item | atom:feed/atom:entry">
      <li><a><xsl:attribute name="href"><xsl:value-of select="link | atom:link[not(@rel) or @rel='alternate']/@href"/></xsl:attribute><xsl:value-of select="title | atom:title"/></a><br/><xsl:value-of select="description | atom:summary"/></li>
    </xsl:for-each></ul>
    </body></html>
  </xsl:template>
</xsl:stylesheet>
`;
}
