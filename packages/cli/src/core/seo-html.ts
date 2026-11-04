import { decodeHTML, decodeHTMLAttribute } from "entities";
export interface SeoElement { tag: string; raw: string; attributes: Map<string, string>; children: (SeoElement | string)[]; parent?: SeoElement }
const VOID = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
const INERT = new Set("head script style template noscript textarea".split(" "));
export function seoHtml(html: string): SeoElement {
  const root: SeoElement = { tag: "#root", raw: "", attributes: new Map(), children: [] }, stack = [root];
  const tokens = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<\/?([a-z][\w:-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
  let offset = 0;
  for (let match = tokens.exec(html); match; match = tokens.exec(html)) {
    const parent = stack[stack.length - 1]!;
    parent.children.push(html.slice(offset, match.index)); offset = tokens.lastIndex;
    const tag = match[1]?.toLowerCase(); if (!tag) continue;
    if (match[0].startsWith("</")) { let at = stack.length - 1; while (at > 0 && stack[at]!.tag !== tag) at--; if (at > 0) stack.length = at; continue; }
    const attributes = new Map<string, string>();
    const source = match[0].slice(/^<[^\s/>]+/.exec(match[0])?.[0].length ?? 0, -1);
    for (const item of source.matchAll(/([^\s=\/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      const name = item[1]!.toLowerCase(); if (!attributes.has(name)) attributes.set(name, decodeHTMLAttribute(item[2] ?? item[3] ?? item[4] ?? ""));
    }
    const node: SeoElement = { tag, raw: match[0], attributes, children: [], parent }; parent.children.push(node);
    if (["script", "style", "textarea"].includes(tag)) {
      const close = new RegExp(`<\\/${tag}\\s*>`, "gi"); close.lastIndex = offset;
      const ending = close.exec(html); node.children.push(html.slice(offset, ending?.index ?? html.length));
      offset = ending ? close.lastIndex : html.length; tokens.lastIndex = offset;
    } else if (!VOID.has(tag)) stack.push(node);
  }
  stack[stack.length - 1]!.children.push(html.slice(offset)); return root;
}
function descendants(root: SeoElement, readable: boolean): SeoElement[] {
  if (readable && seoConcealed(root)) return [];
  const result: SeoElement[] = [], stack: SeoElement[] = [];
  const addChildren = (node: SeoElement): void => {
    for (let index = node.children.length - 1; index >= 0; index--) {
      const child = node.children[index];
      if (typeof child !== "string" && child && (!readable || !seoConcealed(child))) stack.push(child);
    }
  };
  addChildren(root);
  while (stack.length) { const node = stack.pop()!; result.push(node); addChildren(node); }
  return result;
}
export function seoElements(root: SeoElement): SeoElement[] { return descendants(root, false); }
export function seoConcealed(node: SeoElement): boolean {
  return INERT.has(node.tag) || node.attributes.has("hidden") || node.attributes.get("aria-hidden") === "true"
    || /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(node.attributes.get("style") ?? "");
}
export function seoReadableElements(root: SeoElement): SeoElement[] { return descendants(root, true); }
export interface SeoTextOptions { snippet?: boolean; omitTags?: Set<string>; omitClasses?: Set<string> }
export function seoText(root: SeoElement, options: SeoTextOptions = {}): string {
  for (let ancestor = root.parent; ancestor; ancestor = ancestor.parent) {
    if (seoConcealed(ancestor) || options.snippet && ["div", "span", "section"].includes(ancestor.tag) && ancestor.attributes.has("data-nosnippet")) return "";
  }
  const pending: (SeoElement | string | null)[] = [root];
  let result = "";
  while (pending.length) {
    const item = pending.pop()!;
    if (item === null) { result += " "; continue; }
    if (typeof item === "string") { result += decodeHTML(item); continue; }
    if (seoConcealed(item) || options.omitTags?.has(item.tag)
      || (item.attributes.get("class") ?? "").split(/\s+/).some(name => options.omitClasses?.has(name))
      || options.snippet && ["div", "span", "section"].includes(item.tag) && item.attributes.has("data-nosnippet")) continue;
    const block = /^(?:p|div|section|li|td|th|tr|pre|br|h[1-6])$/.test(item.tag);
    if (block) { result += " "; pending.push(null); }
    for (let index = item.children.length - 1; index >= 0; index--) pending.push(item.children[index]!);
  }
  return result.replace(/\s+/g, " ").trim();
}
export function seoClass(node: SeoElement, name: string): boolean { return (node.attributes.get("class") ?? "").split(/\s+/).includes(name); }
