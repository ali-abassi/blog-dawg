import { directoryAssetIssues } from "./directory-seo.js";
import { renderDirectory } from "./directory.js";
import { renderSearchPage } from "./search-page.js";
import { renderedSeoIssues } from "./seo.js";
import { documentGates, linkGates, linkWarnings } from "./linkgates.js";
import { contentGates } from "./gates.js";
import { growthIssues } from "./growth.js";
import { infographicIssues } from "./infographic.js";
import { extraPaths, themeAssetIssues } from "./emit.js";
import { canonicalPath, pagePath } from "./urls.js";
import { homePath, renderHome, renderPost } from "./pages.js";
import { renderAuthor, renderFamilyHub, renderHub, renderNotFound, renderRow, renderStatic, renderTag } from "./pages2.js";
import { latestCount } from "./pagebits.js";
import type { FamilyDef } from "./family.js";
import type { GateIssue, GateReport, Post } from "./types.js";
import { publishedHubs, publishedPosts, publishedRows, type Site } from "./site.js";

export interface RenderedSite {
  pages: Map<string, string>;
  omitted: string[];
  report: GateReport;
  known: Set<string>;
  skip: Set<string>;
  kept: Site;
}

type Doc = { path: string; html: string };

function homeDocs(site: Site, count: number): Doc[] {
  const docs: Doc[] = [];
  const total = latestCount(Math.max(0, count - 1));
  for (let page = 1; page <= total; page += 1) docs.push(renderHome(site, page));
  return docs;
}

function coreDocs(site: Site, posts: Post[]): Doc[] {
  return [...homeDocs(site, posts.length), ...posts.map((post) => renderPost(site, post))];
}

function indexDocs(site: Site): Doc[] {
  const docs: Doc[] = [];
  for (const hub of publishedHubs(site)) docs.push(...hubDocs(site, hub.key));
  for (const author of site.authors) docs.push(...authorDocs(site, author.id));
  for (const tag of siteTags(site)) docs.push(...tagDocs(site, tag));
  return docs;
}

function oneFamilyDocs(site: Site, family: FamilyDef): Doc[] {
  const directory = site.config.directories?.find(directory => directory.family === family.name);
  if (directory) return renderDirectory(site, directory);
  const rows = publishedRows(site).filter((row) => row.family === family.name);
  if (rows.length === 0) return [];
  return [renderFamilyHub(site, family, rows), ...rows.map((row) => renderRow(site, family, row))];
}

function familyDocs(site: Site): Doc[] {
  const docs: Doc[] = [];
  for (const family of site.families) docs.push(...oneFamilyDocs(site, family));
  return docs;
}

function pageEntries(site: Site): Doc[] {
  return [
    ...coreDocs(site, publishedPosts(site)),
    ...indexDocs(site),
    ...familyDocs(site),
    ...renderSearchPage(site),
    ...site.pages.map((page) => renderStatic(site, page)),
  ];
}

function hubDocs(site: Site, key: string): { path: string; html: string }[] {
  const hub = site.hubs.find((entry) => entry.key === key);
  if (!hub) return [];
  const entries = hub.posts.filter((post) => !post.draft && !post.noindex).length
    + hub.rows.filter((row) => !row.draft && !row.noindex).length;
  const total = Math.max(1, Math.ceil(entries / 10));
  const docs: { path: string; html: string }[] = [];
  for (let page = 1; page <= total; page += 1) docs.push(renderHub(site, hub, page));
  return docs;
}

function authorDocs(site: Site, id: string): { path: string; html: string }[] {
  const author = site.authors.find((entry) => entry.id === id);
  if (!author) return [];
  const total = Math.max(1, Math.ceil(author.posts.filter((post) => !post.draft && !post.noindex).length / 10));
  const docs: { path: string; html: string }[] = [];
  for (let page = 1; page <= total; page += 1) docs.push(renderAuthor(site, author, page));
  return docs;
}

export function siteTags(site: Site): string[] {
  const tags = new Set<string>();
  for (const post of publishedPosts(site)) {
    for (const tag of post.tags) tags.add(tag);
  }
  return [...tags].sort();
}

function tagDocs(site: Site, tag: string): { path: string; html: string }[] {
  const posts = publishedPosts(site).filter((post) => post.tags.includes(tag));
  if (posts.length < 3) return [];
  const total = Math.max(1, Math.ceil(posts.length / 10));
  const docs: { path: string; html: string }[] = [];
  for (let page = 1; page <= total; page += 1) docs.push(renderTag(site, tag, posts, page));
  return docs;
}

function skipPaths(site: Site): Set<string> {
  const config = site.config;
  const skip = new Set<string>([config.homeUrl, config.cta.linkHref]);
  for (const link of config.navLinks) skip.add(link.href);
  skip.delete("");
  return skip;
}

function linkReport(site: Site, pages: Map<string, string>, known: Set<string>, skip: Set<string>): GateReport {
  const config = site.config;
  const errors = linkGates(config, pages, known, skip, new Set([homePath(site, 1)]));
  return { errors, warnings: linkWarnings(pages, homePath(site, 1)) };
}

function pruneSite(site: Site, failed: Set<string>): { kept: Site; pruned: string[] } {
  const config = site.config;
  const urlOf = (rel: string): string => canonicalPath(config, pagePath(config, rel));
  const pruned: string[] = [];
  const posts = site.posts.filter((post) => {
    if (post.draft || post.noindex || !failed.has(urlOf(post.slug))) return true;
    pruned.push(urlOf(post.slug));
    return false;
  });
  const rows = site.rows.filter((row) => {
    if (row.draft || row.noindex || !failed.has(urlOf(row.path))) return true;
    pruned.push(urlOf(row.path));
    return false;
  });
  const retainedPosts = new Set(posts), retainedRows = new Set(rows);
  const hubs = site.hubs.map((hub) => ({
    ...hub,
    posts: hub.posts.filter((post) => retainedPosts.has(post)),
    rows: hub.rows.filter((row) => retainedRows.has(row)),
  }));
  const authors = site.authors.filter((author) => {
    const path = urlOf(`author/${author.id}`);
    if (!failed.has(path)) return true;
    pruned.push(path);
    return false;
  })
    .map((author) => ({ ...author, posts: author.posts.filter((post) => retainedPosts.has(post)) }));
  const pages = site.pages.filter((page) => {
    const path = urlOf(page.slug);
    if (!failed.has(path)) return true;
    pruned.push(path);
    return false;
  });
  const hubFlags = config.hubs.map((hub) => {
    if (!failed.has(urlOf(hub.key))) return hub;
    pruned.push(urlOf(hub.key));
    return { ...hub, published: false };
  });
  return { kept: { ...site, config: { ...config, hubs: hubFlags }, posts, rows, hubs, authors, pages }, pruned };
}

export function renderAll(site: Site, extras: Set<string>): RenderedSite {
  const content = contentGates(site);
  const directoryAssets = directoryAssetIssues(site);
  content.errors.push(...directoryAssets.errors);
  content.warnings.push(...directoryAssets.warnings);
  content.errors.push(...themeAssetIssues(site));
  content.errors.push(...growthIssues(site.root, site.config));
  content.errors.push(...infographicIssues(site.root, site.config, site.posts));
  const failed = new Set(content.errors.map((error) => error.path));
  const initial = pruneSite(site, failed);
  let kept = initial.kept;

  const originalExtras = extraPaths(site);
  const customExtras = [...extras].filter((path) => !originalExtras.has(path));
  const omitted = new Set(initial.pruned);
  let current = new Map<string, string>();
  let known = new Set<string>();
  let skip = new Set<string>();
  const linkErrors: GateIssue[] = [];
  const linkWarnings: GateIssue[] = [];
  const seen = (list: GateIssue[], item: GateIssue): boolean =>
    list.some((known) => known.code === item.code && known.path === item.path && known.message === item.message);
  for (;;) {
    const entries = pageEntries(kept).filter(doc => !failed.has(doc.path));
    const paths = new Set<string>();
    let collision = false;
    for (const doc of entries) {
      if (paths.has(doc.path)) {
        collision = true; failed.add(doc.path); omitted.add(doc.path);
        linkErrors.push({ code: "DUP-PATH", path: doc.path, message: "Multiple pages claim the same output path. Rename the conflicting entry, directory or hub." });
      }
      paths.add(doc.path);
    }
    if (collision) { kept = pruneSite(kept, failed).kept; continue; }
    current = new Map(entries.filter(doc => !failed.has(doc.path)).map(doc => [doc.path, doc.html]));
    known = new Set([...current.keys(), ...extraPaths(kept), ...customExtras].filter((path) => !failed.has(path)));
    skip = new Set([...skipPaths(kept)].filter((path) => !failed.has(path)));

    const documents = [...documentGates(kept.config, current, new Map(kept.posts.filter(post => post.canonicalUrl).map(post => [canonicalPath(kept.config, pagePath(kept.config, post.slug)), post.canonicalUrl]))), ...renderedSeoIssues(kept, current)];
    const link = documents.length > 0 ? { errors: documents, warnings: [] } : linkReport(kept, current, known, skip);
    linkErrors.push(...link.errors.filter((error) => !seen(linkErrors, error)));
    linkWarnings.push(...link.warnings.filter((warning) => !seen(linkWarnings, warning)));
    if (link.errors.length === 0) break;

    for (const error of link.errors) { failed.add(error.path); omitted.add(error.path); }
    kept = pruneSite(kept, failed).kept;
  }
  return {
    pages: current,
    omitted: [...omitted],
    report: { errors: [...content.errors, ...linkErrors], warnings: [...content.warnings, ...linkWarnings] },
    known,
    skip,
    kept,
  };
}

export function notFoundDoc(site: Site): { path: string; html: string } {
  return renderNotFound(site);
}
