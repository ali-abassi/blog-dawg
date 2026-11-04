import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderTemplate } from "./template.js";
import { canonicalPath, pagePath } from "./urls.js";
import { escapeAttr, escapeHtml } from "./util.js";
import type { BlogConfig } from "./types.js";

export interface Regions {
  head: string;
  header: string;
  main: string;
  footer: string;
}

export function cssTokens(config: BlogConfig): string {
  const brand = config.brand;
  return `:root{--bk-accent:${brand.accent};--bk-ink:${brand.ink};--bk-paper:${brand.paper};--bk-muted:${brand.muted};--bk-hairline:${brand.hairline};--bk-wash:${brand.wash};--bk-radius:${brand.radius}px;--bk-font-display:${brand.fontDisplay};--bk-font-body:${brand.fontBody};--bk-font-mono:${brand.fontMono};}\n`;
}

export function cssHref(config: BlogConfig): string {
  const base = config.basePath === "" ? "" : config.basePath;
  return `${base}/blog.css`;
}

export function homeHref(config: BlogConfig): string {
  return canonicalPath(config, pagePath(config, "/"));
}

export function siteHeader(config: BlogConfig): string {
  const logo = config.brand.logo === ""
    ? ""
    : `<img src="${escapeAttr(config.brand.logo)}" alt="" height="28">`;
  const links = config.navLinks
    .map((link) => `<a href="${escapeAttr(link.href)}">${escapeHtml(link.label)}</a>`)
    .join("");
  return `<header class="bk-head"><div class="bk-wrap bk-wrap-wide bk-head-inner"><a class="bk-brand" href="${escapeAttr(homeHref(config))}">${logo}${escapeHtml(config.siteName)}</a><nav class="bk-nav" aria-label="Site"><a href="${escapeAttr(config.homeUrl)}">${escapeHtml(config.homeLabel)}</a>${links}</nav></div></header>`;
}

export interface FooterLink {
  href: string;
  label: string;
}

export function siteFooter(config: BlogConfig, links: FooterLink[]): string {
  const nav = links.map((link) => `<a href="${escapeAttr(link.href)}">${escapeHtml(link.label)}</a>`).join("");
  const note = config.footerNote === "" ? "" : `<p class="bk-footer-note">${escapeHtml(config.footerNote)}</p>`;
  return `<footer class="bk-foot"><div class="bk-wrap bk-wrap-wide"><nav aria-label="Blog">${nav}</nav><p>© ${escapeHtml(config.siteName)} · <a href="${escapeAttr(config.homeUrl)}">${escapeHtml(config.homeLabel)}</a></p>${note}</div></footer>`;
}

export function breadcrumb(trail: { href: string; label: string }[]): string {
  const items = trail.map((item, order) => {
    if (order === trail.length - 1) return `<li><span aria-current="page">${escapeHtml(item.label)}</span></li>`;
    return `<li><a href="${escapeAttr(item.href)}">${escapeHtml(item.label)}</a></li>`;
  });
  return `<nav class="bk-crumb" aria-label="Breadcrumb"><ol>${items.join("")}</ol></nav>`;
}

export function formatDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

export function postMeta(date: string, minutes: number, updated: string): string {
  const first = `<span class="bk-nowrap"><time dateTime="${date}">${formatDate(date)}</time> · ${minutes} min read</span>`;
  if (updated === date) return `<p class="bk-meta">${first}</p>`;
  return `<p class="bk-meta">${first} · <span class="bk-nowrap">Updated <time dateTime="${updated}">${formatDate(updated)}</time></span></p>`;
}

export function shareLinks(title: string, url: string): string {
  const text = encodeURIComponent(title);
  const link = encodeURIComponent(url);
  return `<nav class="bk-share" aria-label="Share"><span>Share</span><a href="https://x.com/intent/post?text=${text}&url=${link}" rel="noopener">X</a><a href="https://www.linkedin.com/sharing/share-offsite/?url=${link}" rel="noopener">LinkedIn</a><a href="mailto:?subject=${text}&body=${link}">Email</a></nav>`;
}

export function paginationNav(config: BlogConfig, base: string, current: number, total: number): string {
  const pageHref = (page: number) => canonicalPath(config, page === 1 ? base : `${base}/page/${page}`);
  const prev = current > 1 ? `<a href="${pageHref(current - 1)}" rel="prev">← Newer</a>` : "<span></span>";
  const next = current < total ? `<a href="${pageHref(current + 1)}" rel="next">Older →</a>` : "<span></span>";
  const first = current > 1 ? `<a href="${pageHref(1)}">First</a>` : "";
  return `<nav class="bk-pagination" aria-label="Pagination">${prev}<span>Page ${current} of ${total} ${first}</span>${next}</nav>`;
}

function defaultDocument(config: BlogConfig, regions: Regions, mainClass: string): string {
  return `<!DOCTYPE html>
<html lang="${escapeAttr(config.lang)}">
  <head>
    ${regions.head}
  </head>
  <body data-theme="${config.theme}">
    <a class="bk-skip" href="#bk-main">Skip to content</a>
    <div class="bk-shell">
      ${regions.header}
      <main id="bk-main" class="${mainClass}" data-pagefind-body>${regions.main}</main>
      ${regions.footer}
    </div>
    ${config.analyticsSnippet}
  </body>
</html>
`;
}

export function document(config: BlogConfig, root: string, override: string, regions: Regions, wide: boolean): string {
  const specific = join(root, "templates", override);
  const shared = join(root, "templates", "site.html");
  const path = existsSync(specific) ? specific : shared;
  if (existsSync(path)) {
    const html = renderTemplate(readFileSync(path, "utf8"), {
      head: regions.head, header: regions.header, main: regions.main, footer: regions.footer,
      lang: config.lang, siteName: config.siteName, analytics: config.analyticsSnippet,
      mainClass: wide ? "bk-wrap bk-wrap-wide" : "bk-wrap",
    });
    // Theme CSS keys on body[data-theme]; a custom shell without it would pick up another
    // theme's rules (square covers, flat chips), so add it when the shell leaves it out.
    return /<body\b[^>]*\bdata-theme=/i.test(html) ? html : html.replace(/<body\b/i, `<body data-theme="${escapeAttr(config.theme)}"`);
  }
  return defaultDocument(config, regions, wide ? "bk-wrap bk-wrap-wide" : "bk-wrap");
}
