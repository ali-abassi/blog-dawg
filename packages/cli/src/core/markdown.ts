import { marked, Renderer } from "marked";
import { liftBlocks, renderBlock, type ComponentContext } from "./components.js";
import { slugifyText } from "./util.js";

const renderer = new Renderer();
const renderLink = renderer.link.bind(renderer);
renderer.link = (href, title, label) => {
  const html = renderLink(href, title, label);
  return /^https?:\/\//i.test(href) ? html.replace("<a ", '<a rel="noopener" ') : html;
};

function asString(value: string | Promise<string>): string {
  if (typeof value !== "string") throw new Error("Blog Dawg: unexpected async Markdown render.");
  return value;
}

export function renderInline(markdown: string): string {
  return asString(marked.parseInline(markdown.trim(), { renderer }));
}

export function renderBlocks(markdown: string): string {
  return wrapMarkdownTables(addHeadingIds(asString(marked.parse(markdown.trim(), { renderer }))));
}

function wrapMarkdownTables(html: string): string {
  return html.replace(/<table\b[^>]*>[\s\S]*?<\/table>/g, table => `<div class="bk-table" role="region" aria-label="Table" tabindex="0">${table}</div>`);
}

function addHeadingIds(html: string): string {
  const seen = new Map<string, number>();
  return html.replace(/<h([1-6])>(.*?)<\/h\1>/g, (_tag, level: string, inner: string) => {
    const text = inner.replace(/<[^>]+>/g, "");
    const slug = slugifyText(text) || "section";
    const count = (seen.get(slug) ?? 0) + 1;
    seen.set(slug, count);
    return `<h${level} id="${slug}${count > 1 ? `-${count}` : ""}">${inner}</h${level}>`;
  });
}

export function renderBody(source: string, where: string, ctaHtml: string): string {
  const lifted = liftBlocks(source, where);
  const context: ComponentContext = { ctaHtml, inline: renderInline };
  let html = wrapMarkdownTables(addHeadingIds(asString(marked.parse(lifted.body, { renderer }))));
  lifted.blocks.forEach((block, order) => {
    const token = `<p>bkcomponent${order + 1}qz</p>`;
    html = html.includes(token)
      ? html.replace(token, renderBlock(block, where, context))
      : html.replace(`bkcomponent${order + 1}qz`, renderBlock(block, where, context));
  });
  return html;
}

function cleanFaqText(html: string): string {
  return html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

function pushFaqPair(pairs: { question: string; answer: string }[], question: string, answer: string): void {
  if (question === "" || answer === "") return;
  pairs.push({ question, answer });
}

function faqPairs(body: string): { question: string; answer: string }[] {
  const pairs: { question: string; answer: string }[] = [];
  const pattern = /<h3[^>]*>(.*?)<\/h3>\s*<p>(.*?)<\/p>/g;
  let match = pattern.exec(body);
  while (match) {
    pushFaqPair(pairs, cleanFaqText(match[1] ?? ""), cleanFaqText(match[2] ?? ""));
    match = pattern.exec(body);
  }
  return pairs;
}

export function extractFaq(html: string): { question: string; answer: string }[] {
  const section = /<h2 id="frequently-asked-questions">.*?<\/h2>([\s\S]*?)(?=<h2|$)/.exec(html);
  if (!section) return [];
  return faqPairs(section[1] ?? "");
}
