import { htmlToPageMarkdown, pageMarkdownFiles, pageMarkdownPaths } from "./page-markdown.js";
import { llmDiscovery } from "./llm-discovery.js";
import { segmentedSearchEnabled, segmentedSearchFiles } from "./search.js";
import { loadRedirects, validateRedirectTargets } from "./redirects.js";
import { directoryFeed, directoryFeedPath } from "./directory-feed.js";
import { directoryText, directoryEntries, directoryIndex, directoryListings, missingDirectoryFaq } from "./directory.js";
import { directoryIndexableBrowsePaths } from "./directory-routes.js";
import { BUILD_MANIFEST, LEGACY_BUILD_MANIFEST, finishBuildOutput, preflightBuildOutput } from "./build-output.js";
import { safeOutputFile } from "./files.js";

import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { atomXml, feedXsl, rssXml, type FeedItem } from "./feed.js";
import { ogPng, ogSvg } from "./og.js";
import { hubBase, familyLabel, ogFile, postUrl, rowOgFile } from "./pagebits.js";
import { renderNotFound, renderRow } from "./pages2.js";
import { sitemapIndex, sitemapChunks, type SitemapUrl } from "./sitemap.js";
import { cssTokens } from "./theme.js";
import { canonicalPath, outputFile, pagePath } from "./urls.js";
import type { BlogConfig, GateIssue, GeneratedRow, Post } from "./types.js";
import type { RenderedSite } from "./build.js";
import { publishedHubs, publishedPosts, publishedRows, type Site } from "./site.js";
import { ACCENT_PALETTE, accentCss } from "./accent.js";
import { infographicPaths, writeInfographics } from "./infographic.js";
import { articlePdfPath, writeArticlePdfs } from "./article-pdf.js";
import { renderPost } from "./pages.js";
import { seoClass, seoElements, seoHtml, type SeoElement } from "./seo-html.js";
import { escapeAttr, escapeHtml } from "./util.js";

function basePrefix(site: Site): string {
  return site.config.basePath === "" ? "" : site.config.basePath;
}

function feedExtraPaths(site: Site, base: string, paths: Set<string>): void {
  for (const hub of publishedHubs(site)) paths.add(canonicalPath(site.config, `${base}/${hub.key}/feed.xml`.replace("//", "/")));
}

function twinExtraPaths(site: Site, base: string, paths: Set<string>): void {
  for (const post of publishedPosts(site)) {
    paths.add(`${base}/${ogFile("post", post.slug)}`);
    paths.add(`${base}/${post.slug}.md`);
  }
  for (const row of publishedRows(site)) {
    paths.add(`${base}/${rowOgFile(site.config, row.family, row.slug)}`);
    paths.add(`${base}/${row.path}.md`);
  }
}

function ogExtraPaths(site: Site, base: string, paths: Set<string>): void {
  for (const hub of publishedHubs(site)) paths.add(`${base}/${ogFile("hub", hub.key.replace("/", "-"))}`);
  for (const author of site.authors) paths.add(`${base}/${ogFile("author", author.id)}`);
  for (const [tag, posts] of tagPosts(site)) if (posts.length >= 3) paths.add(`${base}/${ogFile("tag", tag)}`);
  paths.add(`${base}/${ogFile("home", "blog")}`);
}

function tagPosts(site: Site): Map<string, Post[]> {
  const tags = new Map<string, Post[]>();
  for (const post of publishedPosts(site)) for (const tag of new Set(post.tags)) {
    const posts = tags.get(tag) ?? [];
    posts.push(post); tags.set(tag, posts);
  }
  return tags;
}

function assetExtraPaths(site: Site, base: string, paths: Set<string>): void {
  for (const file of staticFiles(site.root)) paths.add(`${base}/${file}`);
  for (const asset of siteAssets(site)) {
    if (asset.startsWith("/")) paths.add(asset);
  }
}

export function themeAssetIssues(site: Site): GateIssue[] {
  const issues: GateIssue[] = [], files = staticFiles(site.root);
  const reserved: { path: string; setting: string }[] = [BUILD_MANIFEST, LEGACY_BUILD_MANIFEST, "blog.css", "feed.xml", "atom.xml", "feed.xsl", "search.json", "llms.txt", "404.html", "sitemap.xml", "sitemap-posts.xml", "sitemap-hubs.xml", "sitemap-authors.xml", "sitemap-pages.xml", "sitemap-rows.xml", "og", "infographics", "thumbs"].map(path => ({ path, setting: "a different static filename" }));
  if (site.config.theme === "guide" && site.config.article?.readingProgress !== false) reserved.push({ path: "guide-progress.js", setting: "article.readingProgress" });
  if (site.config.article?.listen !== false || site.config.article?.aiLinks !== false) reserved.push({ path: "article-tools.js", setting: "article.listen and article.aiLinks" });
  if (site.config.article?.downloadPdf !== false) for (const post of publishedPosts(site)) reserved.push({ path: `downloads/${post.slug}.pdf`, setting: "article.downloadPdf" });
  if (site.config.directories?.length) for (const path of ["directory.css", "directory.js", "directory-index"]) reserved.push({ path, setting: "directory assets" });
  if (segmentedSearchEnabled(site)) reserved.push({ path: "pagefind", setting: "directory.searchProvider" });
  for (const directory of site.config.directories ?? []) for (const file of ["feed.xml", "atom.xml"]) reserved.push({ path: `${directory.family}/${file}`, setting: "a different static filename" });
  for (const file of files.filter(file => /^sitemap-(?:posts|hubs|authors|pages|rows)-\d+\.xml$/i.test(file))) issues.push({ code: "theme-asset", path: `static/${file}`, message: "Numbered sitemap filenames are reserved for generated sitemap shards." });
  for (const asset of reserved) {
    const conflict = files.find(file => file.toLowerCase() === asset.path || file.toLowerCase().startsWith(`${asset.path}/`) || asset.path.startsWith(`${file.toLowerCase()}/`));
    if (conflict) issues.push({ code: "theme-asset", path: `static/${conflict}`, message: `${asset.path} is reserved for generated article features. Rename the static asset or set ${asset.setting} to false.` });
  }
  return issues;
}

export function extraPaths(site: Site): Set<string> {
  const base = basePrefix(site);
  const paths = new Set<string>([
    `${base}/blog.css`, `${base}/feed.xml`, `${base}/atom.xml`, `${base}/feed.xsl`, `${base}/search.json`, `${base}/llms.txt`,
    `${base}/sitemap.xml`, `${base}/sitemap-posts.xml`, `${base}/sitemap-hubs.xml`,
    `${base}/sitemap-authors.xml`, `${base}/sitemap-pages.xml`, `${base}/sitemap-rows.xml`,
  ]);
  if (site.config.theme === "guide" && site.config.article?.readingProgress !== false) paths.add(`${base}/guide-progress.js`);
  if (site.config.article?.listen !== false || site.config.article?.aiLinks !== false) paths.add(`${base}/article-tools.js`);
  if (site.config.article?.downloadPdf !== false) for (const post of publishedPosts(site)) paths.add(articlePdfPath(site.config, post.slug));
  for (const directory of site.config.directories ?? []) {
    if (!directoryEntries(site, directory).length) continue;
    paths.add(`${base}/directory.css`);
    for (const format of ["rss", "atom"] as const) paths.add(directoryFeedPath(site.config, directory, format));
    if (directory.search !== "off") { paths.add(`${base}/directory.js`); if (directory.searchProvider !== "pagefind") paths.add(`${base}/directory-index/${directory.family}.json`); }
    paths.add(`${base}/${ogFile("family", directory.family)}`);
  }
  if (segmentedSearchEnabled(site)) for (const file of ["directory.css", "directory.js"]) paths.add(`${base}/${file}`);
  feedExtraPaths(site, base, paths);
  twinExtraPaths(site, base, paths);
  ogExtraPaths(site, base, paths);
  assetExtraPaths(site, base, paths);
  for (const path of infographicPaths(site.config, publishedPosts(site))) paths.add(path);
  return paths;
}

function siteAssets(site: Site): string[] {
  const assets = [site.config.brand.logo, site.config.publisher.logo];
  for (const post of site.posts) {
    if (post.cover !== "") assets.push(post.cover);
  }
  for (const author of site.authors) {
    if (author.avatar !== "") assets.push(author.avatar);
  }
  return assets;
}

export function staticFiles(root: string): string[] {
  const dir = join(root, "static");
  try { lstatSync(dir); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  const out: string[] = [];
  walk(dir, "", out, new Set(), { count: 0 });
  return out;
}

function staticEntry(path: string, name: string) {
  if (/^(?:\.env.*|\.dev\.vars.*|\.git|\.blogdawg|\.blogkit|\.wrangler|node_modules|wrangler\.(?:jsonc?|toml))$/i.test(name)) throw new Error(`Private static asset is not publishable: ${name}`);
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) throw new Error(`Static assets must not contain symlinks: ${path}`);
  if (stat.isFile() && stat.nlink !== 1) throw new Error(`Static assets must not contain hard-linked files: ${path}`);
  if (!stat.isDirectory() && !stat.isFile()) throw new Error(`Static asset is not a regular file or directory: ${path}`);
  return stat;
}

function walk(dir: string, prefix: string, out: string[], active: Set<string>, traversed: { count: number }): void {
  const directory = staticEntry(dir, prefix.split("/").pop() ?? "");
  if (!directory.isDirectory()) throw new Error(`Static asset root must be a directory: ${dir}`);
  const identity = `${directory.dev}:${directory.ino}`;
  if (active.has(identity) || active.size > 128) throw new Error("Static assets contain a directory alias cycle or exceed the depth bound.");
  active.add(identity);
  for (const name of readdirSync(dir)) {
    if (++traversed.count > 25000) throw new Error("Static asset traversal exceeds its safety bound.");
    const full = join(dir, name);
    const rel = prefix === "" ? name : `${prefix}/${name}`;
    const stat = staticEntry(full, name);
    if (stat.isDirectory()) walk(full, rel, out, active, traversed);
    else if (stat.isFile()) out.push(rel);
    else throw new Error(`Static asset is not a regular file: ${rel}`);
  }
  active.delete(identity);
}

function authorName(site: Site, post: Post): string {
  const first = post.authors[0];
  const author = site.config.authors.find((entry) => entry.id === first);
  return author?.name ?? site.config.siteName;
}

function feedItem(site: Site, post: Post): FeedItem {
  const guid = postUrl(site.config, post), link = post.canonicalUrl || guid;
  return {
    title: post.title, link, guid, description: post.description,
    html: `<p>${escapeHtml(post.description)}</p><p><a href="${escapeAttr(link)}">Read article</a></p>`,
    pubDate: post.date, updated: post.updated, authorName: authorName(site, post), authorEmail: "",
    categories: [...post.hubs, ...post.tags],
  };
}

function keptPosts(site: Site, rendered: RenderedSite): Post[] {
  return publishedPosts(site).filter((post) => rendered.pages.has(canonicalPath(site.config, pagePath(site.config, post.slug))));
}

export function mainFeed(site: Site, rendered: RenderedSite): string {
  const config = site.config;
  const base = basePrefix(site);
  const items = keptPosts(site, rendered).slice(0, 50).map((post) => feedItem(site, post));
  return rssXml(config, `${config.origin}${base}/feed.xml`, `${config.origin}${canonicalPath(config, pagePath(config, "/"))}`, items);
}

export function mainAtom(site: Site, rendered: RenderedSite): string {
  const config = site.config;
  const base = basePrefix(site);
  const items = keptPosts(site, rendered).slice(0, 50).map((post) => feedItem(site, post));
  return atomXml(config, `${config.origin}${base}/atom.xml`, `${config.origin}${canonicalPath(config, pagePath(config, "/"))}`, items);
}

export function hubFeed(site: Site, rendered: RenderedSite, hubKey: string): string {
  const config = site.config;
  const base = basePrefix(site);
  const items = keptPosts(site, rendered)
    .filter((post) => post.hubs.includes(hubKey) || post.cluster === hubKey)
    .slice(0, 50)
    .map((post) => feedItem(site, post));
  return rssXml(config, `${config.origin}${base}/${hubKey}/feed.xml`, `${config.origin}${canonicalPath(config, pagePath(config, hubKey))}`, items);
}

function maxDate(dates: string[]): string {
  return dates.sort()[dates.length - 1] ?? "";
}

function hubLastmod(site: Site, hubKey: string): string {
  const hub = site.hubs.find((entry) => entry.key === hubKey);
  if (!hub) return "";
  const dates = [
    ...hub.posts.filter((post) => !post.draft && !post.noindex).map((post) => post.updated),
    ...hub.rows.filter((row) => !row.draft && !row.noindex).map((row) => row.snapshot),
  ];
  return maxDate(dates);
}

function absImage(site: Site, src: string): string {
  if (src.startsWith("http")) return src;
  const path = src.startsWith("/") ? src : `${basePrefix(site)}/${src}`;
  return `${site.config.origin}${path}`;
}

function postSitemapEntries(site: Site, rendered: RenderedSite): SitemapUrl[] {
  const base = basePrefix(site);
  return keptPosts(site, rendered).filter((post) => {
    if (!post.canonicalUrl) return true;
    try { return new URL(post.canonicalUrl).href === new URL(postUrl(site.config, post)).href; }
    catch { return false; }
  }).map((post) => {
    const images = post.cover === "" ? [] : [absImage(site, post.cover)];
    images.push(`${site.config.origin}${base}/${ogFile("post", post.slug)}`);
    if (site.config.article?.infographic !== false) images.push(`${site.config.origin}${base}/infographics/${post.slug}-pinterest.png`);
    return { loc: postUrl(site.config, post), lastmod: post.updated, images };
  });
}

function rowSitemapEntries(site: Site, rendered: RenderedSite): SitemapUrl[] {
  const config = site.config;
  const base = basePrefix(site);
  return publishedRows(site)
    .filter((row) => rendered.pages.has(canonicalPath(config, pagePath(config, row.path))))
    .map((row) => ({
      loc: `${config.origin}${canonicalPath(config, pagePath(config, row.path))}`,
      lastmod: row.snapshot,
      images: [`${config.origin}${base}/${rowOgFile(config, row.family, row.slug)}`],
    }));
}

function hubSitemapEntries(site: Site, rendered: RenderedSite): SitemapUrl[] {
  const config = site.config;
  return publishedHubs(site)
    .filter((hub) => rendered.pages.has(canonicalPath(config, pagePath(config, hub.key))))
    .map((hub) => ({
      loc: `${config.origin}${canonicalPath(config, pagePath(config, hub.key))}`,
      lastmod: hubLastmod(site, hub.key),
      images: [],
    }));
}

function authorSitemapEntries(site: Site, rendered: RenderedSite): SitemapUrl[] {
  const config = site.config;
  return site.authors
    .filter((author) => rendered.pages.has(canonicalPath(config, pagePath(config, `author/${author.id}`))))
    .map((author) => ({
      loc: `${config.origin}${canonicalPath(config, pagePath(config, `author/${author.id}`))}`,
      lastmod: maxDate(author.posts.filter((post) => !post.draft && !post.noindex).map((post) => post.updated)),
      images: [],
    }));
}

function isKept(config: BlogConfig, rendered: RenderedSite, rel: string): boolean {
  return rendered.pages.has(canonicalPath(config, pagePath(config, rel)));
}

function familySitemapEntries(site: Site, rendered: RenderedSite): SitemapUrl[] {
  const config = site.config;
  const entries: SitemapUrl[] = [];
  for (const family of site.families) {
    const directory = config.directories?.find(directory => directory.family === family.name);
    if (directory) {
      const modified = maxDate(directoryEntries(site, directory).map(row => row.snapshot));
      const indexable = directoryIndexableBrowsePaths(config, directory, site.rows);
      entries.push(...directoryListings(site, directory).filter(listing => rendered.pages.has(listing.path) && indexable.has(listing.path)).map(listing => ({ loc: `${config.origin}${listing.path}`, lastmod: modified, images: [] })));
      continue;
    }
    const path = canonicalPath(config, pagePath(config, hubBase(family.urlPattern)));
    if (rendered.pages.has(path)) {
      const snapshots = publishedRows(site).filter((row) => row.family === family.name).map((row) => row.snapshot);
      entries.push({ loc: `${config.origin}${path}`, lastmod: maxDate(snapshots), images: [] });
    }
  }
  return entries;
}

function pageSitemapEntries(site: Site, rendered: RenderedSite): SitemapUrl[] {
  const config = site.config;
  const entries: SitemapUrl[] = [];
  const home = canonicalPath(config, pagePath(config, "/"));
  if (rendered.pages.has(home)) {
    entries.push({
      loc: `${config.origin}${home}`,
      lastmod: maxDate(keptPosts(site, rendered).map((post) => post.updated)),
      images: [],
    });
  }
  for (const page of site.pages) {
    const path = canonicalPath(config, pagePath(config, page.slug));
    if (rendered.pages.has(path)) entries.push({ loc: `${config.origin}${path}`, lastmod: "", images: [] });
  }
  for (const [tag, posts] of tagPosts(site)) {
    if (posts.length < 3) continue;
    for (let page = 1; page <= Math.ceil(posts.length / 10); page++) {
      const base = pagePath(config, `tag/${tag}`);
      const path = canonicalPath(config, page === 1 ? base : `${base}/page/${page}`);
      const content = rendered.pages.get(path);
      if (!content) continue;
      const elements = seoElements(seoHtml(content));
      const canonical = elements.find(node => node.tag === "link" && (node.attributes.get("rel") ?? "").toLowerCase().split(/\s+/).includes("canonical"));
      const noindex = elements.some(node => node.tag === "meta" && ["robots", "googlebot"].includes((node.attributes.get("name") ?? "").toLowerCase()) && /(?:^|[,\s])noindex(?:$|[,\s])/i.test(node.attributes.get("content") ?? ""));
      if (!noindex && canonical?.attributes.get("href") === `${config.origin}${path}`) entries.push({ loc: `${config.origin}${path}`, lastmod: maxDate(posts.map(post => post.updated)), images: [] });
    }
  }
  entries.push(...familySitemapEntries(site, rendered));
  return entries;
}

export interface Sitemaps {
  index: string;
  posts: string;
  hubs: string;
  authors: string;
  pages: string;
  rows: string;
  files: Record<string, string>;
}

export function buildSitemaps(site: Site, rendered: RenderedSite): Sitemaps {
  const config = site.config;
  const base = basePrefix(site);
  const posts = postSitemapEntries(site, rendered);
  const hubs = hubSitemapEntries(site, rendered);
  const authors = authorSitemapEntries(site, rendered);
  const pages = pageSitemapEntries(site, rendered);
  const rows = rowSitemapEntries(site, rendered);
  const groups = { posts, hubs, authors, pages, rows };
  const files: Record<string, string> = {};
  for (const [name, urls] of Object.entries(groups)) {
    sitemapChunks(urls).forEach((xml, index) => { files[`sitemap-${name}${index ? `-${index + 1}` : ""}.xml`] = xml; });
  }
  return {
    index: sitemapIndex(Object.keys(files).map(file => `${config.origin}${base}/${file}`), ""),
    posts: files["sitemap-posts.xml"]!, hubs: files["sitemap-hubs.xml"]!, authors: files["sitemap-authors.xml"]!, pages: files["sitemap-pages.xml"]!, rows: files["sitemap-rows.xml"]!, files,
  };
}

export interface SearchEntry {
  title: string;
  url: string;
  description: string;
  headings: string[];
}

function headingsOf(html: string): string[] {
  const headings: string[] = [];
  const pattern = /<h[23][^>]*>(.*?)<\/h[23]>/g;
  let match = pattern.exec(html);
  while (match && headings.length < 12) {
    headings.push((match[1] ?? "").replace(/<[^>]+>/g, "").trim());
    match = pattern.exec(html);
  }
  return headings;
}

export function searchIndex(site: Site, rendered: RenderedSite): string {
  const config = site.config;
  const entries: SearchEntry[] = [];
  for (const post of keptPosts(site, rendered)) {
    entries.push({ title: post.title, url: postUrl(config, post), description: post.description, headings: headingsOf(post.html) });
  }
  for (const row of publishedRows(site)) {
    if (config.directories?.some(directory => directory.family === row.family && (directory.search === "off" || directory.searchProvider === "pagefind"))) continue;
    const path = canonicalPath(config, pagePath(config, row.path));
    if (rendered.pages.has(path)) {
      entries.push({ title: row.title, url: `${config.origin}${path}`, description: row.description, headings: headingsOf(row.html) });
    }
  }
  return JSON.stringify(entries);
}

function articleContent(html: string): string {
  const nodes = seoElements(seoHtml(html));
  const article = nodes.find(node => node.tag === "article" && seoClass(node, "bk-article")) ?? nodes.find(node => node.tag === "article");
  if (!article) return html;
  const voidTags = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
  const pending: (SeoElement | string | { close: string })[] = [article], parts: string[] = [];
  while (pending.length) {
    const item = pending.pop()!;
    if (typeof item === "string") { parts.push(item); continue; }
    if ("close" in item) { parts.push(item.close); continue; }
    if (["bk-contents", "bk-tags"].some(name => seoClass(item, name))) continue;
    parts.push(item.raw);
    if (!voidTags.has(item.tag)) pending.push({ close: `</${item.tag}>` });
    for (let index = item.children.length - 1; index >= 0; index--) pending.push(item.children[index]!);
  }
  return `<main>${parts.join("")}</main>`;
}

export function postTwin(site: Site, post: Post, renderedHtml?: string): string {
  const metadata = {
    title: post.title, url: post.canonicalUrl || postUrl(site.config, post), description: post.description,
    authors: post.authors.map(id => site.config.authors.find(author => author.id === id)?.name ?? id),
    datePublished: post.date, dateModified: post.updated,
  };
  const body = htmlToPageMarkdown(articleContent(renderedHtml ?? renderPost(site, post).html), postUrl(site.config, post));
  return `---\n${Object.entries(metadata).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n---\n\n${body}`;
}

export function rowTwin(site: Site, row: GeneratedRow, renderedHtml?: string): string {
  if (site.config.directories?.some(directory => directory.family === row.family)) return directoryTwin(site, row);
  const config = site.config;
  const url = `${config.origin}${canonicalPath(config, pagePath(config, row.path))}`;
  const family = site.families.find(item => item.name === row.family);
  if (!renderedHtml && !family) throw new Error(`Missing family for ${row.path}`);
  const metadata = { title: row.title, url, description: row.description, snapshot: row.snapshot, ...(row.sources.length ? { sources: row.sources } : {}) };
  const body = htmlToPageMarkdown(renderedHtml ?? renderRow(site, family!, row).html, url);
  return `---\n${Object.entries(metadata).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n---\n\n${body}`;
}

function directoryTwin(site: Site, row: GeneratedRow): string {
  const quote = (value: string): string => JSON.stringify(value);
  const plain = (value: string): string => value.replace(/([\\`*_{}\[\]<>#|])/g, "\\$1").replace(/\r?\n/g, " ");
  const metadata = { title: row.title, url: `${site.config.origin}${canonicalPath(site.config, pagePath(site.config, row.path))}`, description: row.description, snapshot: row.snapshot };
  const facts = ["kind", "type", "pricing", "bestFor", "category", "phone", "email", "bookingUrl", "bookingLabel"].filter(key => directoryText(row.data, key)).map(key => `- **${key}:** ${plain(directoryText(row.data, key))}`);
  if (Array.isArray(row.data.facts)) for (const fact of row.data.facts) if (typeof fact === "object") facts.push(`- **${plain(directoryText(fact, "label"))}:** ${plain(directoryText(fact, "value"))}`);
  for (const key of ["services", "serviceAreas", "languages", "accessibility"]) if (Array.isArray(row.data[key]) && row.data[key].length) facts.push(`- **${key}:** ${(row.data[key] as string[]).map(plain).join(", ")}`);
  for (const key of ["locations", "hours", "profiles"]) if (Array.isArray(row.data[key])) for (const record of row.data[key]) if (typeof record === "object") facts.push(`- **${key}:** ${Object.entries(record).map(([field, value]) => `${plain(field)}: ${plain(String(value))}`).join("; ")}`);
  const website = directoryText(row.data, "website");
  const image = directoryText(row.data, "image"), alt = directoryText(row.data, "imageAlt");
  const imageMarkdown = image && alt ? htmlToPageMarkdown(`<main><img src="${image.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}" alt="${alt.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}"></main>`, metadata.url).trim() : "";
  const faq = missingDirectoryFaq(row).map(pair => `### ${plain(pair.question)}\n\n${plain(pair.answer)}`).join("\n\n");
  const related = Array.isArray(row.data.related) ? row.data.related.filter(item => typeof item === "object").map(item => htmlToPageMarkdown(`<main><a href="${escapeAttr(directoryText(item, "href"))}">${escapeHtml(directoryText(item, "label"))}</a></main>`, metadata.url).trim()).filter(Boolean).map(link => `- ${link}`).join("\n") : "";
  const body = htmlToPageMarkdown(`<main>${row.html}</main>`, metadata.url).trim();
  return `---\n${Object.entries(metadata).map(([key, value]) => `${key}: ${quote(value)}`).join("\n")}\n---\n\n# ${plain(row.title)}\n\n${plain(row.description)}\n${imageMarkdown ? `\n${imageMarkdown}\n` : ""}\n${facts.join("\n")}\n${website ? `\nWebsite: <${website}>\n` : ""}\n${body}\n${faq ? `\n## Common questions\n\n${faq}\n` : ""}\n## Sources\n\n${row.sources.map(source => `- <${source}>`).join("\n")}\n${related ? `\n## Keep exploring\n\n${related}\n` : ""}`;
}

export interface OgJob {
  file: string;
  title: string;
  kicker: string;
  stats: string;
}

function homeOgJob(site: Site, rendered: RenderedSite, kicker: string): OgJob[] {
  const config = site.config;
  if (!isKept(config, rendered, "/")) return [];
  return [{ file: ogFile("home", "blog"), title: config.siteName, kicker, stats: `${keptPosts(site, rendered).length} posts` }];
}

function postOgJobs(site: Site, rendered: RenderedSite, kicker: string): OgJob[] {
  return keptPosts(site, rendered).map((post) => ({
    file: ogFile("post", post.slug), title: post.title, kicker, stats: `${post.words} words · ${post.date}`,
  }));
}

function rowOgJobs(site: Site, rendered: RenderedSite, kicker: string): OgJob[] {
  const config = site.config;
  return publishedRows(site)
    .filter((row) => isKept(config, rendered, row.path) && rowOgFile(config, row.family, row.slug) === ogFile(row.family, row.slug))
    .map((row) => ({ file: ogFile(row.family, row.slug), title: row.title, kicker, stats: `Snapshot ${row.snapshot}` }));
}

function hubOgJobs(site: Site, rendered: RenderedSite, kicker: string): OgJob[] {
  const config = site.config;
  return publishedHubs(site)
    .filter((hub) => isKept(config, rendered, hub.key))
    .map((hub) => ({
      file: ogFile("hub", hub.key.replace("/", "-")), title: `${hub.name} ${hub.kind}`, kicker, stats: `${hub.posts.length + hub.rows.length} entries`,
    }));
}

function authorOgJobs(site: Site, rendered: RenderedSite, kicker: string): OgJob[] {
  const config = site.config;
  return site.authors
    .filter((author) => isKept(config, rendered, `author/${author.id}`))
    .map((author) => ({ file: ogFile("author", author.id), title: author.name, kicker, stats: `${author.posts.length} posts` }));
}

function tagOgJobs(site: Site, rendered: RenderedSite, kicker: string): OgJob[] {
  const jobs: OgJob[] = [], config = site.config;
  for (const [tag, posts] of tagPosts(site)) {
    if (posts.length < 3) continue;
    const base = pagePath(config, `tag/${tag}`);
    if (!Array.from({ length: Math.ceil(posts.length / 10) }, (_, index) => canonicalPath(config, index === 0 ? base : `${base}/page/${index + 1}`)).some(path => rendered.pages.has(path))) continue;
    jobs.push({ file: ogFile("tag", tag), title: `Posts tagged ${tag}`, kicker, stats: `${posts.length} posts` });
  }
  return jobs;
}

function familyOgJobs(site: Site, rendered: RenderedSite, kicker: string): OgJob[] {
  const config = site.config;
  const sharedFamilies = new Set(publishedRows(site).filter(row => rowOgFile(config, row.family, row.slug) === ogFile("family", row.family) && isKept(config, rendered, row.path)).map(row => row.family));
  return site.families
    .filter((family) => isKept(config, rendered, hubBase(family.urlPattern)) || sharedFamilies.has(family.name))
    .map((family) => ({
      file: ogFile("family", family.name), title: config.directories?.find(directory => directory.family === family.name)?.title ?? familyLabel(family.name), kicker,
      stats: `${publishedRows(site).filter((row) => row.family === family.name).length} pages`,
    }));
}

export function ogJobs(site: Site, rendered: RenderedSite): OgJob[] {
  const kicker = `${site.config.siteName} · Blog`;
  return [
    ...homeOgJob(site, rendered, kicker),
    ...postOgJobs(site, rendered, kicker),
    ...rowOgJobs(site, rendered, kicker),
    ...hubOgJobs(site, rendered, kicker),
    ...authorOgJobs(site, rendered, kicker),
    ...tagOgJobs(site, rendered, kicker),
    ...familyOgJobs(site, rendered, kicker),
  ];
}

function ensureDir(file: string): void {
  safeOutputFile(file);
  mkdirSync(dirname(file), { recursive: true });
}

function writePages(outDir: string, rendered: RenderedSite, written: string[]): void {
  for (const [urlPath, html] of rendered.pages) {
    const target = outputFile(outDir, urlPath, rendered.kept.config.trailingSlash);
    ensureDir(target);
    writeFileSync(target, html);
    written.push(target);
  }
}

function writeMissing(outDir: string, site: Site, base: string, written: string[]): void {
  const missing = outputFile(outDir, `${base}/404.html`);
  ensureDir(missing);
  writeFileSync(missing, renderNotFound(site).html);
  written.push(missing);
}

function writeBundle(outDir: string, site: Site, rendered: RenderedSite, base: string, written: string[]): void {
  writeExtra(outDir, `${base}/blog.css`, themeCss(site), written);
  writeExtra(outDir, `${base}/feed.xml`, mainFeed(site, rendered), written);
  writeExtra(outDir, `${base}/atom.xml`, mainAtom(site, rendered), written);
  writeExtra(outDir, `${base}/feed.xsl`, feedXsl(), written);
  writeExtra(outDir, `${base}/search.json`, searchIndex(site, rendered), written);
  writeExtra(outDir, `${base}/llms.txt`, llmDiscovery(site, rendered), written);
  const maps = buildSitemaps(site, rendered);
  writeExtra(outDir, `${base}/sitemap.xml`, maps.index, written);
  for (const [file, xml] of Object.entries(maps.files)) writeExtra(outDir, `${base}/${file}`, xml, written);
}

function writeHubFeeds(outDir: string, site: Site, rendered: RenderedSite, base: string, written: string[]): void {
  const config = site.config;
  for (const hub of publishedHubs(site)) {
    if (isKept(config, rendered, hub.key)) {
      writeExtra(outDir, `${base}/${hub.key}/feed.xml`, hubFeed(site, rendered, hub.key), written);
    }
  }
}

function writeTwins(outDir: string, site: Site, rendered: RenderedSite, base: string, written: string[]): void {
  for (const post of keptPosts(site, rendered)) {
    writeExtra(outDir, `${base}/${post.slug}.md`, postTwin(site, post, rendered.pages.get(canonicalPath(site.config, pagePath(site.config, post.slug)))), written);
  }
  for (const row of publishedRows(site)) {
    if (isKept(site.config, rendered, row.path)) {
      writeExtra(outDir, `${base}/${row.path}.md`, rowTwin(site, row, rendered.pages.get(canonicalPath(site.config, pagePath(site.config, row.path)))), written);
    }
  }
}

function writeOgImages(outDir: string, site: Site, rendered: RenderedSite, base: string, written: string[]): void {
  for (const job of ogJobs(site, rendered)) {
    const target = outputFile(outDir, `${base}/${job.file}`);
    ensureDir(target);
    writeFileSync(target, ogPng(ogSvg(site.config, job)));
    written.push(target);
  }
}

function writeStatic(outDir: string, site: Site, base: string, written: string[]): void {
  for (const rel of staticFiles(site.root)) {
    const target = outputFile(outDir, `${base}/${rel}`);
    ensureDir(target);
    let source = join(site.root, "static");
    const root = staticEntry(source, "static");
    if (!root.isDirectory()) throw new Error(`Static asset root must be a directory: ${source}`);
    const parts = rel.split("/");
    for (const [index, name] of parts.entries()) {
      source = join(source, name);
      const stat = staticEntry(source, name);
      if (index < parts.length - 1 && !stat.isDirectory()) throw new Error(`Static asset parent must be a directory: ${source}`);
    }
    const expected = staticEntry(source, parts[parts.length - 1]!);
    const input = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const actual = fstatSync(input);
      if (!actual.isFile() || actual.nlink !== 1 || actual.dev !== expected.dev || actual.ino !== expected.ino) throw new Error(`Static asset changed or is not a single-link regular file: ${source}`);
      const output = openSync(target, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o666);
      try {
        const buffer = Buffer.allocUnsafe(64 * 1024);
        for (;;) {
          const count = readSync(input, buffer, 0, buffer.length, null);
          if (!count) break;
          let offset = 0;
          while (offset < count) { const n = writeSync(output, buffer, offset, count - offset); if (!n) throw new Error(`Could not write static asset: ${rel}`); offset += n; }
        }
      } finally { closeSync(output); }
    } finally { closeSync(input); }
    written.push(target);
  }
}

export function prepareBuildOutput(site: Site, rendered: RenderedSite, outDir: string, additionalFiles: string[] = []): void {
  const base = basePrefix(site), targets = [...rendered.pages.keys()].map(path => outputFile(outDir, path, site.config.trailingSlash));
  targets.push(...[...pageMarkdownPaths(site, rendered.pages.keys())].map(path => outputFile(outDir, path)));
  const staticPaths = new Set(staticFiles(site.root).map(file => `${base}/${file}`));
  const generated = [...extraPaths(site)].filter(path => !siteAssets(site).includes(path) || staticPaths.has(path));
  const pageTargets = new Set(targets.map(path => path.toLowerCase()));
  for (const rel of staticFiles(site.root)) { const file = outputFile(outDir, `${base}/${rel}`); if (pageTargets.has(file.toLowerCase())) throw new Error(`Static asset conflicts with a generated page: ${rel}`); }
  targets.push(...Object.keys(buildSitemaps(site, rendered).files).map(file => outputFile(outDir, `${base}/${file}`)));
  targets.push(...generated.map(path => outputFile(outDir, path)), outputFile(outDir, `${base}/404.html`));
  const ogTargets = new Set<string>();
  for (const job of ogJobs(site, rendered)) {
    const target = outputFile(outDir, `${base}/${job.file}`), key = target.toLowerCase();
    if (ogTargets.has(key)) throw new Error(`Generated social images collide: ${job.file}`);
    ogTargets.add(key); targets.push(target);
  }
  preflightBuildOutput(site.root, outDir, base, [...targets, ...additionalFiles]);
}

export async function writeBuild(site: Site, rendered: RenderedSite, outDir: string, additionalFiles: string[] = [], pendingFiles: { path: string; bytes: Buffer }[] = [], trackPdfOutput = true): Promise<string[]> {
  const conflicts = themeAssetIssues(site);
  if (conflicts[0]) throw new Error(conflicts[0].message);
  const twins = pageMarkdownFiles(site, rendered.pages);
  validateRedirectTargets(loadRedirects(site.root), new Set([...rendered.known, ...twins.map(file => file.path)]));
  rendered = { ...rendered, pages: new Map(rendered.pages) };
  for (const twin of twins) rendered.pages.set(twin.pagePath, twin.html);
  pendingFiles = [...pendingFiles, ...twins.map(file => ({ path: outputFile(outDir, file.path), bytes: Buffer.from(file.markdown) })), ...await segmentedSearchFiles(site, rendered, outDir)];
  prepareBuildOutput(site, rendered, outDir, [...additionalFiles, ...pendingFiles.map(file => file.path)]);
  const base = basePrefix(site);
  const written: string[] = [];
  for (const file of pendingFiles) { ensureDir(file.path); writeFileSync(file.path, file.bytes); written.push(file.path); }
  writePages(outDir, rendered, written);
  writeMissing(outDir, site, base, written);
  writeBundle(outDir, site, rendered, base, written);
  writeHubFeeds(outDir, site, rendered, base, written);
  writeTwins(outDir, site, rendered, base, written);
  writeOgImages(outDir, site, rendered, base, written);
  writeStatic(outDir, site, base, written);
  const directories = (site.config.directories ?? []).filter(directory => directoryEntries(site, directory).length);
  if (directories.length || segmentedSearchEnabled(site)) writeExtra(outDir, `${base}/directory.css`, readFileSync(join(site.themeDir, "directory.css"), "utf8"), written);
  if (directories.some(directory => directory.search !== "off") || segmentedSearchEnabled(site)) writeExtra(outDir, `${base}/directory.js`, readFileSync(join(site.themeDir, "directory.js"), "utf8"), written);
  for (const directory of directories) for (const format of ["rss", "atom"] as const) writeExtra(outDir, directoryFeedPath(site.config, directory, format), directoryFeed(rendered.kept, directory, format), written);
  for (const directory of directories.filter(directory => directory.search !== "off" && directory.searchProvider !== "pagefind")) writeExtra(outDir, `${base}/directory-index/${directory.family}.json`, directoryIndex(site, directory), written);
  if (site.config.theme === "guide" && site.config.article?.readingProgress !== false) {
    writeExtra(outDir, `${base}/guide-progress.js`, readFileSync(join(site.themeDir, "guide-progress.js"), "utf8"), written);
  }
  if (site.config.article?.listen !== false || site.config.article?.aiLinks !== false) {
    writeExtra(outDir, `${base}/article-tools.js`, readFileSync(join(site.themeDir, "article-tools.js"), "utf8"), written);
  }
  written.push(...await writeArticlePdfs(site.root, site.config, keptPosts(site, rendered), outDir, trackPdfOutput));
  written.push(...writeInfographics(site.root, site.config, keptPosts(site, rendered), outDir));
  finishBuildOutput(outDir, base, [...written, ...additionalFiles]);
  return written;
}

function writeExtra(outDir: string, urlPath: string, content: string, written: string[]): void {
  const target = outputFile(outDir, urlPath);
  ensureDir(target);
  writeFileSync(target, content);
  written.push(target);
}

function themeCss(site: Site): string {
  const accents = [...ACCENT_PALETTE, ...site.config.hubs.map(hub => hub.accent)];
  return cssTokens(site.config) + readFileSync(join(site.themeDir, "blog.css"), "utf8") + readFileSync(join(site.themeDir, "editions.css"), "utf8") + accentCss(accents);
}

export function robotsGuidance(site: Site): string {
  const config = site.config;
  const base = basePrefix(site);
  return [
    "# Add to the site's robots.txt (blogdawg never writes it unasked):",
    `Sitemap: ${config.origin}${base}/sitemap.xml`,
    "",
  ].join("\n");
}
