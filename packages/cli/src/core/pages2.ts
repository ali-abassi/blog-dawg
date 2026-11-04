import { accentAttr } from "./accent.js";
import { headTags, titleWithSite } from "./head.js";
import { blogPosting, breadcrumbList, collectionPage, profilePage, webPage } from "./schema.js";
import { breadcrumb, homeHref, paginationNav, shareLinks } from "./theme.js";
import { CARD_WIDTH, thumbAttr } from "./thumbs.js";
import { canonicalPath, pagePath } from "./urls.js";
import { escapeAttr, escapeHtml } from "./util.js";
import {
  baseHead, familyLabel, filedUnder, footerLinks, hubBase, ogFile, ogImage,
  pageCount, pageSlice, postCard, rowCard, shell, twinHref,
} from "./pagebits.js";
import type { AuthorPage, BlogConfig, GeneratedRow, HubPageModel, Post, StaticPage } from "./types.js";
import { publishedHubs, type Site } from "./site.js";
import type { FamilyDef } from "./family.js";

function crumbTrail(site: Site, label: string, parent?: { href: string; label: string }): { href: string; label: string }[] {
  const trail = [{ href: homeHref(site.config), label: "Blog" }];
  if (parent) trail.push(parent);
  trail.push({ href: "", label });
  return trail;
}

function schemaTrail(site: Site, trail: { href: string; label: string }[]): { name: string; path: string | null }[] {
  return trail.map((crumb) => ({ name: crumb.label, path: crumb.href === "" ? null : `${site.config.origin}${crumb.href}` }));
}

function siblingHubs(site: Site, hub: HubPageModel): string {
  const others = publishedHubs(site).filter((other) => other.key !== hub.key && other.kind === hub.kind);
  if (others.length === 0) return "";
  const items = others.map((other) => {
    const href = canonicalPath(site.config, pagePath(site.config, other.key));
    const entries = other.posts.filter(post => !post.draft && !post.noindex).length + other.rows.filter(row => !row.draft && !row.noindex).length;
    return `<li ${accentAttr(other.accent)}><a href="${escapeAttr(href)}"><strong>${escapeHtml(other.name)}</strong><span>${entries} ${entries === 1 ? "entry" : "entries"}</span></a></li>`;
  });
  return `<section aria-labelledby="bk-more"><h2 id="bk-more" class="bk-group-title">More ${escapeHtml(hub.kind === "category" ? "topics" : hub.kind + "s")}</h2><ul class="bk-rows">${items.join("")}</ul></section>`;
}

function hubFacts(hub: HubPageModel): string {
  if (hub.facts.length === 0) return "";
  const facts = hub.facts.map((fact) => `<div><dt>${escapeHtml(fact.label)}</dt><dd>${escapeHtml(fact.value)}</dd></div>`).join("");
  const provenance = hub.provenance === "" ? "" : `<p class="bk-meta">${escapeHtml(hub.provenance)}</p>`;
  return `<dl class="bk-facts">${facts}</dl>${provenance}`;
}

function hubLink(hub: HubPageModel): string {
  if (hub.link === null) return "";
  return `<p class="bk-hub-link"><a href="${escapeAttr(hub.link.href)}">${escapeHtml(hub.link.label)}</a></p>`;
}

function hubExamples(hub: HubPageModel): string {
  if (hub.examples.length === 0) return "";
  const cards = hub.examples.map((example) => `<li><a href="${escapeAttr(example.link)}">${example.image === "" ? "" : `<img src="${escapeAttr(example.image)}" alt="${escapeAttr(example.title)} example" ${thumbAttr(CARD_WIDTH)} loading="lazy" decoding="async">`}<strong>${escapeHtml(example.title)}</strong><span>${escapeHtml(example.facts)}</span><span>${escapeHtml(example.linkLabel)}</span></a></li>`).join("");
  return `<section aria-labelledby="bk-hub-examples"><h2 id="bk-hub-examples" class="bk-group-title">${escapeHtml(hub.examplesHeading)}</h2><ul class="bk-hub-examples" ${accentAttr(hub.accent)}>${cards}</ul></section>`;
}

export function renderHub(site: Site, hub: HubPageModel, page: number): { path: string; html: string } {
  const config = site.config;
  const base = pagePath(config, hub.key);
  const path = canonicalPath(config, page === 1 ? base : `${base}/page/${page}`);
  const pubs = hub.posts.filter((post) => !post.draft && !post.noindex);
  const rows = hub.rows.filter((row) => !row.draft && !row.noindex);
  const entries = [
    ...pubs.map((post) => ({ title: post.title, path: post.slug, post, row: null })),
    ...rows.map((row) => ({ title: row.title, path: row.path, post: null, row })),
  ];
  const visible = pageSlice(entries, page);
  const url = `${config.origin}${path}`;
  const trail = crumbTrail(site, hub.name);
  const head = headTags(config, baseHead(config, {
    title: titleWithSite(page === 1 ? hub.name : `${hub.name} — page ${page}`, config.siteName),
    description: hub.blurb,
    canonical: url,
    type: "website",
    published: "",
    modified: "",
    image: ogImage(config, ogFile("hub", hub.key.replace("/", "-")), hub.name),
    jsonLd: [
      collectionPage(config, hub.name, url, visible.map((entry) => ({ title: entry.title, url: `${config.origin}${canonicalPath(config, pagePath(config, entry.path))}` }))),
      breadcrumbList(schemaTrail(site, trail)),
    ],
    noindex: false,
    paged: page > 1,
    iconHref: config.brand.logo,
  }));
  const list = visible.map((entry) => entry.post ? postCard(config, entry.post) : rowCard(config, entry.row!)).join("");
  const nav = pageCount(entries.length) > 1 ? paginationNav(config, base, page, pageCount(entries.length)) : "";
  const empty = entries.length === 0 ? `<p>No entries here yet — <a href="${escapeAttr(homeHref(config))}">browse the latest</a>.</p>` : `<ul class="bk-list">${list}</ul>${nav}`;
  const main = breadcrumb(trail)
    + `<header class="bk-page-head bk-hub-head" ${accentAttr(hub.accent)}><p class="bk-eyebrow"><span class="bk-chip">${escapeHtml(hub.kind)}</span></p><h1>${escapeHtml(hub.heading)}</h1><p class="bk-dek">${escapeHtml(hub.blurb)}</p>${hubLink(hub)}${hubFacts(hub)}</header>`
    + hubExamples(hub) + empty + siblingHubs(site, hub) + site.ctaHtml;
  return { path, html: shell(config, site.root, "hub.html", head, main, footerLinks(site), hub.examples.length > 0) };
}

function authorSocials(author: AuthorPage): string {
  const links: string[] = [];
  if (author.website !== "") links.push(`<li><a href="${escapeAttr(author.website)}" rel="me noopener">Website</a></li>`);
  for (const [network, handle] of Object.entries(author.socials)) {
    links.push(`<li><a href="${escapeAttr(profileUrl(network, handle))}" rel="me noopener">${escapeHtml(network)}</a></li>`);
  }
  if (links.length === 0) return "";
  return `<ul class="bk-socials">${links.join("")}</ul>`;
}

function profileUrl(network: string, handle: string): string {
  if (handle.startsWith("http")) return handle;
  const bases: Record<string, string> = {
    x: "https://x.com/", twitter: "https://x.com/", github: "https://github.com/",
    linkedin: "https://www.linkedin.com/in/", mastodon: "", bluesky: "https://bsky.app/profile/",
  };
  return `${bases[network] ?? ""}${handle}`;
}

function pagedPath(config: BlogConfig, base: string, page: number): string {
  if (page === 1) return canonicalPath(config, base);
  return canonicalPath(config, `${base}/page/${page}`);
}

function authorBio(config: BlogConfig, author: AuthorPage): string {
  if (author.bio !== "") return author.bio;
  return `Posts by ${author.name} on the ${config.siteName} blog.`;
}

function authorAvatar(author: AuthorPage): string {
  if (author.avatar === "") return "";
  return `<img class="bk-avatar" src="${escapeAttr(author.avatar)}" alt="${escapeAttr(author.name)}" loading="eager">`;
}

function authorRole(author: AuthorPage): string {
  if (author.role === "") return "";
  const location = author.location === "" ? "" : ` · ${escapeHtml(author.location)}`;
  return `<p class="bk-author-role">${escapeHtml(author.role)}${location}</p>`;
}

function authorBody(author: AuthorPage): string {
  if (author.html === "") return "";
  return `<div class="bk-body">${author.html}</div>`;
}

function authorList(config: BlogConfig, pubs: Post[], page: number, base: string): string {
  if (pubs.length === 0) return "<p>No posts yet.</p>";
  const list = pageSlice(pubs, page).map((post) => postCard(config, post)).join("");
  const nav = pageCount(pubs.length) > 1 ? paginationNav(config, base, page, pageCount(pubs.length)) : "";
  return `<ul class="bk-list">${list}</ul>${nav}`;
}

export function renderAuthor(site: Site, author: AuthorPage, page: number): { path: string; html: string } {
  const config = site.config;
  const base = pagePath(config, `author/${author.id}`);
  const path = pagedPath(config, base, page);
  const pubs = author.posts.filter((post) => !post.draft && !post.noindex);
  const trail = crumbTrail(site, author.name);
  const head = headTags(config, baseHead(config, {
    title: titleWithSite(page === 1 ? author.name : `${author.name} — page ${page}`, config.siteName),
    description: authorBio(config, author),
    canonical: `${config.origin}${path}`,
    type: "website",
    published: "",
    modified: "",
    image: ogImage(config, ogFile("author", author.id), author.name),
    jsonLd: [profilePage(config, author.id), breadcrumbList(schemaTrail(site, trail))],
    noindex: false,
    paged: page > 1,
    iconHref: config.brand.logo,
  }));
  const main = breadcrumb(trail)
    + `<header class="bk-author-head">${authorAvatar(author)}<div><h1>${escapeHtml(author.name)}</h1>${authorRole(author)}<p>${escapeHtml(authorBio(config, author))}</p>${authorSocials(author)}</div></header>`
    + authorBody(author)
    + `<section aria-labelledby="bk-byposts"><h2 id="bk-byposts" class="bk-group-title">Posts by ${escapeHtml(author.name)}</h2>`
    + authorList(config, pubs, page, base) + "</section>"
    + site.ctaHtml;
  return { path, html: shell(config, site.root, "author.html", head, main, footerLinks(site), false) };
}

export function renderTag(site: Site, tag: string, posts: Post[], page: number): { path: string; html: string } {
  const config = site.config;
  const base = pagePath(config, `tag/${tag}`);
  const path = canonicalPath(config, page === 1 ? base : `${base}/page/${page}`);
  const pubs = posts.filter((post) => !post.draft && !post.noindex);
  const visible = pageSlice(pubs, page);
  const thin = pubs.length < 3;
  const trail = crumbTrail(site, `#${tag}`);
  const head = headTags(config, baseHead(config, {
    title: titleWithSite(`Posts tagged ${tag}${page > 1 ? ` — page ${page}` : ""}`, config.siteName),
    description: `Posts tagged ${tag} on the ${config.siteName} blog.`,
    canonical: `${config.origin}${path}`,
    type: "website",
    published: "",
    modified: "",
    image: ogImage(config, ogFile("tag", tag), `Posts tagged ${tag}`),
    jsonLd: [
      collectionPage(config, `Posts tagged ${tag}`, `${config.origin}${path}`, visible.map((post) => ({ title: post.title, url: `${config.origin}${canonicalPath(config, pagePath(config, post.slug))}` }))),
      breadcrumbList(schemaTrail(site, trail)),
    ],
    noindex: thin,
    paged: page > 1,
    iconHref: config.brand.logo,
  }));
  const list = visible.map((post) => postCard(config, post)).join("");
  const nav = pageCount(pubs.length) > 1 ? paginationNav(config, base, page, pageCount(pubs.length)) : "";
  const main = breadcrumb(trail)
    + `<header class="bk-page-head"><h1>Posts tagged “${escapeHtml(tag)}”</h1><p class="bk-dek">${pubs.length} ${pubs.length === 1 ? "post" : "posts"}</p></header>`
    + `<ul class="bk-list">${list}</ul>${nav}` + site.ctaHtml;
  return { path, html: shell(config, site.root, "tag.html", head, main, footerLinks(site), false) };
}

export function renderFamilyHub(site: Site, family: FamilyDef, rows: GeneratedRow[]): { path: string; html: string } {
  const config = site.config;
  const base = hubBase(family.urlPattern);
  const path = canonicalPath(config, pagePath(config, base));
  const pubs = rows.filter((row) => !row.draft && !row.noindex);
  const label = familyLabel(family.name);
  const trail = crumbTrail(site, label);
  const head = headTags(config, baseHead(config, {
    title: titleWithSite(`${pubs.length} ${label.toLowerCase()}`, config.siteName),
    description: `${pubs.length} ${label.toLowerCase()} from the ${config.siteName} blog.`,
    canonical: `${config.origin}${path}`,
    type: "website",
    published: "",
    modified: "",
    image: ogImage(config, ogFile("family", family.name), label),
    jsonLd: [
      collectionPage(config, label, `${config.origin}${path}`, pubs.map((row) => ({ title: row.title, url: `${config.origin}${canonicalPath(config, pagePath(config, row.path))}` }))),
      breadcrumbList(schemaTrail(site, trail)),
    ],
    noindex: false,
    paged: false,
    iconHref: config.brand.logo,
  }));
  const main = breadcrumb(trail)
    + `<header class="bk-page-head"><h1>${escapeHtml(label)}</h1><p class="bk-dek">${pubs.length} ${pubs.length === 1 ? "page" : "pages"}, each with its sources.</p></header>`
    + `<ul class="bk-list">${pubs.map((row) => rowCard(config, row)).join("")}</ul>`
    + site.ctaHtml;
  return { path, html: shell(config, site.root, "family.html", head, main, footerLinks(site), false) };
}

function rowProvenance(row: GeneratedRow): string {
  const sources = row.sources.length === 0 ? "" : `Sources: ${row.sources.map((source) => escapeHtml(source)).join(", ")} · `;
  return `<p class="bk-prov">${sources}Snapshot ${escapeHtml(row.snapshot)}</p>`;
}

function rowFaqList(row: GeneratedRow): string {
  if (row.faq.length === 0) return "";
  const items = row.faq.map((entry) => `<div class="bk-faq-item"><h3>${escapeHtml(entry.question)}</h3><p>${escapeHtml(entry.answer)}</p></div>`).join("");
  return `<section class="bk-faq" aria-label="Frequently asked questions"><h2 class="bk-group-title">Frequently asked questions</h2>${items}</section>`;
}

function siblingRows(site: Site, row: GeneratedRow): string {
  const siblings = site.rows.filter((other) => other.family === row.family && !other.draft && !other.noindex && other.slug !== row.slug).slice(0, 6);
  if (siblings.length === 0) return "";
  return `<aside aria-labelledby="bk-sib"><h2 id="bk-sib" class="bk-group-title">More ${escapeHtml(familyLabel(row.family).toLowerCase())}</h2><ul class="bk-list">${siblings.map((entry) => rowCard(site.config, entry)).join("")}</ul></aside>`;
}

export function renderRow(site: Site, family: FamilyDef, row: GeneratedRow): { path: string; html: string } {
  const config = site.config;
  const path = canonicalPath(config, pagePath(config, row.path));
  const url = `${config.origin}${path}`;
  const hubPath = canonicalPath(config, pagePath(config, hubBase(family.urlPattern)));
  const trail = crumbTrail(site, row.title, { href: hubPath, label: familyLabel(family.name) });
  const head = headTags(config, baseHead(config, {
    title: titleWithSite(row.title, config.siteName),
    description: row.description,
    canonical: url,
    type: "article",
    published: row.snapshot,
    modified: row.snapshot,
    image: ogImage(config, ogFile(family.name, row.slug), row.title),
    jsonLd: [
      blogPosting(config, { ...minimalPost(row), authors: [] }, url, `${config.origin}${config.basePath === "" ? "" : config.basePath}/${ogFile(family.name, row.slug)}`),
      breadcrumbList(schemaTrail(site, trail)),
    ],
    noindex: row.noindex,
    paged: false,
    iconHref: config.brand.logo,
    markdownHref: twinHref(config, row.path),
  }));
  const main = breadcrumb(trail)
    + `<article><header class="bk-page-head"><h1>${escapeHtml(row.title)}</h1><p class="bk-dek">${escapeHtml(row.description)}</p>${shareLinks(row.title, url)}</header>`
    + rowProvenance(row)
    + `<div class="bk-body">${row.html}</div>${rowFaqList(row)}${filedUnder(site, row.hubs)}</article>`
    + siblingRows(site, row)
    + site.ctaHtml;
  return { path, html: shell(config, site.root, "row.html", head, main, footerLinks(site), false) };
}

function minimalPost(row: GeneratedRow): Post {
  return {
    slug: row.slug, title: row.title, description: row.description, date: row.snapshot, updated: row.snapshot,
    html: row.html, source: "", words: row.words, minutes: 1, cluster: "guides", hubs: row.hubs, template: row.family,
    tags: [], authors: [], faq: row.faq, draft: row.draft, noindex: row.noindex, featured: false, popular: false,
    canonicalUrl: "", cover: "", coverAlt: "", textCover: false, howMade: "", mtime: row.snapshot,
  };
}

export function renderStatic(site: Site, page: StaticPage): { path: string; html: string } {
  const config = site.config;
  const path = canonicalPath(config, pagePath(config, page.slug));
  const url = `${config.origin}${path}`;
  const trail = crumbTrail(site, page.title);
  const head = headTags(config, baseHead(config, {
    title: titleWithSite(page.title, config.siteName),
    description: page.description,
    canonical: url,
    type: "website",
    published: "",
    modified: "",
    image: ogImage(config, ogFile("page", page.slug), page.title),
    jsonLd: [webPage(config, page.title, page.description, url), breadcrumbList(schemaTrail(site, trail))],
    noindex: false,
    paged: false,
    iconHref: config.brand.logo,
  }));
  const main = breadcrumb(trail)
    + `<article><header class="bk-page-head"><h1>${escapeHtml(page.title)}</h1></header><div class="bk-body">${page.html}</div></article>`
    + site.ctaHtml;
  return { path, html: shell(config, site.root, "page.html", head, main, footerLinks(site), false) };
}

export function renderNotFound(site: Site): { path: string; html: string } {
  const config = site.config;
  const head = headTags(config, baseHead(config, {
    title: titleWithSite("Page not found", config.siteName),
    description: "The page you asked for does not exist.",
    canonical: `${config.origin}${homeHref(config)}`,
    type: "website",
    published: "",
    modified: "",
    image: ogImage(config, ogFile("home", "blog"), config.siteName),
    jsonLd: [],
    noindex: true,
    paged: false,
    iconHref: config.brand.logo,
  }));
  const main = `<div class="bk-missing"><h1>Nothing here.</h1><p>The page moved or never existed. Start from <a href="${escapeAttr(homeHref(config))}">the blog home</a>.</p></div>`;
  return { path: "/404.html", html: shell(config, site.root, "404.html", head, main, footerLinks(site), false) };
}
