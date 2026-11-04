import { decodeHTML, decodeHTMLAttribute } from "entities";
import { escapeAttr, escapeHtml } from "./util.js";

export interface ArticleSection { id: string; label: string }

export function articleSections(html: string): ArticleSection[] {
  return [...html.matchAll(/<h2\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/h2>/g)].map(match => ({
    id: decodeHTMLAttribute(match[1] ?? ""), label: decodeHTML((match[2] ?? "").replace(/<[^>]+>/g, "")),
  }));
}

export function articleContents(html: string, extras: ArticleSection[] = [], expanded = true): string {
  const sections = articleSections(html);
  if (sections.length < 2 && extras.length === 0) return "";
  const links = sections.map(section => `<li><a href="#${escapeAttr(section.id)}">${escapeHtml(section.label)}</a></li>`).join("");
  const resources = extras.length ? `<div class="bk-contents-extras">${extras.map(section => `<a href="#${escapeAttr(section.id)}">${escapeHtml(section.label)}</a>`).join("")}</div>` : "";
  return `<details class="bk-contents"${expanded ? " open" : ""}><summary>In this article</summary><nav aria-label="Table of contents"><ol>${links}</ol>${resources}</nav></details>`;
}

export function articleBody(html: string, afterIntro: string, middle: string, image = "", infographic = "", position: "after-intro" | "mid-article" | "article-end" = "mid-article"): string {
  const sections = [...html.matchAll(/<h2\b/g)];
  const first = sections[0]?.index;
  const mid = sections[Math.max(1, Math.floor(sections.length / 2))]?.index;
  const imageAt = sections[Math.min(sections.length - 1, Math.floor(sections.length * 0.7))]?.index;
  const inserts = [{ at: first ?? html.length, content: afterIntro }, { at: mid ?? html.length, content: middle }, { at: imageAt ?? html.length, content: image }];
  inserts.push({ at: position === "after-intro" ? first ?? html.length : position === "mid-article" ? mid ?? html.length : html.length, content: infographic });
  let body = html;
  for (const insert of inserts.sort((a, b) => b.at - a.at)) body = body.slice(0, insert.at) + insert.content + body.slice(insert.at);
  return body;
}
