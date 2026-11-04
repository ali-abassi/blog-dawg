import type { RenderedSite } from "./build.js";
import type { Site } from "./site.js";
import type { Post } from "./types.js";
import { canonicalPath, pagePath, pageUrl } from "./urls.js";
import { decodeHTML, decodeHTMLAttribute } from "entities";

export interface LinkTopic { id: string; query: string; post: string }
export interface StrategyLink {
  from: string; to: string; fromPath: string; toPath: string;
  fromTitle: string; toTitle: string; excerpt: string;
  suggestedAnchor: string; sharedTerms: string[]; reason: string;
}
export interface StrategyLinks {
  coverage: { slug: string; title: string; path: string; incoming: number; outgoing: number }[];
  suggestions: StrategyLink[];
  limitations: string[];
}
const STOP = new Set("about after again also another before being between could each every first from have into more most much only other over same should some such than that their them then there these they this those through under using very want what when where which while with would your article articles blog blogs content guide guides useful learn make work read writing best how the and for are but can has its not our you will".split(" "));
function visibleMarkup(html: string): string {
  return html.replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
}
function plain(html: string): string {
  return decodeHTML(visibleMarkup(html).replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ").trim();
}
function terms(value: string): Set<string> {

  return new Set((value.toLocaleLowerCase("en").match(/[\p{L}\p{N}]+/gu) ?? []).filter(word => word.length >= 4 && !STOP.has(word)));
}
function excerpt(text: string, terms: string[]): string {
  if (text.length <= 320) return text;
  const lower = text.toLocaleLowerCase("en");
  const first = Math.min(...terms.map(term => lower.indexOf(term)).filter(index => index >= 0));
  let start = Math.max(0, (Number.isFinite(first) ? first : 0) - 80);
  if (start > 0) start = text.indexOf(" ", start) + 1 || start;
  const end = Math.min(text.length, start + 300);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+\S*$/, "")}${end < text.length ? "…" : ""}`;
}
function linkedPaths(site: Site, post: Post): Set<string> {
  const paths = new Set<string>();
  for (const tag of visibleMarkup(post.html).matchAll(/<a\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const match = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+))/i.exec(tag[0]);
    if (!match) continue;
    try {
      const url = new URL(decodeHTMLAttribute(match[1] ?? match[2] ?? match[3] ?? ""), pageUrl(site.config, post.slug));
      if (url.origin === new URL(site.config.origin).origin) paths.add(canonicalPath(site.config, url.pathname));
    } catch {                                                                     }
  }
  return paths;
}
export function analyzeStrategyLinks(site: Site, rendered: RenderedSite, topics: LinkTopic[] = []): StrategyLinks {
  const pathOf = (post: Post): string => canonicalPath(site.config, pagePath(site.config, post.slug));
  const posts = rendered.kept.posts.filter(post => !post.draft && !post.noindex && rendered.pages.has(pathOf(post))
    && (!post.canonicalUrl || post.canonicalUrl === pageUrl(site.config, post.slug)));
  const links = new Map(posts.map(post => [post.slug, linkedPaths(site, post)]));
  const paths = new Set(posts.map(pathOf));
  const coverage = posts.map(post => ({ slug: post.slug, title: post.title, path: pathOf(post),
    incoming: posts.filter(from => from.slug !== post.slug && links.get(from.slug)?.has(pathOf(post))).length,
    outgoing: [...(links.get(post.slug) ?? [])].filter(path => path !== pathOf(post) && paths.has(path)).length,
  }));
  const candidates: { suggestion: StrategyLink; matches: number; sameHub: boolean }[] = [];
  for (const from of posts) {
    const paragraphs = [...visibleMarkup(from.html).matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(match => plain(match[1] ?? "")).filter(text => text.length >= 40);
    for (const to of posts) {
      if (from.slug === to.slug || links.get(from.slug)?.has(pathOf(to))) continue;
      const targetQueries = topics.filter(topic => topic.post === to.slug && topic.query.trim()).map(topic => topic.query);
      const targetTerms = terms([to.title, ...targetQueries].join(" "));
      let best: { text: string; shared: string[] } | undefined;
      for (const paragraph of paragraphs) {
        const sourceTerms = terms(paragraph);
        const shared = [...targetTerms].filter(term => sourceTerms.has(term)).sort();
        if (shared.length >= 2 && (!best || shared.length > best.shared.length)) best = { text: paragraph, shared };
      }
      if (!best) continue;
      const phrase = targetQueries.find(query => best!.text.toLocaleLowerCase("en").includes(query.toLocaleLowerCase("en")));
      const sameHub = [...from.hubs, from.cluster].filter(Boolean).some(hub => [...to.hubs, to.cluster].includes(hub));
      candidates.push({ matches: best.shared.length, sameHub, suggestion: {
        from: from.slug, to: to.slug, fromPath: pathOf(from), toPath: pathOf(to), fromTitle: from.title, toTitle: to.title,
        excerpt: excerpt(best.text, best.shared), suggestedAnchor: phrase ?? to.title, sharedTerms: best.shared,
        reason: `An authored paragraph shares ${best.shared.length} distinct terms with this destination${sameHub ? " and both articles share a topic" : ""}. No contextual link to it exists in the source article. Review reader usefulness before adding a link.`,
      } });
    }
  }
  candidates.sort((a, b) => b.matches - a.matches || Number(b.sameHub) - Number(a.sameHub) || a.suggestion.from.localeCompare(b.suggestion.from) || a.suggestion.to.localeCompare(b.suggestion.to));
  return { coverage, suggestions: candidates.slice(0, 30).map(item => item.suggestion), limitations: [
    "Suggestions use literal shared terms in authored paragraphs; they do not establish semantic relevance, demand or ranking benefit. Review the quoted context and destination before editing.",
    "Counts cover unique links between retained, indexable articles in authored bodies. Menu, related-post, archive, generated-row and standalone-page links are excluded. Zero contextual links is not proof that a page is unreachable.",
    "Static analysis does not evaluate CSS visibility. No links are inserted automatically. Suggested anchor wording is a draft; it may need to be written into the paragraph. At most 30 suggestions are returned, with lexical matches used only for ordering.",
  ] };
}
