import { directoryRoutePolicy } from "./directory-routes.js";
import { directoryAlphabet, directoryBrowseListings, directoryLetter, type DirectoryBrowseListing, type DirectoryLetter } from "./directory-browse.js";
import { profileActions, profileContact, profileSchema, profileSections } from "./directory-profile.js";
import { directoryCollectionMatcher, directoryFacetFacts, directoryFacetValues, directoryLocalities } from "./directory-facets.js";
import { headTags, titleWithSite } from "./head.js";
import { baseHead, footerLinks, ogFile, ogImage, rowOgFile, shell, twinHref } from "./pagebits.js";
import { breadcrumbList, collectionPage, webPage } from "./schema.js";
import { publishedRows, type Site } from "./site.js";
import { breadcrumb, homeHref, paginationNav } from "./theme.js";
import type { DataRecord, DirectoryConfig, GeneratedRow, JsonLd } from "./types.js";
import { canonicalPath, pagePath } from "./urls.js";
import { seoHtml, seoText } from "./seo-html.js";
import { escapeAttr as attr, escapeHtml as html } from "./util.js";

export function missingDirectoryFaq(row: GeneratedRow): GeneratedRow["faq"] {
  if (!row.faq.length) return [];
  const text = seoText(seoHtml(row.html));
  return row.faq.filter(pair => !text.includes(`${pair.question} ${pair.answer}`.replace(/\s+/g, " ").trim()));
}
export function directoryLabels(directory: DirectoryConfig): { singular: string; plural: string } { return directory.labels ?? { singular: "listing", plural: "listings" }; }
export function directoryText(data: DataRecord, key: string): string { return typeof data[key] === "string" ? data[key] as string : ""; }
export function directoryEntries(site: Site, directory: DirectoryConfig): GeneratedRow[] {
  return publishedRows(site).filter(row => row.family === directory.family).sort((a, b) => a.title.localeCompare(b.title) || a.slug.localeCompare(b.slug));
}
export function directoryPath(site: Site, rel: string): string { return canonicalPath(site.config, pagePath(site.config, rel)); }
export function directoryAsset(site: Site, file: string): string { return `${site.config.basePath}/${file}`; }
export type DirectoryListing = DirectoryBrowseListing;
export function directoryListings(site: Site, directory: DirectoryConfig): DirectoryListing[] {
  return directoryBrowseListings(site.config, directory, site.rows);
}
function alphabetNav(site: Site, directory: DirectoryConfig, buckets: DirectoryLetter[], active: string): string {
  if (!buckets.length) return "";
  const links = [..."abcdefghijklmnopqrstuvwxyz", ...["0-9", "other"].filter(slug => buckets.some(bucket => bucket.slug === slug))].map(slug => {
    const bucket = buckets.find(value => value.slug === slug);
    return bucket ? `<a href="${attr(bucket.path)}" aria-label="${attr(`${bucket.label}, ${bucket.count} ${bucket.count === 1 ? directoryLabels(directory).singular : directoryLabels(directory).plural}`)}"${active === slug ? ' aria-current="page"' : ""}>${html(bucket.label)}</a>` : `<span aria-disabled="true">${slug.toUpperCase()}</span>`;
  }).join("");
  return `<nav class="bk-directory-alphabet" aria-label="Browse by name"><a href="${attr(directoryPath(site, directory.family))}"${!active ? ' aria-current="page"' : ""}>All</a>${links}</nav>`;
}
interface BrowseContext {
  categories: Map<string, string>;
  alphabet: Map<string, string>;
  footer: ReturnType<typeof footerLinks>;
  controls: Map<string, string>;
  collections: { slug: string; title: string; count: number; path: string }[];
}
function facetControls(directory: DirectoryConfig, rows: GeneratedRow[]): string {
  const counts = new Map((directory.facets ?? []).map(facet => [facet.key, new Map<string, number>()]));
  for (const row of rows) for (const [key, values] of Object.entries(directoryFacetValues(row.data))) {
    const bucket = counts.get(key);
    if (bucket) for (const value of values) bucket.set(value, (bucket.get(value) ?? 0) + 1);
  }
  return (directory.facets ?? []).map(facet => {
    const values = counts.get(facet.key)!;
    return `<details class="bk-directory-facet"><summary>${html(facet.label)}<span data-facet-selected="${attr(facet.key)}"></span></summary><fieldset><legend class="bk-sr-only">${html(facet.label)}</legend>${facet.values.map(value => `<label><input type="checkbox" name="f.${attr(facet.key)}" value="${attr(value.slug)}" data-facet="${attr(facet.key)}" data-label="${attr(value.label)}"><span>${html(value.label)}</span><span data-facet-count>${values.get(value.slug) ?? 0}</span></label>`).join("")}</fieldset></details>`;
  }).join("");
}
function browseContext(site: Site, directory: DirectoryConfig, rows: GeneratedRow[], listings: DirectoryListing[]): BrowseContext {
  const labels = directoryLabels(directory), counts = new Map<string, number>();
  for (const row of rows) {
    const category = directoryText(row.data, "category");
    if (category) counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  const groups = [{ slug: "", name: `All ${labels.plural}`, count: rows.length }, ...directory.categories.filter(group => counts.has(group.slug)).map(group => ({ ...group, count: counts.get(group.slug)! }))];
  const categories = new Map(groups.concat([{ slug: "@letter", name: "", count: 0 }]).map(active => [active.slug, groups.map(group => `<a href="${attr(directoryPath(site, `${directory.family}${group.slug ? `/category/${group.slug}` : ""}`))}"${group.slug === active.slug ? ' aria-current="page"' : ""}>${html(group.name)} <span>${group.count}</span></a>`).join("")]));
  const buckets = directoryAlphabet(site.config, directory, rows);
  const alphabet = new Map(["", ...buckets.map(bucket => bucket.slug)].map(active => [active, alphabetNav(site, directory, buckets, active)]));
  const scopes = new Map<string, GeneratedRow[]>();
  if (directory.search !== "off" && directory.facets?.length) for (const listing of listings) {
    const entries = scopes.get(listing.base) ?? []; entries.push(...listing.rows); scopes.set(listing.base, entries);
  }
  const controls = new Map([...scopes].map(([base, entries]) => [base, facetControls(directory, entries)]));
  const collections = listings.filter(listing => listing.collection && listing.page === 1).map(listing => ({ slug: listing.collection, title: listing.title, count: listing.count, path: listing.path }));
  return { categories, alphabet, controls, collections, footer: footerLinks(site) };
}
function categoryName(directory: DirectoryConfig, row: GeneratedRow): string { return directory.categories.find(category => category.slug === directoryText(row.data, "category"))?.name ?? directoryText(row.data, "type"); }
export function directoryIndex(site: Site, directory: DirectoryConfig): string {
  if (directory.search === "off") return "[]";
  const matchCollections = directoryCollectionMatcher(directory);
  return JSON.stringify(directoryEntries(site, directory).map(row => ({ title: row.title, letter: directoryLetter(row.title), facets: directoryFacetValues(row.data), collections: matchCollections(row.data), localities: directoryLocalities(row.data), description: row.description, url: directoryPath(site, row.path), category: directoryText(row.data, "category"), label: categoryName(directory, row), type: directoryText(row.data, "type"), pricing: directoryText(row.data, "pricing"), bestFor: directoryText(row.data, "bestFor"), tags: row.data.tags ?? [], location: Array.isArray(row.data.locations) && typeof row.data.locations[0] === "object" ? directoryText(row.data.locations[0], "locality") : "", keywords: [...directoryFacetFacts(row.data, directory).map(fact => `${fact.label} ${fact.value}`), ...["services", "serviceAreas", "languages", "accessibility"].flatMap(key => Array.isArray(row.data[key]) ? row.data[key] as string[] : [])], locations: Array.isArray(row.data.locations) ? row.data.locations.map(value => typeof value === "object" ? ["label", "street", "locality", "region", "postalCode", "country"].map(key => directoryText(value, key)).join(" ") : "") : [] })));
}
function card(site: Site, directory: DirectoryConfig, row: GeneratedRow): string {
  const label = categoryName(directory, row), location = Array.isArray(row.data.locations) && typeof row.data.locations[0] === "object" ? directoryText(row.data.locations[0], "locality") : "", pricing = location || directoryText(row.data, "pricing");
  return `<li class="bk-directory-item"><a href="${attr(directoryPath(site, row.path))}"><span class="bk-directory-label">${html(label || directoryLabels(directory).singular)}</span><h2>${html(row.title)}</h2><p>${html(row.description)}</p><span class="bk-directory-bottom"><span>${html(pricing || directoryText(row.data, "type") || "View details")}</span><span aria-hidden="true">→</span></span></a></li>`;
}
function head(site: Site, family: string, title: string, description: string, path: string, jsonLd: JsonLd[], row?: GeneratedRow, index = true): string {
  const directory = site.config.directories!.find(value => value.family === family)!;
  const metadata = headTags(site.config, baseHead(site.config, { title: titleWithSite(title, site.config.siteName), description, canonical: `${site.config.origin}${path}`, type: "website", published: "", modified: row?.snapshot ?? "", image: ogImage(site.config, row ? rowOgFile(site.config, row.family, row.slug) : ogFile("family", family), row && directory.socialImage === "directory" ? directory.title : title), jsonLd, noindex: !index, noindexFollow: !index, paged: false, iconHref: site.config.brand.logo, ...(row ? { markdownHref: twinHref(site.config, row.path) } : {}) }));
  return metadata + `<link rel="stylesheet" href="${attr(directoryAsset(site, "directory.css"))}">` + ["rss", "atom"].map(format => `<link rel="alternate" type="application/${format === "rss" ? "rss" : "atom"}+xml" title="${attr(directory.title)}" href="${attr(`${site.config.origin}${directoryAsset(site, `${family}/${format === "rss" ? "feed" : "atom"}.xml`)}`)}">`).join("");
}
function trail(site: Site, directory: DirectoryConfig, label = ""): { href: string; label: string }[] {
  return [{ href: homeHref(site.config), label: "Home" }, { href: label ? directoryPath(site, directory.family) : "", label: directory.title }, ...(label ? [{ href: "", label }] : [])];
}
function trailSchema(site: Site, crumbs: { href: string; label: string }[]): JsonLd {
  return breadcrumbList(crumbs.map(crumb => ({ name: crumb.label, path: crumb.href ? `${site.config.origin}${crumb.href}` : null })));
}
function renderListing(site: Site, directory: DirectoryConfig, listing: DirectoryListing, context: BrowseContext): { path: string; html: string } {
  const labels = directoryLabels(directory);
  const crumbs = trail(site, directory, listing.collection ? listing.title : listing.category ? directory.categories.find(category => category.slug === listing.category)?.name : listing.letter ? `Names: ${listing.letter.toUpperCase()}` : "");
  const categories = context.categories.get(listing.letter || listing.collection ? "@letter" : listing.category) ?? "";
  const total = listing.count;
  const heading = listing.collection ? listing.title : listing.category ? directory.categories.find(category => category.slug === listing.category)!.name : listing.letter ? `Names beginning with ${listing.letter === "other" ? "other characters" : listing.letter === "0-9" ? "a number" : listing.letter.toUpperCase()}` : directory.title;
  const title = `${listing.title}${listing.page > 1 ? ` — page ${listing.page}` : ""}`;
  const metadata = head(site, directory.family, title, listing.description, listing.path, [collectionPage(site.config, title, `${site.config.origin}${listing.path}`, listing.rows.map(row => ({ title: row.title, url: `${site.config.origin}${directoryPath(site, row.path)}` }))), trailSchema(site, crumbs)], undefined, directoryRoutePolicy(directory, listing).index);
  const intro = listing.intro ? `<div class="bk-directory-intro">${listing.intro.split(/\n\s*\n/).map(paragraph => `<p>${html(paragraph)}</p>`).join("")}</div>` : "";
  const collections = context.collections.length ? `<nav class="bk-directory-collections" aria-label="Curated collections"><span>Explore collections</span>${context.collections.map(collection => `<a href="${attr(collection.path)}"${collection.slug === listing.collection ? ' aria-current="page"' : ""}>${html(collection.title)} <span>${collection.count}</span></a>`).join("")}</nav>` : "";
  const main = `${breadcrumb(crumbs)}<section class="bk-directory" ${directory.search === "off" ? "" : `data-directory-index="${directory.searchProvider === "pagefind" ? "" : attr(directoryAsset(site, `directory-index/${directory.family}.json`))}" data-search-provider="${directory.searchProvider ?? "json"}" data-pagefind-path="${attr(directoryAsset(site, "pagefind/"))}" data-family="${attr(directory.family)}"`} data-category="${attr(listing.category)}" data-letter="${attr(listing.letter)}" data-collection="${attr(listing.collection)}" data-page-size="${directory.pageSize}" data-singular="${attr(labels.singular)}" data-plural="${attr(labels.plural)}"><header class="bk-directory-head"><p class="bk-eyebrow">${html(listing.category ? directory.title : "Directory")}</p><h1>${html(heading)}</h1><p class="bk-dek">${html(listing.description)}</p>${intro}<a class="bk-directory-feed" href="${attr(directoryAsset(site, `${directory.family}/feed.xml`))}">Follow updates via RSS ↗</a></header>${directory.search === "off" ? "" : `<form class="bk-directory-search" role="search" hidden><label for="directory-search">Find a ${html(labels.singular)}</label><div class="bk-directory-query"><input id="directory-search" type="search" placeholder="Search by name, topic or use case…" autocomplete="off" maxlength="200"><button type="reset">Clear all</button></div><div class="bk-directory-facets">${context.controls.get(listing.base) ?? ""}</div><div class="bk-directory-active" data-directory-active hidden aria-label="Active filters"></div></form>`}<nav class="bk-directory-categories" aria-label="Listing categories">${categories}</nav>${collections}${context.alphabet.get(listing.letter) ?? ""}<p class="bk-directory-status" role="status" aria-live="polite">${total} ${html(total === 1 ? labels.singular : labels.plural)}${listing.total > 1 ? ` · Page ${listing.page} of ${listing.total}` : ""}</p><div data-directory-static><ul class="bk-directory-grid">${listing.rows.map(row => card(site, directory, row)).join("")}</ul>${listing.total > 1 ? paginationNav(site.config, listing.base, listing.page, listing.total).replace("← Newer", "← Previous").replace("Older →", "Next →") : ""}</div><div data-directory-results hidden><ul class="bk-directory-grid"></ul><button type="button" data-directory-more hidden>Show more results</button></div></section>${directory.search === "off" ? "" : `<script src="${attr(directoryAsset(site, "directory.js"))}" defer></script>`}`;
  return { path: listing.path, html: shell(site.config, site.root, "directory.html", metadata, main, context.footer, true) };
}
function records(row: GeneratedRow, key: string): DataRecord[] { return Array.isArray(row.data[key]) ? (row.data[key] as DataRecord[]) : []; }
export function renderDirectoryEntry(site: Site, directory: DirectoryConfig, row: GeneratedRow, footer = footerLinks(site)): { path: string; html: string } {
  const path = directoryPath(site, row.path), crumbs = trail(site, directory, row.title), website = directoryText(row.data, "website"), image = directoryText(row.data, "image");
  const facts = [{ label: "Category", value: categoryName(directory, row) }, { label: "Best for", value: directoryText(row.data, "bestFor") }, { label: "Pricing", value: directoryText(row.data, "pricing") }, ...directoryFacetFacts(row.data, directory), ...records(row, "facts")].filter(fact => directoryText(fact, "value"));
  const related = records(row, "related"), faq = missingDirectoryFaq(row);
  const entity = profileSchema(row, `${site.config.origin}${path}`);
  const metadata = head(site, directory.family, row.title, row.description, path, [{ ...webPage(site.config, row.title, row.description, `${site.config.origin}${path}`), dateModified: row.snapshot, citation: row.sources, ...(entity ? { mainEntity: entity } : {}) }, trailSchema(site, crumbs)], row);
  const main = `${breadcrumb(crumbs)}<article class="bk-directory-detail"><header class="bk-directory-head"><p class="bk-eyebrow">${html(categoryName(directory, row) || directoryLabels(directory).singular)}</p><h1>${html(row.title)}</h1><p class="bk-dek">${html(row.description)}</p><p class="bk-prov">Last checked <time datetime="${attr(row.snapshot)}">${html(row.snapshot)}</time></p>${profileActions(row)}</header><div class="bk-directory-detail-grid"><div class="bk-directory-prose">${image ? `<img class="bk-directory-image" src="${attr(image)}" alt="${attr(directoryText(row.data, "imageAlt"))}" width="1200" height="675" decoding="async">` : ""}<div class="bk-body">${row.html}</div>${faq.length ? `<section><h2>Common questions</h2>${faq.map(pair => `<h3>${html(pair.question)}</h3><p>${html(pair.answer)}</p>`).join("")}</section>` : ""}${profileSections(row)}<section class="bk-directory-sources"><h2>Sources</h2><ul>${row.sources.map(source => `<li><a href="${attr(source)}" rel="noopener">${html(new URL(source).hostname)}<span class="bk-source-url">${html(new URL(source).pathname)}</span></a></li>`).join("")}</ul></section>${related.length ? `<section><h2>Keep exploring</h2><ul>${related.map(link => `<li><a href="${attr(directoryText(link, "href"))}">${html(directoryText(link, "label"))}</a></li>`).join("")}</ul></section>` : ""}<a class="bk-directory-back" href="${attr(directoryPath(site, directory.family))}">← Browse ${html(directory.title)}</a></div><aside class="bk-directory-facts" aria-label="Listing details">${facts.length ? `<h2>At a glance</h2><dl>${facts.map(fact => `<div><dt>${html(directoryText(fact, "label"))}</dt><dd>${html(directoryText(fact, "value"))}</dd></div>`).join("")}</dl>` : ""}${profileContact(row)}${website && directoryText(row.data, "kind") === "resource" ? `<a class="bk-button" href="${attr(website)}" rel="noopener">${html(directoryText(row.data, "websiteLabel") || "Visit website")} <span aria-hidden="true">→</span></a>` : ""}<a class="bk-directory-text-link" href="${attr(directoryAsset(site, `${row.path}.md`))}">Read as Markdown</a></aside></div></article>`;
  return { path, html: shell(site.config, site.root, "directory-entry.html", metadata, main, footer, true) };
}
export function renderDirectory(site: Site, directory: DirectoryConfig): { path: string; html: string }[] {
  const listings = directoryListings(site, directory), rows = listings.filter(listing => !listing.category && !listing.letter && !listing.collection).flatMap(listing => listing.rows), context = browseContext(site, directory, rows, listings);
  return [...listings.map(listing => renderListing(site, directory, listing, context)), ...rows.map(row => renderDirectoryEntry(site, directory, row, context.footer))];
}
