import { decodeHTML } from "entities";
import { marked } from "marked";

function fail(where: string, message: string): never { throw new Error(`${where}: ${message}`); }

function safeHref(href: string, where: string): void {
  const value = decodeHTML(href);
  if (/[\u0000-\u0020\u007f<>"\\]/.test(value)) fail(where, "Markdown URLs cannot contain controls, whitespace, or unsafe characters.");
  let decoded: string;
  try { decoded = decodeURIComponent(value); } catch { return fail(where, "Markdown URL encoding is invalid."); }
  if (/[\u0000-\u001f\u007f\\]/.test(decoded)) fail(where, "Markdown URLs cannot contain encoded controls or backslashes.");
  if (value.startsWith("#")) return;
  if (value.startsWith("/") && !value.startsWith("//")) {
    const path = decoded.split(/[?#]/, 1)[0] ?? "";
    if (path.startsWith("//") || path.split("/").some(part => part === "." || part === "..")) fail(where, "Markdown root-relative URLs must not escape their path.");
    return;
  }
  let url: URL;
  try { url = new URL(value); } catch { return fail(where, "Markdown links and images need HTTPS, a safe root-relative path, or a fragment anchor."); }
  if (!/^https:\/\//i.test(value) || url.protocol !== "https:" || url.username || url.password) fail(where, "Markdown external URLs must use HTTPS without credentials.");
}

export function validateDirectoryMarkdown(markdown: string, where: string): void {
  marked.walkTokens(marked.lexer(markdown), token => {
    if (token.type === "html") fail(where, "Directory bodies accept Markdown, not raw HTML. Put HTML examples inside fenced code blocks.");
    if (token.type === "link" || token.type === "image") safeHref(String(token.href), where);
  });
}
