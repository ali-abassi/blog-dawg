import { expect, it } from "vitest";
import { articleAiPrompt, articleListenText, renderArticleTools } from "../src/core/article-tools.js";
import { makeConfig, makePost } from "./helpers.js";

it("uses public canonical context, preserves escaping, and excludes injected page furniture from narration", () => {
  const config = makeConfig(), post = makePost();
  config.siteName = 'A & B </textarea><script>bad</script>';
  post.canonicalUrl = "https://publisher.example/original/";
  post.html = '<h2 id="evidence">Evidence</h2><p>A &amp; B did the work.</p><script>bad()</script><style>bad</style>';
  const html = renderArticleTools(config, post);
  expect(articleListenText(post)).toBe('Evidence\nA & B did the work.');
  expect(articleAiPrompt(config, post)).toContain(post.canonicalUrl);
  expect(html).toContain('download="hello.pdf"');
  expect(html).not.toContain('</textarea><script>bad');
  expect(html).toContain('rel="noopener noreferrer"');
  expect(html).toContain('Copy this if the service does not prefill it.');
  const json = html.match(/id="bk-listen-data">([\s\S]*?)<\/script>/)?.[1];
  expect(JSON.parse(json!).text).toContain('A & B did the work.');
});

it("lets the owner disable every utility and customize the AI prompt without changing provider hosts", () => {
  const config = makeConfig(), post = makePost();
  config.article = { contents: true, infographicPosition: "mid-article", downloadPdf: false, listen: false, aiLinks: false };
  expect(renderArticleTools(config, post)).toBe("");
  config.article.aiLinks = true;
  config.article.aiPrompt = 'Find sourced information about {brand}. Use {url}. Title: {title}';
  expect(articleAiPrompt(config, post)).toContain('Find sourced information about');
  const html = renderArticleTools(config, post);
  expect(html).not.toContain('data-audio');
  expect(html).not.toContain('.pdf');
  expect(html).toContain('https://chatgpt.com/?q=');
  expect(html).toContain('https://claude.ai/new?q=');
});

it("does not narrate concealed authored copy", () => {
  const post = makePost();
  post.html = '<p hidden>Old price</p><div aria-hidden="true">Duplicate</div><p style="display:none">Secret</p><p>Current price</p>';
  expect(articleListenText(post)).toBe("Current price");
});
