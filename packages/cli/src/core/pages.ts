import { renderArticleTools } from "./article-tools.js";
import { accentAttr } from "./accent.js";
import { articleBody, articleContents } from "./article.js";
import { renderCampaign, renderOptin } from "./growth.js";
import { renderInfographic } from "./infographic.js";
import { renderImageSlot } from "./images.js";
import { coverIdentity, coverSize } from "./cover.js";
import { headTags, titleWithSite } from "./head.js";
import { blogNode, blogPosting, breadcrumbList, organizationNode } from "./schema.js";
import { breadcrumb, homeHref, paginationNav, postMeta, shareLinks } from "./theme.js";
import { absoluteUrl, canonicalPath, pagePath, pageUrl } from "./urls.js";
import { escapeAttr, escapeHtml } from "./util.js";
import {
  baseHead, byline, cardArt, chronological, familyLabel, filedUnder, footerLinks, hubBase, hubChip, latestCount, latestSlice, ogFile, ogImage,
  postAccentAttr, postCard, postChip, postCover, postHub, postHubName, postTile, postUrl, prevNextNav, relatedPosts, shell, tagLinks, twinHref,
} from "./pagebits.js";
import { CARD_WIDTH, TILE_WIDTH, thumbAttr } from "./thumbs.js";
import type { BlogConfig, HubPageModel, JsonLd, Post } from "./types.js";
import { publishedHubs, publishedPosts, publishedRows, type Site } from "./site.js";

function featuredPost(posts: Post[]): Post | null {
  return posts.find((post) => post.featured) ?? posts[0] ?? null;
}

function evergreen(site: Site, exclude: string): Post[] {
  const pubs = publishedPosts(site).filter((post) => post.slug !== exclude);
  const marked = pubs.filter((post) => post.popular);
  return (marked.length > 0 ? marked : pubs).slice(0, 4);
}

function featuredBlock(site: Site, post: Post | null): string {
  if (!post) return "";
  const href = canonicalPath(site.config, pagePath(site.config, post.slug));
  const art = cardArt(site.config, postCover(post), postHubName(site.config, post), true);
  return `<section aria-labelledby="bk-featured"><h2 id="bk-featured" class="bk-group-title">Featured</h2>`
    + `<a class="bk-featured" href="${escapeAttr(href)}"${postAccentAttr(site.config, post)}>${art}<span class="bk-featured-body">${postChip(site.config, post)}<strong>${escapeHtml(post.title)}</strong><span>${escapeHtml(post.description)}</span>${postMeta(post.date, post.minutes, post.updated)}</span></a></section>`;
}

function hubArt(site: Site, hub: HubPageModel): string {
  if (hub.cover !== "") return cardArt(site.config, { src: hub.cover, alt: `${hub.name} example`, thumb: TILE_WIDTH }, hub.name, false);
  const post = hub.posts.find((entry) => !entry.draft && !entry.noindex && entry.cover !== "");
  if (post) return cardArt(site.config, postCover(post), hub.name, false);
  return cardArt(site.config, null, hub.name, false);
}

function hubCards(site: Site, hubs: HubPageModel[]): string {
  if (hubs.length === 0) return "";
  const cards = hubs.map((hub) => {
    const href = canonicalPath(site.config, pagePath(site.config, hub.key));
    const entries = hub.posts.filter(post => !post.draft && !post.noindex).length + hub.rows.filter(row => !row.draft && !row.noindex).length;
    return `<li ${accentAttr(hub.accent)}><a href="${escapeAttr(href)}">${hubArt(site, hub)}<span class="bk-hub-body"><strong>${escapeHtml(hub.name)}</strong><span>${escapeHtml(hub.blurb)}</span><span class="bk-counts">${entries} ${entries === 1 ? "entry" : "entries"}</span></span></a></li>`;
  });
  return `<section aria-labelledby="bk-hubs"><h2 id="bk-hubs" class="bk-group-title">Browse by topic</h2><ul class="bk-grid bk-hubs">${cards.join("")}</ul></section>`;
}

function familyCards(site: Site): string {
  const cards: string[] = [];
  for (const family of site.families) {
    const rows = publishedRows(site).filter((row) => row.family === family.name);
    if (rows.length === 0) continue;
    const href = canonicalPath(site.config, pagePath(site.config, hubBase(family.urlPattern)));
    cards.push(`<li><a href="${escapeAttr(href)}"><strong>${escapeHtml(site.config.directories?.find(directory => directory.family === family.name)?.title ?? familyLabel(family.name))}</strong><span class="bk-counts">${rows.length} ${rows.length === 1 ? "page" : "pages"}</span></a></li>`);
  }
  if (cards.length === 0) return "";
  return `<section aria-labelledby="bk-guides"><h2 id="bk-guides" class="bk-group-title">Guides and references</h2><ul class="bk-grid">${cards.join("")}</ul></section>`;
}

function latestList(site: Site, posts: Post[], page: number): string {
  const items = latestSlice(posts, page).map((post) => postTile(site.config, post)).join("");
  const base = pagePath(site.config, "/");
  const total = latestCount(posts.length);
  const nav = total > 1 ? paginationNav(site.config, base === "" ? "" : base, page, total) : "";
  return `<section aria-labelledby="bk-latest"><h2 id="bk-latest" class="bk-group-title">${page === 1 ? "Latest" : `Latest — page ${page}`}</h2><ul class="bk-tiles">${items}</ul>${nav}</section>`;
}

const MIN_STRIP = 4;

function stripCovers(site: Site, posts: Post[], count: number): Post[] {
  const seen = new Set<string>();
  const pictures = posts.filter((post) => {
    if (post.cover === "" || post.textCover) return false;
    const picture = coverIdentity(site, post.cover);
    if (seen.has(picture)) return false;
    seen.add(picture);
    return true;
  });
  return pictures.slice(0, count);
}

function coverStrip(site: Site, posts: Post[]): string {
  const covered = stripCovers(site, posts, site.config.home.coverStrip);
  if (covered.length < MIN_STRIP) return "";
  const items = covered.map((post, index) => {
    const { width, height } = coverSize(site, post.cover);
    const href = canonicalPath(site.config, pagePath(site.config, post.slug));
    const loading = index < 3 ? `loading="eager"` : `loading="lazy"`;
    return `<li><a href="${escapeAttr(href)}" aria-label="${escapeAttr(post.title)}" tabindex="-1"><img src="${escapeAttr(post.cover)}" alt="" width="${width}" height="${height}" ${thumbAttr(CARD_WIDTH)} ${loading} decoding="async"></a></li>`;
  });
  return `<ul class="bk-strip">${items.join("")}</ul>`;
}

function provenanceLine(site: Site): string {
  if (site.config.provenance !== "") return `<p class="bk-prov">${escapeHtml(site.config.provenance)}</p>`;
  const snapshots = publishedRows(site).map((row) => row.snapshot).sort();
  const latest = snapshots[snapshots.length - 1];
  if (!latest) return "";
  return `<p class="bk-prov">Data pages read from this blog's datasets · latest snapshot ${escapeHtml(latest)}</p>`;
}

function homeFeatured(posts: Post[], page: number): Post | null {
  if (page !== 1) return null;
  return featuredPost(posts);
}

function homeRest(posts: Post[], featured: Post | null): Post[] {
  if (!featured) return posts;
  return posts.filter((post) => post.slug !== featured.slug);
}

function homeEver(site: Site, page: number, featured: Post | null): Post[] {
  if (page !== 1) return [];
  return evergreen(site, featured ? featured.slug : "");
}

function everBlock(config: BlogConfig, ever: Post[]): string {
  if (ever.length === 0) return "";
  return `<section aria-labelledby="bk-ever"><h2 id="bk-ever" class="bk-group-title">Worth your time</h2><ul class="bk-list">${ever.map((post) => postCard(config, post)).join("")}</ul></section>`;
}

function firstOnly(page: number, html: string): string {
  return page === 1 ? html : "";
}

function homeMain(site: Site, page: number): string {
  const posts = publishedPosts(site);
  const featured = homeFeatured(posts, page);
  const latest = homeRest(posts, featuredPost(posts));
  const strip = firstOnly(page, coverStrip(site, homeRest(posts, featured)));
  const head = `<header class="bk-page-head"><h1>${escapeHtml(site.config.headline)}</h1><p class="bk-dek">${escapeHtml(site.config.description)}</p>${provenanceLine(site)}${strip}</header>`;
  return head
    + featuredBlock(site, featured)
    + (posts.length === 0 ? `<p class="bk-empty">The next good story is on its way. Come back soon.</p>` : latest.length ? latestList(site, latest, page) : "")
    + firstOnly(page, hubCards(site, publishedHubs(site)))
    + firstOnly(page, familyCards(site))
    + everBlock(site.config, homeEver(site, page, featured))
    + firstOnly(page, site.ctaHtml);
}

export function homePath(site: Site, page: number): string {
  const base = pagePath(site.config, "/");
  const raw = page === 1 ? base : `${base === "" ? "" : base}/page/${page}`;
  return canonicalPath(site.config, raw === "" ? "/" : raw);
}

export function renderHome(site: Site, page: number): { path: string; html: string } {
  const config = site.config;
  const path = homePath(site, page);
  const posts = publishedPosts(site);
  const jsonLd: JsonLd[] = [
    blogNode(config, pageUrl(config, "/"), posts.slice(0, 20).map((post) => ({ title: post.title, url: postUrl(config, post), date: post.date }))),
    organizationNode(config),
    ...(config.basePath === "" ? [{ "@type": "WebSite", name: config.siteName, url: `${config.origin}/` } as JsonLd] : []),
  ];
  const head = headTags(config, baseHead(config, {
    title: page === 1 ? titleWithSite(config.headline, config.siteName) : titleWithSite(`Latest — page ${page}`, config.siteName),
    description: config.description,
    canonical: `${config.origin}${path}`,
    type: "website",
    published: "",
    modified: "",
    image: ogImage(config, ogFile("home", "blog"), `${config.siteName} blog`),
    jsonLd,
    noindex: false,
    paged: page > 1,
    iconHref: config.brand.logo,
  }));
  return { path, html: shell(config, site.root, "home.html", head, homeMain(site, page), footerLinks(site), true) };
}

function postTrail(site: Site, post: Post): { href: string; label: string }[] {
  const hub = site.config.hubs.find((entry) => entry.published && (post.hubs.includes(entry.key) || post.cluster === entry.key));
  const trail = [{ href: homeHref(site.config), label: "Blog" }];
  if (hub) trail.push({ href: canonicalPath(site.config, pagePath(site.config, hub.key)), label: hub.name });
  trail.push({ href: "", label: post.title });
  return trail;
}

function relatedBlock(site: Site, post: Post): string {
  const related = relatedPosts(site, post);
  if (related.length === 0) return "";
  return `<aside aria-labelledby="bk-keep"><h2 id="bk-keep" class="bk-group-title">Keep reading</h2><ul class="bk-list">${related.map((entry) => postCard(site.config, entry)).join("")}</ul></aside>`;
}

function howMadeBlock(post: Post): string {
  if (post.howMade === "") return "";
  return `<aside class="bk-callout"><p><strong>How this was made:</strong> ${escapeHtml(post.howMade)}</p></aside>`;
}

function postEyebrow(site: Site, post: Post): string {
  const hub = postHub(site.config, post);
  return hub ? `<p class="bk-eyebrow">${hubChip(site.config, hub, true)}</p>` : "";
}

function postHero(site: Site, post: Post): string {
  const cover = postCover(post);
  if (!cover) return "";
  const { width, height } = coverSize(site, cover.src);
  return `<figure class="bk-hero"${postAccentAttr(site.config, post)}><img src="${escapeAttr(cover.src)}" alt="${escapeAttr(cover.alt)}" width="${width}" height="${height}" loading="eager" fetchpriority="high" decoding="async"></figure>`;
}

export function renderPost(site: Site, post: Post): { path: string; html: string } {
  const config = site.config;
  const path = canonicalPath(config, pagePath(config, post.slug));
  const url = `${config.origin}${path}`;
  const trail = postTrail(site, post);
  const schemaTrail = trail.map((crumb) => ({ name: crumb.label, path: crumb.href === "" ? null : `${config.origin}${crumb.href}` }));
  const cover = post.cover === "" ? ogImage(config, ogFile("post", post.slug), post.title) : { url: absoluteUrl(config, post.cover), alt: post.coverAlt, ...coverSize(site, post.cover) };
  const head = headTags(config, baseHead(config, {
    title: titleWithSite(post.title, config.siteName),
    description: post.description,
    canonical: post.canonicalUrl !== "" ? post.canonicalUrl : url,
    type: "article",
    published: post.date,
    modified: post.updated,
    image: cover,
    jsonLd: [blogPosting(config, post, post.canonicalUrl || url, cover.url), breadcrumbList(schemaTrail)],
    noindex: post.noindex,
    paged: false,
    iconHref: config.brand.logo,
    markdownHref: twinHref(config, post.slug),
  }));
  const { prev, next } = chronological(site, post);
  const infographic = renderInfographic(site.root, config, post);
  const optin = renderOptin(site.root, config, post);
  const extras = [...(infographic ? [{ id: `bk-visual-${post.slug}`, label: "The visual summary" }] : []), ...(optin ? [{ id: "reader-resource", label: "Reader resource" }] : [])];
  const contents = config.article?.contents === false ? "" : articleContents(post.html, extras);
  const tools = renderArticleTools(config, post);
  const guide = config.theme === "guide";
  const hero = postHero(site, post);
  const authoredBody = guide ? articleBody(post.html, hero, "") : post.html;
  const body = `<div class="bk-body">${articleBody(authoredBody, renderCampaign(site.root, config, post, "after-intro"), renderCampaign(site.root, config, post, "mid-article"), renderImageSlot(site.root, config, post), infographic, config.article?.infographicPosition ?? "mid-article")}</div>`
    + howMadeBlock(post) + renderCampaign(site.root, config, post, "article-end") + optin + filedUnder(site, [...post.hubs, post.cluster]) + tagLinks(site, post.tags);
  const continuation = relatedBlock(site, post) + prevNextNav(config, prev, next) + site.ctaHtml;
  if (guide) {
    const layout = contents ? "" : " bk-guide-no-contents";
    const heading = `<div class="bk-guide-heading">${breadcrumb(trail)}<header class="bk-page-head"><h1>${escapeHtml(post.title)}</h1><p class="bk-dek">${escapeHtml(post.description)}</p><div class="bk-guide-meta">${byline(site, post)}${postMeta(post.date, post.minutes, post.updated)}</div>${tools}</header></div>`;
    const rail = contents ? `<aside class="bk-guide-rail"><div class="bk-guide-desktop-contents">${contents}</div><div class="bk-guide-mobile-contents">${articleContents(post.html, extras, false)}</div></aside>` : "";
    const progress = config.article?.readingProgress === false ? "" : `<div class="bk-reading-progress" hidden><div class="bk-reading-progress-ticks" aria-hidden="true"></div><input type="range" min="0" max="100" step="1" value="0" aria-label="Reading position" aria-orientation="vertical" aria-valuetext="0% through page" title="Drag to move through this page"></div><script src="${escapeAttr(config.basePath)}/guide-progress.js" defer></script>`;
    const main = `<article class="bk-article bk-guide-layout${layout}">${heading}${rail}<div class="bk-reading-column">${body}${shareLinks(post.title, url)}</div></article><div class="bk-guide-continuation${layout}">${continuation}</div>${progress}`;
    return { path, html: shell(config, site.root, "post.html", head, main, footerLinks(site), false) };
  }
  const main = breadcrumb(trail)
    + `<article class="bk-article"><header class="bk-page-head">${postEyebrow(site, post)}${postMeta(post.date, post.minutes, post.updated)}<h1>${escapeHtml(post.title)}</h1><p class="bk-dek">${escapeHtml(post.description)}</p>${byline(site, post)}${shareLinks(post.title, url)}${tools}</header>`
    + hero
    + `<div class="bk-reading-layout">${contents}<div class="bk-reading-column">${body}</div></div></article>`
    + continuation;
  return { path, html: shell(config, site.root, "post.html", head, main, footerLinks(site), false) };
}
