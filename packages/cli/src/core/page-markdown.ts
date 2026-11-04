import { decodeHTML } from "entities";
import { seoClass, seoConcealed, seoElements, seoHtml, seoText, type SeoElement } from "./seo-html.js";
import { publishedPosts, publishedRows, type Site } from "./site.js";
import { canonicalPath, outputFile, pagePath } from "./urls.js";
import { escapeAttr } from "./util.js";
import type { BlogConfig } from "./types.js";

export interface PageMarkdownFile { path: string; pagePath: string; markdown: string; html: string }
const OMIT = new Set("head script style template form input button select textarea iframe object embed canvas svg footer".split(" "));
const CHROME = new Set("bk-head bk-foot bk-nav bk-crumb bk-share bk-skip bk-campaign bk-optin bk-cta bk-article-tools bk-reading-progress bk-guide-rail".split(" "));
const BROWSE = new Set("bk-pagination bk-directory-categories bk-directory-collections bk-directory-alphabet".split(" "));
function plain(value: string): string { return value.replace(/\0/g, "�").replace(/([\\`*_{}\[\]<>#|])/g, "\\$1"); }
function compact(value: string): string { return value.replace(/\s+/g, " ").trim(); }
function children(node: SeoElement): SeoElement[] { return node.children.filter((child): child is SeoElement => typeof child !== "string"); }
function omitted(node: SeoElement): boolean {
  return OMIT.has(node.tag) || node.tag !== "noscript" && seoConcealed(node)
    || node.attributes.has("hidden") || node.attributes.get("aria-hidden") === "true"
    || [...CHROME].some(name => seoClass(node, name)) || node.attributes.has("data-campaign")
    || node.attributes.has("data-markdown-ignore") || ["banner", "contentinfo", "search"].includes(node.attributes.get("role") ?? "")
    || node.tag === "nav" && ![...BROWSE].some(name => seoClass(node, name));
}
function destination(value: string, canonical: string): string {
  if (!value || /[\u0000-\u0020\\]/.test(value)) return "";
  try {
    const url = new URL(value, canonical);
    if (!["https:", "http:", "mailto:", "tel:"].includes(url.protocol) || url.username || url.password) return "";
    return url.href.replace(/[()<>]/g, character => encodeURIComponent(character).replace(/[()]/g, part => `%${part.charCodeAt(0).toString(16).toUpperCase()}`));
  } catch { return ""; }
}
function literal(node: SeoElement): string {
  const pending = [...node.children].reverse(), result: string[] = [];
  while (pending.length) {
    const child = pending.pop()!;
    if (typeof child === "string") { result.push(decodeHTML(child)); continue; }
    if (omitted(child)) continue;
    for (let index = child.children.length - 1; index >= 0; index--) pending.push(child.children[index]!);
  }
  return result.join("");
}
function fence(value: string, minimum: number): string {
  let length = minimum;
  for (const match of value.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
  return "`".repeat(length);
}

function treeMarkdown(root: SeoElement, canonical: string): string {
  const nodes = seoElements(root), codeBlocks: string[] = [];
  const main = nodes.find(node => node.tag === "main" || node.attributes.get("role") === "main") ?? nodes.find(node => node.tag === "body") ?? root;
  function render(start: SeoElement): string {
    type Frame = { node: SeoElement; heading: string; finish: boolean; headingLink?: string };
    const pending: Frame[] = [{ node: start, heading: "", finish: false }], rendered = new Map<SeoElement, string>();
    while (pending.length) {
      const frame = pending.pop()!, node = frame.node;
      if (!frame.finish) {
        if (omitted(node)) { rendered.set(node, ""); continue; }
        if (node.tag === "pre") {
          const value = literal(node).replace(/\n$/, ""), marker = fence(value, 3);
          const language = children(node).find(child => child.tag === "code")?.attributes.get("class")?.match(/(?:^|\s)language-([\w+-]+)/)?.[1] ?? "";
          codeBlocks.push(`${marker}${language}\n${value}\n${marker}`);
          rendered.set(node, `\n\n\0${codeBlocks.length - 1}\0\n\n`); continue;
        }
        if (node.tag === "code") { const value = literal(node), marker = fence(value, 1); rendered.set(node, `${marker} ${value} ${marker}`); continue; }
        if (node.tag === "img") {
          const alt = node.attributes.get("alt") ?? "", src = destination(node.attributes.get("src") ?? "", canonical);
          rendered.set(node, alt && src && /^https?:/.test(src) ? `![${plain(alt)}](${src})` : ""); continue;
        }
        const href = node.tag === "a" ? destination(node.attributes.get("href") ?? "", canonical) : "";
        const headingLink = href && seoElements(node).some(child => /^h[1-6]$/.test(child.tag)) ? href : "";
        pending.push({ ...frame, finish: true, headingLink });
        const heading = headingLink || (["ul", "ol", "table", "nav"].includes(node.tag) ? "" : frame.heading);
        for (let index = node.children.length - 1; index >= 0; index--) {
          const child = node.children[index]; if (typeof child !== "string" && child) pending.push({ node: child, heading, finish: false });
        }
        continue;
      }
      const childText = (child: SeoElement | string, normalize = true): string => typeof child === "string" ? plain(normalize ? decodeHTML(child).replace(/\s+/g, " ") : decodeHTML(child)) : rendered.get(child) ?? "";
      const content = (): string => node.children.map(child => childText(child)).join("");
      let value = "";
      if (/^h[1-6]$/.test(node.tag)) {
        const title = compact(content()); value = title ? `\n\n${"#".repeat(Number(node.tag[1]))} ${frame.heading ? `[${title}](${frame.heading})` : title}\n\n` : "";
      } else if (node.tag === "a") {
        const href = destination(node.attributes.get("href") ?? "", canonical);
        if (frame.headingLink) value = node.children.map(child => childText(child, false)).join("");
        else { const label = compact(content()); value = label && href ? `[${label}](${href})` : label; }
      } else if (node.tag === "ul" || node.tag === "ol") {
        const start = Number(node.attributes.get("start") ?? "1"), first = Number.isSafeInteger(start) && start > 0 ? start : 1;
        const items = children(node).filter(child => child.tag === "li" && !omitted(child)).map((child, index) => {
          const content = (rendered.get(child) ?? "").trim(), marker = node.tag === "ol" ? `${first + index}. ` : "- ";
          return content ? `${marker}${content.replace(/\n/g, `\n${" ".repeat(marker.length)}`)}` : "";
        }).filter(Boolean);
        value = items.length ? `\n\n${items.join("\n")}\n\n` : "";
      } else if (node.tag === "table") {
        const rows = seoElements(node).filter(child => child.tag === "tr" && !omitted(child)).map(row => children(row).filter(cell => ["th", "td"].includes(cell.tag) && !omitted(cell)));
        const width = rows.reduce((maximum, row) => Math.max(maximum, row.length), 0);
        if (width) {
          const line = (row: SeoElement[]): string => `| ${Array.from({ length: width }, (_, index) => row[index] ? compact(rendered.get(row[index]!) ?? "") : "").join(" | ")} |`;
          const heading = rows[0]?.some(cell => cell.tag === "th") ? rows.shift()! : [];
          value = `\n\n${line(heading)}\n| ${Array(width).fill("---").join(" | ")} |\n${rows.map(line).join("\n")}\n\n`;
        }
      } else {
        const contentValue = content();
        if (["strong", "b", "dt"].includes(node.tag)) value = contentValue.trim() ? `${node.tag === "dt" ? "\n\n" : ""}**${contentValue.trim()}**${node.tag === "dt" ? "\n" : ""}` : "";
        else if (["em", "i"].includes(node.tag)) value = contentValue.trim() ? `*${contentValue.trim()}*` : "";
        else if (["del", "s"].includes(node.tag)) value = contentValue.trim() ? `~~${contentValue.trim()}~~` : "";
        else if (node.tag === "blockquote") value = `\n\n${contentValue.trim().split("\n").map(line => `> ${line}`).join("\n")}\n\n`;
        else if (node.tag === "br") value = "\n";
        else if (node.tag === "hr") value = "\n\n---\n\n";
        else if (node.tag === "span") value = ` ${contentValue} `;
        else if (node.tag === "nav") {
          const links = seoElements(node).filter(child => child.tag === "a" && !omitted(child)).map(child => rendered.get(child) ?? "").filter(Boolean);
          value = links.length ? `\n\n${links.map(link => `- ${link}`).join("\n")}\n\n` : "";
        } else value = /^(?:p|div|section|article|header|aside|address|figure|figcaption|dl|dd|noscript)$/.test(node.tag) ? `\n\n${contentValue.trim()}\n\n` : contentValue;
      }
      rendered.set(node, value);
    }
    return rendered.get(start) ?? "";
  }
  return `${render(main).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().replace(/\0(\d+)\0/g, (_, index: string) => codeBlocks[Number(index)]!)}\n`;
}
export function htmlToPageMarkdown(html: string, canonical: string): string { return treeMarkdown(seoHtml(html), canonical); }

export function pageMarkdownPath(config: BlogConfig, path: string): string {
  outputFile(".", path, config.trailingSlash);
  if (config.basePath && path !== config.basePath && !path.startsWith(`${config.basePath}/`)) throw new Error(`Markdown page is outside the configured mount: ${path}`);
  return path.replace(/\/$/, "") === config.basePath ? `${config.basePath}/index.md` : `${path.replace(/\/$/, "")}.md`;
}
function existingTwins(site: Site): Map<string, string> {
  return new Map([...publishedPosts(site).map(post => post.slug), ...publishedRows(site).map(row => row.path)].map(path => [canonicalPath(site.config, pagePath(site.config, path)), `${site.config.basePath}/${path}.md`]));
}
function targets(site: Site, paths: Iterable<string>): { path: string; pagePath: string }[] {
  const existing = existingTwins(site), occupied = new Map([...existing].map(([page, path]) => [path.toLowerCase(), page]));
  const result: { path: string; pagePath: string }[] = [];
  for (const page of paths) {
    if (existing.has(page)) continue;
    const path = pageMarkdownPath(site.config, page), prior = occupied.get(path.toLowerCase());
    if (prior !== undefined) throw new Error(`Markdown output collision at ${path}: ${prior} and ${page}. Rename the conflicting page or listing.`);
    occupied.set(path.toLowerCase(), page); result.push({ path, pagePath: page });
  }
  return result;
}
export function pageMarkdownPaths(site: Site, paths: Iterable<string>): Set<string> { return new Set(targets(site, paths).map(file => file.path)); }
export function pageMarkdownFiles(site: Site, pages: Map<string, string>): PageMarkdownFile[] {
  return targets(site, pages.keys()).map(file => {
    const html = pages.get(file.pagePath)!, tree = seoHtml(html), nodes = seoElements(tree);
    const heading = nodes.find(node => node.tag === "h1" && !seoConcealed(node)), title = heading ? seoText(heading) : nodes.find(node => node.tag === "title")?.children.filter(child => typeof child === "string").map(child => decodeHTML(child as string)).join("") ?? site.config.siteName;
    const canonical = `${site.config.origin}${file.pagePath}`, description = nodes.find(node => node.tag === "meta" && node.attributes.get("name")?.toLowerCase() === "description")?.attributes.get("content") ?? "";
    const noindex = nodes.some(node => node.tag === "meta" && node.attributes.get("name")?.toLowerCase() === "robots" && /(?:^|[\s,])noindex(?:$|[\s,])/i.test(node.attributes.get("content") ?? ""));
    const metadata = Object.entries({ title, url: canonical, ...(description ? { description } : {}) }).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n");
    const body = treeMarkdown(tree, canonical), markdown = `---\n${metadata}\n${noindex ? "noindex: true\n" : ""}---\n\n${heading ? "" : `# ${plain(title)}\n\n`}${body}`;
    const alternate = `<link rel="alternate" type="text/markdown" href="${escapeAttr(`${site.config.origin}${file.path}`)}">`;
    let linked = html;
    for (const node of nodes.filter(node => node.tag === "link" && node.attributes.get("type")?.toLowerCase() === "text/markdown")) linked = linked.replace(node.raw, "");
    if (!/<\/head\s*>/i.test(linked)) throw new Error(`Cannot advertise Markdown for ${file.pagePath}: the rendered page needs a head element.`);
    linked = linked.replace(/<\/head\s*>/i, `${alternate}\n</head>`);
    return { ...file, markdown, html: linked };
  });
}
