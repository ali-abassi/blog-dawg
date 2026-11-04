import { accentAttr } from "./accent.js";
import { type HeadImage, type HeadInput } from "./head.js";
import { cssHref, document, homeHref, postMeta, siteFooter, siteHeader, type FooterLink } from "./theme.js";
import { thumbAttr } from "./thumbs.js";
import { canonicalPath, pagePath, pageUrl } from "./urls.js";
import { escapeAttr, escapeHtml } from "./util.js";
import type { BlogConfig, GeneratedRow, HubConfig, Post } from "./types.js";
import type { Site } from "./site.js";

export const PER_PAGE = 10;
export const LATEST_PER_PAGE = 6;

export interface CoverArt {
  src: string;
  alt: string;
  thumb?: number;
}

export function postCover(post: Post): CoverArt | null {
  if (post.cover === "") return null;
  return { src: post.cover, alt: post.coverAlt === "" ? post.title : post.coverAlt };
}

export function postHub(config: BlogConfig, post: Post): HubConfig | null {
  for (const key of [...post.hubs, post.cluster]) {
    const hub = config.hubs.find((entry) => entry.key === key);
    if (hub) return hub;
  }
  return null;
}

export function postHubName(config: BlogConfig, post: Post): string {
  return postHub(config, post)?.name ?? "";
}

export function postAccentAttr(config: BlogConfig, post: Post): string {
  const hub = postHub(config, post);
  return hub ? ` ${accentAttr(hub.accent)}` : "";
}

export function hubChip(config: BlogConfig, hub: HubConfig, link: boolean): string {
  const label = escapeHtml(hub.name);
  if (!link || !hub.published) return `<span class="bk-chip" ${accentAttr(hub.accent)}>${label}</span>`;
  const href = canonicalPath(config, pagePath(config, hub.key));
  return `<a class="bk-chip" ${accentAttr(hub.accent)} href="${escapeAttr(href)}">${label}</a>`;
}

export function postChip(config: BlogConfig, post: Post): string {
  const hub = postHub(config, post);
  return hub ? hubChip(config, hub, false) : "";
}

function fallbackLogo(config: BlogConfig): string {
  if (config.brand.logo === "") return "";
  return `<img class="bk-fallback-logo" src="${escapeAttr(config.brand.logo)}" alt="">`;
}

function fallbackArt(config: BlogConfig, label: string): string {
  return `<span class="bk-fallback" aria-hidden="true">${fallbackLogo(config)}<span class="bk-fallback-label">${escapeHtml(label)}</span></span>`;
}

export function cardArt(config: BlogConfig, cover: CoverArt | null, label: string, eager: boolean): string {
  if (!cover) return fallbackArt(config, label);
  const loading = eager ? `loading="eager" fetchpriority="high"` : `loading="lazy" decoding="async"`;
  const thumb = cover.thumb === undefined ? "" : `${thumbAttr(cover.thumb)} `;
  return `<img class="bk-cover" src="${escapeAttr(cover.src)}" alt="${escapeAttr(cover.alt)}" ${thumb}${loading}>`;
}

export function ogFile(kind: string, key: string): string {
  return `og/${kind}-${key}.png`;
}

export function rowOgFile(config: BlogConfig, family: string, slug: string): string {
  return config.directories?.some(directory => directory.family === family && directory.socialImage === "directory")
    ? ogFile("family", family) : ogFile(family, slug);
}

export function ogImage(config: BlogConfig, file: string, alt: string): HeadImage {
  const base = config.basePath === "" ? "" : config.basePath;
  return { url: `${config.origin}${base}/${file}`, alt, width: 1200, height: 630 };
}

export function baseHead(config: BlogConfig, input: Omit<HeadInput, "cssHref" | "markdownHref"> & { markdownHref?: string }): HeadInput {
  return { markdownHref: "", ...input, cssHref: cssHref(config) };
}

export function twinHref(config: BlogConfig, rel: string): string {
  const base = config.basePath === "" ? "" : config.basePath;
  return `${config.origin}${base}/${rel}.md`;
}

export function shell(config: BlogConfig, root: string, override: string, head: string, main: string, footer: FooterLink[], wide: boolean): string {
  return document(config, root, override, {
    head,
    header: siteHeader(config),
    main,
    footer: siteFooter(config, footer),
  }, wide);
}

export function footerLinks(site: Site): FooterLink[] {
  const config = site.config;
  const hubs = config.hubs
    .filter((hub) => hub.published)
    .map((hub) => ({ href: canonicalPath(config, pagePath(config, hub.key)), label: hub.name }));
  const families = site.families
    .filter((family) => site.rows.some((row) => row.family === family.name && !row.draft && !row.noindex))
    .map((family) => ({ href: canonicalPath(config, pagePath(config, hubBase(family.urlPattern))), label: config.directories?.find(directory => directory.family === family.name)?.title ?? familyLabel(family.name) }));
  const pages = site.pages.map((page) => ({ href: canonicalPath(config, pagePath(config, page.slug)), label: page.title }));
  const authors = site.authors.map((author) => ({ href: canonicalPath(config, pagePath(config, `author/${author.id}`)), label: author.name }));
  return [
    { href: homeHref(config), label: "Blog home" },
    ...hubs,
    ...families,
    ...(config.directories?.some(directory => directory.search !== "off" && directory.searchProvider === "pagefind") ? [{ href: canonicalPath(config, pagePath(config, "search")), label: "Search" }] : []),
    ...pages,
    ...authors,
  ];
}

export function hubBase(urlPattern: string): string {
  const base = urlPattern.split("/")[0] ?? "";
  if (base === "" || base.includes("{") || base.includes("}")) {
    throw new Error(`family urlPattern must start with "<name>/…", got "${urlPattern}".`);
  }
  return base;
}

export function familyLabel(name: string): string {
  const labels: Record<string, string> = {
    examples: "Examples", comparison: "Comparisons", alternatives: "Alternatives", "how-to": "How-to guides", glossary: "Glossary",
  };
  return labels[name] ?? name.charAt(0).toUpperCase() + name.slice(1);
}

export function postCard(config: BlogConfig, post: Post): string {
  const href = canonicalPath(config, pagePath(config, post.slug));
  return `<li>${postChip(config, post)}<h3><a href="${escapeAttr(href)}">${escapeHtml(post.title)}</a></h3><p>${escapeHtml(post.description)}</p>${postMeta(post.date, post.minutes, post.updated)}</li>`;
}

export function postTile(config: BlogConfig, post: Post): string {
  const href = canonicalPath(config, pagePath(config, post.slug));
  const art = cardArt(config, postCover(post), postHubName(config, post), false);
  return `<li><a href="${escapeAttr(href)}"${postAccentAttr(config, post)}>${art}<div class="bk-tile-body">${postChip(config, post)}<strong>${escapeHtml(post.title)}</strong><span>${escapeHtml(post.description)}</span>${postMeta(post.date, post.minutes, post.updated)}</div></a></li>`;
}

export function rowCard(config: BlogConfig, row: GeneratedRow): string {
  const href = canonicalPath(config, pagePath(config, row.path));
  return `<li><h3><a href="${escapeAttr(href)}">${escapeHtml(row.title)}</a></h3><p>${escapeHtml(row.description)}</p><p class="bk-meta">Snapshot ${escapeHtml(row.snapshot)}</p></li>`;
}

export function pageSlice<T>(items: T[], page: number): T[] {
  return items.slice((page - 1) * PER_PAGE, page * PER_PAGE);
}

export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PER_PAGE));
}

export function latestSlice(posts: Post[], page: number): Post[] {
  return posts.slice((page - 1) * LATEST_PER_PAGE, page * LATEST_PER_PAGE);
}

export function latestCount(total: number): number {
  return Math.max(1, Math.ceil(total / LATEST_PER_PAGE));
}

export function postUrl(config: BlogConfig, post: Post): string {
  return pageUrl(config, post.slug);
}

export function authorNames(site: Site, post: Post): { id: string; name: string }[] {
  return post.authors.map((id) => {
    const author = site.config.authors.find((entry) => entry.id === id);
    return { id, name: author?.name ?? id };
  });
}

function bylineAvatar(site: Site, id: string): string {
  const author = site.config.authors.find((entry) => entry.id === id);
  if (!author || author.avatar === "") return "";
  return `<img class="bk-byline-avatar" src="${escapeAttr(author.avatar)}" alt="" width="40" height="40" decoding="async">`;
}

export function byline(site: Site, post: Post): string {
  const names = authorNames(site, post);
  if (names.length === 0) return "";
  const first = names[0];
  const avatar = first ? bylineAvatar(site, first.id) : "";
  const links = names.map((author) => {
    const href = canonicalPath(site.config, pagePath(site.config, `author/${author.id}`));
    return `<a href="${escapeAttr(href)}">${escapeHtml(author.name)}</a>`;
  });
  return `<p class="bk-byline">By ${avatar}${links.join(", ")}</p>`;
}

export function relatedPosts(site: Site, post: Post): Post[] {
  const keys = new Set([...post.hubs, post.cluster]);
  return site.posts
    .filter((other) => !other.draft && !other.noindex && other.slug !== post.slug)
    .filter((other) => other.hubs.some((hub) => keys.has(hub)) || keys.has(other.cluster))
    .slice(0, 3);
}

export function chronological(site: Site, post: Post): { prev: Post | null; next: Post | null } {
  const pubs = site.posts.filter((entry) => !entry.draft && !entry.noindex);
  const index = pubs.findIndex((entry) => entry.slug === post.slug);
  return { prev: pubs[index + 1] ?? null, next: pubs[index - 1] ?? null };
}

export function prevNextNav(config: BlogConfig, prev: Post | null, next: Post | null): string {
  if (!prev && !next) return "";
  const link = (post: Post, rel: string, label: string) => {
    const href = canonicalPath(config, pagePath(config, post.slug));
    return `<a href="${escapeAttr(href)}" rel="${rel}">${label}: ${escapeHtml(post.title)}</a>`;
  };
  return `<nav class="bk-pagination" aria-label="More posts"><span>${prev ? link(prev, "prev", "← Older") : ""}</span><span>${next ? link(next, "next", "Newer →") : ""}</span></nav>`;
}

export function tagLinks(site: Site, tags: string[]): string {
  const pubs = site.posts.filter((post) => !post.draft && !post.noindex);
  const chips = tags.flatMap((tag) => {
    if (pubs.filter((post) => post.tags.includes(tag)).length < 3) return [];
    const href = canonicalPath(site.config, pagePath(site.config, `tag/${tag}`));
    return [`<li><a href="${escapeAttr(href)}">${escapeHtml(tag)}</a></li>`];
  });
  if (chips.length === 0) return "";
  return `<ul class="bk-tags" aria-label="Tags">${chips.join("")}</ul>`;
}

export function filedUnder(site: Site, keys: string[]): string {
  const hubs = [...new Set(keys)].flatMap((key) => {
    const hub = site.config.hubs.find((entry) => entry.key === key && entry.published);
    return hub ? [hubChip(site.config, hub, true)] : [];
  });
  if (hubs.length === 0) return "";
  return `<footer class="bk-filed"><p>Filed under ${hubs.join(" ")}</p></footer>`;
}
