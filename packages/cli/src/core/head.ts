import { escapeAttr, escapeHtml } from "./util.js";
import { jsonLdTag } from "./schema.js";
import type { BlogConfig, JsonLd } from "./types.js";

export interface HeadImage {
  url: string;
  alt: string;
  width: number;
  height: number;
}

export interface HeadInput {
  title: string;
  description: string;
  canonical: string;
  type: "website" | "article";
  published: string;
  modified: string;
  image: HeadImage;
  jsonLd: JsonLd[];
  noindex: boolean;
  noindexFollow?: boolean;
  paged: boolean;
  iconHref: string;
  cssHref: string;
  markdownHref: string;
}

export function titleWithSite(page: string, site: string): string {
  const full = `${page} | ${site}`;
  if (full.length <= 60) return full;
  return page;
}

function meta(attribute: "name" | "property", key: string, value: string): string {
  return `<meta ${attribute}="${key}" content="${escapeAttr(value)}">`;
}

export function robotsDirectives(config: BlogConfig): string {
  const robots = config.robots ?? { maxImagePreview: "large" };
  const directives = ["index", "follow", `max-image-preview:${robots.maxImagePreview}`];
  if (robots.maxSnippet !== undefined) directives.push(`max-snippet:${robots.maxSnippet}`);
  if (robots.maxVideoPreview !== undefined) directives.push(`max-video-preview:${robots.maxVideoPreview}`);
  return directives.join(", ");
}

function indexTags(config: BlogConfig, input: HeadInput): string[] {
  if (input.noindex) return input.noindexFollow
    ? [meta("name", "robots", "noindex, follow"), `<link rel="canonical" href="${escapeAttr(input.canonical)}">`]
    : [meta("name", "robots", "noindex, nofollow")];
  return [
    meta("name", "robots", robotsDirectives(config)),
    `<link rel="canonical" href="${escapeAttr(input.canonical)}">`,
  ];
}

function verificationTags(config: BlogConfig): string[] {
  const names: Record<string, string> = {
    google: "google-site-verification",
    bing: "msvalidate.01",
    yandex: "yandex-verification",
    naver: "naver-site-verification",
  };
  const tags: string[] = [];
  for (const [engine, content] of Object.entries(config.verification)) {
    const name = names[engine];
    if (name && content !== "") tags.push(meta("name", name, content));
  }
  return tags;
}

function articleTags(input: HeadInput): string[] {
  if (input.type !== "article") return [];
  const tags: string[] = [];
  if (input.published !== "") tags.push(meta("property", "article:published_time", input.published));
  if (input.modified !== "" && input.modified !== input.published) {
    tags.push(meta("property", "article:modified_time", input.modified));
  }
  return tags;
}

export function headTags(config: BlogConfig, input: HeadInput): string {
  const title = input.title.trim();
  const description = input.description.trim();
  const basePath = config.basePath === "" ? "" : config.basePath;
  const tags = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    meta("name", "description", description),
    `<link rel="stylesheet" href="${escapeAttr(input.cssHref)}">`,
    ...(input.iconHref === "" ? [] : [`<link rel="icon" href="${escapeAttr(input.iconHref)}">`]),
    ...indexTags(config, input),
    ...verificationTags(config),
    meta("property", "og:type", input.type),
    meta("property", "og:site_name", config.siteName),
    meta("property", "og:title", title),
    meta("property", "og:description", description),
    meta("property", "og:url", input.canonical),
    meta("property", "og:image", input.image.url),
    meta("property", "og:image:width", String(input.image.width)),
    meta("property", "og:image:height", String(input.image.height)),
    meta("property", "og:image:alt", input.image.alt),
    ...articleTags(input),
    meta("name", "twitter:card", "summary_large_image"),
    meta("name", "twitter:title", title),
    meta("name", "twitter:description", description),
    meta("name", "twitter:image", input.image.url),
    meta("name", "twitter:image:alt", input.image.alt),
    `<link rel="alternate" type="application/rss+xml" title="${escapeAttr(config.siteName)}" href="${escapeAttr(`${config.origin}${basePath}/feed.xml`)}">`,
    `<link rel="alternate" type="application/atom+xml" title="${escapeAttr(config.siteName)}" href="${escapeAttr(`${config.origin}${basePath}/atom.xml`)}">`,
    ...(input.markdownHref === "" ? [] : [`<link rel="alternate" type="text/markdown" href="${escapeAttr(input.markdownHref)}">`]),
    `<link rel="sitemap" type="application/xml" href="${escapeAttr(`${config.origin}${basePath}/sitemap.xml`)}">`,
    `<link rel="describedby" type="text/plain" href="${escapeAttr(`${config.origin}${basePath}/llms.txt`)}">`,
    ...(input.paged ? [] : input.jsonLd.map(jsonLdTag)),
  ];
  return tags.join("\n    ");
}
