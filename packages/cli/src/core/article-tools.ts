import { decodeHTML } from "entities";
import { seoHtml, seoConcealed, type SeoElement } from "./seo-html.js";
import { articlePdfPath } from "./article-pdf.js";
import { canonicalPath, pagePath } from "./urls.js";
import { escapeAttr, escapeHtml, escapeJsonLd } from "./util.js";
import type { BlogConfig, Post } from "./types.js";

export function articleListenText(post: Post): string {
  const pending: (SeoElement | string | { separator: string })[] = [seoHtml(post.html)];
  let text = "";
  while (pending.length) {
    const item = pending.pop()!;
    if (typeof item === "string") { text += decodeHTML(item); continue; }
    if ("separator" in item) { text += item.separator; continue; }
    if (seoConcealed(item)) continue;
    const separator = /^(?:td|th)$/.test(item.tag) ? " " : /^(?:p|div|section|h[1-6]|li|tr|blockquote|pre|br)$/.test(item.tag) ? "\n" : "";
    if (separator) pending.push({ separator });
    for (let index = item.children.length - 1; index >= 0; index--) pending.push(item.children[index]!);
  }
  return text.replace(/[\t ]+/g, " ").replace(/ *\n */g, "\n").trim();
}

export function articleAiPrompt(config: BlogConfig, post: Post): string {
  const url = post.canonicalUrl || `${config.origin}${canonicalPath(config, pagePath(config, post.slug))}`;
  const template = config.article?.aiPrompt || 'Read "{title}" by {brand}: {url}. Summarize its main points, cite the article, and distinguish its claims from independently verified facts. If you cannot access the page, say so and ask me to paste it. If I ask about {brand}, search for current sources and cite them.';
  return template.replace(/\{(title|brand|url)\}/g, (_match, key: string) => ({ title: post.title, brand: config.siteName, url })[key] ?? "");
}

export function renderArticleTools(config: BlogConfig, post: Post): string {
  const pdf = config.article?.downloadPdf !== false && !post.draft && !post.noindex;
  const listen = config.article?.listen !== false;
  const ai = config.article?.aiLinks !== false;
  if (!pdf && !listen && !ai) return "";
  const download = pdf ? `<a class="bk-download-pdf" href="${escapeAttr(articlePdfPath(config, post.slug))}" download="${escapeAttr(post.slug)}.pdf" type="application/pdf">Download PDF <span aria-hidden="true">↓</span></a>` : "";
  const audio = listen ? `<div class="bk-audio" data-audio hidden><button type="button" data-listen>Listen</button><button type="button" data-stop hidden>Stop</button><label class="bk-audio-speed">Speed <select data-speed aria-label="Listening speed"><option value="0.8">0.8×</option><option value="1" selected>1×</option><option value="1.2">1.2×</option><option value="1.5">1.5×</option></select></label><span data-audio-status role="status">Browser voice</span></div><noscript><small>Listening needs JavaScript. You can still read the article.</small></noscript><script type="application/json" id="bk-listen-data">${escapeJsonLd(JSON.stringify({ title: post.title, text: `${post.description}\n\n${articleListenText(post)}`, lang: config.lang }))}</script>` : "";
  const prompt = articleAiPrompt(config, post);
  const assistants = ai ? `<details class="bk-ai-tools"><summary>Explore with AI</summary><p>Ask about this article or its publisher. Opens an external AI service; sign-in may be required.</p><div class="bk-ai-links"><a href="https://chatgpt.com/?q=${escapeAttr(encodeURIComponent(prompt))}" target="_blank" rel="noopener noreferrer">Ask ChatGPT ↗</a><a href="https://claude.ai/new?q=${escapeAttr(encodeURIComponent(prompt))}" target="_blank" rel="noopener noreferrer">Ask Claude ↗</a></div><label for="bk-ai-prompt">Your prompt <small>Copy this if the service does not prefill it.</small></label><textarea id="bk-ai-prompt" data-ai-prompt readonly rows="5">${escapeHtml(prompt)}</textarea><button type="button" data-copy-prompt hidden>Copy prompt</button><span data-copy-status role="status"></span></details>` : "";
  return `<section class="bk-article-tools" aria-label="Article tools"><div class="bk-reading-actions">${download}${audio}</div>${assistants}</section>${listen || ai ? `<script src="${escapeAttr(config.basePath)}/article-tools.js" defer></script>` : ""}`;
}
