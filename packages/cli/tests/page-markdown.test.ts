import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { renderAll } from "../src/core/build.js";
import { extraPaths, postTwin, rowTwin, writeBuild } from "../src/core/emit.js";
import { htmlToPageMarkdown, pageMarkdownFiles, pageMarkdownPath, pageMarkdownPaths } from "../src/core/page-markdown.js";
import { renderHome, renderPost } from "../src/core/pages.js";
import { renderAuthor, renderFamilyHub, renderHub, renderRow, renderStatic, renderTag } from "../src/core/pages2.js";
import { renderSearchPage } from "../src/core/search-page.js";
import { loadSite } from "../src/core/site.js";
import { renderBody } from "../src/core/markdown.js";
import { canonicalPath, outputFile, pagePath } from "../src/core/urls.js";
import { makeConfig, makePost } from "./helpers.js";

const url = "https://publication.example/blog/tools/page/2/";
function document(main: string, head = ""): string { return `<html><head><title>Useful page</title>${head}</head><body><header class="bk-head">SITE CHROME</header><main>${main}</main><footer>FOOTER CHROME</footer></body></html>`; }
function fixture() { return loadSite(resolve("tests/fixtures/site")); }

it("keeps article metadata safe and consistent with the preferred HTML and structured-data URL", () => {
  const site = fixture(), post = site.posts.find(item => item.slug === "alpha")!;
  post.title = 'A title: "quoted"\nwith another line';
  post.description = 'Summary: value # evidence';
  post.canonicalUrl = "https://publisher.example/original/";
  const markdown = postTwin(site, post), html = renderPost(site, post).html;
  const metadata = Object.fromEntries(markdown.split("\n---\n")[0]!.split("\n").slice(1).map(line => { const split = line.indexOf(": "); return [line.slice(0, split), JSON.parse(line.slice(split + 2))]; }));
  expect(metadata).toMatchObject({ title: post.title, description: post.description, url: post.canonicalUrl, authors: ["Ann"], datePublished: post.date, dateModified: post.updated });
  expect(html).toContain(`rel="canonical" href="${post.canonicalUrl}"`);
  const schemas = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(match => JSON.parse(match[1]!));
  expect(schemas.find(item => item["@type"] === "BlogPosting")).toMatchObject({ url: post.canonicalUrl, mainEntityOfPage: post.canonicalUrl });
});

it("emits rendered article components, evidence and locally resolved links in its Markdown twin", async () => {
  const site = fixture(), post = site.posts.find(item => item.slug === "alpha")!;
  for (const item of site.posts) item.updated = item.mtime = "2026-09-27"; // independent of the checkout's git history
  post.canonicalUrl = "https://publisher.example/original/";
  post.source += '\n\n## Results\n\nIntro with [local guide](../about/) and [source](https://evidence.example/study).\n\n::: table Findings\nMeasure,Result\nTime,Fast\n:::\n\n## Next steps\n\nUse the findings.';
  post.html = renderBody(post.source, "test", "");
  const output = mkdtempSync(join(tmpdir(), "blogdawg-article-markdown-"));
  site.config.article = { ...site.config.article, downloadPdf: false };
  try {
    const rendered = renderAll(site, extraPaths(site));
    expect(rendered.pages.has(canonicalPath(site.config, pagePath(site.config, post.slug))), JSON.stringify(rendered.report)).toBe(true);
    await writeBuild(rendered.kept, rendered, output);
    const html = rendered.pages.get(canonicalPath(site.config, pagePath(site.config, post.slug)))!;
    const markdown = readFileSync(join(output, "blog/alpha.md"), "utf8");
    expect(html).toContain("<table>"); expect(markdown).toContain("| Measure | Result |\n| --- | --- |\n| Time | Fast |");
    expect(markdown).toContain("[local guide](https://fixture.test/blog/about/)");
    expect(markdown).toContain("[source](https://evidence.example/study)");
    expect(markdown).toContain('url: "https://publisher.example/original/"');
    expect(markdown).toContain('authors: ["Ann"]');
    expect(markdown).toContain("Use the findings.");
    expect(markdown).toContain("At a glance");
    expect(markdown).not.toContain("::: table");
    expect(markdown).not.toContain("In this article");
    expect(markdown).not.toContain("Keep reading");
  } finally { rmSync(output, { recursive: true, force: true }); }
});

it("supports custom article and main templates without the built-in article class", () => {
  const site = fixture(), post = site.posts.find(item => item.slug === "alpha")!;
  for (const content of ["<article><h1>Custom title</h1><p>Custom article.</p></article>", "<h1>Custom title</h1><p>Custom article.</p>"]) {
    const markdown = postTwin(site, post, document(content));
    expect(markdown).toContain("# Custom title"); expect(markdown).toContain("Custom article.");
    expect(markdown).not.toContain("SITE CHROME"); expect(markdown).not.toContain("FOOTER CHROME");
  }
});

it("preserves the rendered family comparison, FAQ and links in its Markdown twin", () => {
  const site = fixture(), row = site.rows[0]!, family = site.families.find(item => item.name === row.family)!;
  row.title = 'A comparison: "one" & two'; row.description = 'Pricing: free # terms';
  row.html = '<h2>Comparison</h2><table><tr><th>Feature</th><th>Choice</th></tr><tr><td>Cost</td><td>Free | paid</td></tr></table><p><a href="../guide/">Read the guide</a></p>';
  row.faq = [{ question: 'Which works best?', answer: 'Choose based on your needs.' }];
  row.sources = ['https://source.example/one'];
  const rendered = renderRow(site, family, row), markdown = rowTwin(site, row, rendered.html);
  const metadata = Object.fromEntries(markdown.split("\n---\n")[0]!.split("\n").slice(1).map(line => { const split = line.indexOf(": "); return [line.slice(0, split), JSON.parse(line.slice(split + 2))]; }));
  expect(metadata).toMatchObject({ title: row.title, description: row.description, sources: row.sources, url: `${site.config.origin}${rendered.path}` });
  for (const content of ['Comparison', 'Feature', 'Choice', 'Cost', 'Which works best?', 'Choose based on your needs.']) { expect(rendered.html).toContain(content); expect(markdown).toContain(content); }
  expect(markdown).toContain('| Feature | Choice |\n| --- | --- |\n| Cost | Free \\| paid |');
  expect(markdown).toContain(`[Read the guide](${new URL('../guide/', `${site.config.origin}${rendered.path}`).href})`);
  expect(markdown.match(/Which works best\?/g)).toHaveLength(1);
  expect(rowTwin(site, row)).toBe(markdown);
});

it("preserves headings, nested lists, emphasis and absolute destinations in standalone Markdown", () => {
  const result = htmlToPageMarkdown(document('<h1>Useful &amp; clear</h1><p>Choose <strong>carefully</strong> with <em>evidence</em>.</p><ol start="3"><li>Read <a href="/blog/guide/">the guide</a><ul><li>Check the dates</li><li>Read <a href="../../first/">the first listing</a></li></ul></li><li>Decide</li></ol>'), url);
  expect(result).toContain("# Useful & clear");
  expect(result).toContain("Choose **carefully** with *evidence*.");
  expect(result).toContain("3. Read [the guide](https://publication.example/blog/guide/)");
  expect(result).toContain("   - Check the dates");
  expect(result).toContain("[the first listing](https://publication.example/blog/tools/first/)");
  expect(result).toContain("4. Decide");
  expect(result).not.toContain("CHROME");
});

it("excludes advertising, lead forms, hidden content and scripts but retains authored aside content", () => {
  const result = htmlToPageMarkdown(document('<nav class="bk-crumb">BREADCRUMB</nav><h1>Reader material</h1><aside><h2>Evidence note</h2><p>Known limitation.</p></aside><aside class="bk-campaign"><h2>AD PROMOTION</h2></aside><section class="bk-optin"><h2>LEAD OFFER</h2><form>EMAIL FIELD</form></section><div class="bk-cta">CTA COPY</div><p hidden>HIDDEN</p><p aria-hidden="true">DECORATIVE</p><div style="display:none">CONCEALED</div><div data-markdown-ignore>EXCLUDED</div><script>const value = "<h1>SCRIPT TITLE</h1>";</script><style>STYLE TEXT</style><template>TEMPLATE TEXT</template><form>FORM TEXT</form>'), url);
  expect(result).toContain("## Evidence note"); expect(result).toContain("Known limitation.");
  for (const excluded of ["BREADCRUMB", "AD PROMOTION", "LEAD OFFER", "EMAIL FIELD", "CTA COPY", "HIDDEN", "DECORATIVE", "CONCEALED", "EXCLUDED", "SCRIPT TITLE", "STYLE TEXT", "TEMPLATE TEXT", "FORM TEXT"]) expect(result).not.toContain(excluded);
});

it("keeps directory card headings and real browse links while omitting dynamic search controls", () => {
  const result = htmlToPageMarkdown(document('<h1>Motion tools</h1><form role="search">FILTERS</form><nav class="bk-directory-categories"><a href="/blog/tools/category/video/">Video</a></nav><ul><li><a href="/blog/tools/first/"><span>Video tool</span><h2>First tool</h2><p>Documented capabilities.</p></a></li></ul><nav class="bk-pagination"><a href="/blog/tools/">Previous</a><a href="/blog/tools/page/3/">Next</a></nav><div data-directory-results hidden>DYNAMIC RESULTS</div>'), url);
  expect(result).toContain("## [First tool](https://publication.example/blog/tools/first/)");
  expect(result).toContain("Documented capabilities.");
  expect(result).toContain("[Video](https://publication.example/blog/tools/category/video/)");
  expect(result).toContain("[Next](https://publication.example/blog/tools/page/3/)");
  expect(result).not.toContain("FILTERS"); expect(result).not.toContain("DYNAMIC RESULTS");
});

it("preserves code whitespace, tables, images and literal HTML without activating unsafe URLs", () => {
  const code = 'const sample = "```";  \n\n\n  &lt;script&gt;example&lt;/script&gt;\n';
  const result = htmlToPageMarkdown(document(`<h1>Reference</h1><pre><code class="language-js">${code}</code></pre><table><tr><th>Field</th><th>Value</th></tr><tr><td>Price</td><td>Free | paid</td></tr></table><p>Literal &lt;img onerror="example"&gt;.</p><img alt="Chart &amp; labels" src="/blog/chart.png"><p><a href="java&#x73;cript:alert(1)">Unsafe action</a> <a href="https://user:pass@example.com/">Credential URL</a> <a href="#evidence">Evidence</a></p>`), url);
  expect(result).toContain('````js\nconst sample = "```";  \n\n\n  <script>example</script>\n````');
  expect(result).toContain("| Field | Value |\n| --- | --- |\n| Price | Free \\| paid |");
  expect(result).toContain('Literal \\<img onerror="example"\\>.');
  expect(result).toContain("![Chart & labels](https://publication.example/blog/chart.png)");
  expect(result).toContain("Unsafe action"); expect(result).not.toContain("javascript:"); expect(result).not.toContain("user:pass");
  expect(result).toContain(`[Evidence](${url}#evidence)`);
});

it("maps root, mounted and paginated routes predictably under both trailing-slash policies", () => {
  const config = makeConfig();
  for (const trailingSlash of [true, false]) {
    config.trailingSlash = trailingSlash;
    expect(pageMarkdownPath(config, trailingSlash ? "/blog/" : "/blog")).toBe("/blog/index.md");
    expect(pageMarkdownPath(config, trailingSlash ? "/blog/author/ann/" : "/blog/author/ann")).toBe("/blog/author/ann.md");
    expect(pageMarkdownPath(config, "/blog/tools/category/video/page/2/")).toBe("/blog/tools/category/video/page/2.md");
    expect(() => pageMarkdownPath(config, "/different/")).toThrow("mount");
    expect(() => pageMarkdownPath(config, "/blog/%2e%2e/private/")).toThrow("Unsafe");
  }
  config.basePath = ""; expect(pageMarkdownPath(config, "/")).toBe("/index.md");
  expect(pageMarkdownPath(config, "/author/ann/")).toBe("/author/ann.md");
});

it("adds alternates and useful frontmatter to real home, hub, author, tag, family and static pages", () => {
  const site = fixture(), documents = [renderHome(site, 1), renderHome(site, 2), renderHub(site, site.hubs[0]!, 1), renderAuthor(site, site.authors[0]!, 1), renderTag(site, "testing", site.posts, 1), renderFamilyHub(site, site.families.find(family => family.name === site.rows[0]!.family)!, site.rows), renderStatic(site, site.pages[0]!)];
  const pages = new Map(documents.map(item => [item.path, item.html])), before = new Map(pages), files = pageMarkdownFiles(site, pages);
  expect(files).toHaveLength(documents.length); expect(pageMarkdownPaths(site, pages.keys())).toEqual(new Set(files.map(file => file.path)));
  expect(pages).toEqual(before);
  for (const file of files) {
    expect(file.markdown).toContain(`url: "${site.config.origin}${file.pagePath}"`);
    expect(file.markdown).toMatch(/\n# /);
    expect(file.html).toContain(`type="text/markdown" href="${site.config.origin}${file.path}"`);
    expect(file.markdown).not.toContain("Try Fixture"); expect(file.markdown).not.toContain("sources:");
  }
  expect(files.find(file => file.path === "/blog/index.md")?.markdown).toContain("https://fixture.test/blog/alpha/");
  expect(files.find(file => file.path === "/blog/about.md")?.markdown).toContain("About");
});

it("preserves existing post and generated-row twins and rejects collisions before emission", () => {
  const site = fixture(), postPath = canonicalPath(site.config, pagePath(site.config, site.posts[0]!.slug)), rowPath = canonicalPath(site.config, pagePath(site.config, site.rows[0]!.path));
  const pages = new Map([[postPath, document("<h1>Post</h1>")], [rowPath, document("<h1>Row</h1>")], ["/blog/", document("<h1>Home</h1>")]]);
  expect(pageMarkdownFiles(site, pages).map(file => file.path)).toEqual(["/blog/index.md"]);
  site.posts.push(makePost({ slug: "index" }));
  expect(() => pageMarkdownPaths(site, pages.keys())).toThrow("collision");
  expect(() => pageMarkdownFiles(site, pages)).toThrow("collision");
  site.posts.pop();
  expect(() => pageMarkdownPaths(site, ["/blog/About/", "/blog/about/"])).toThrow("collision");
});

it("exports the noindex search utility with its honest browse fallback and no fabricated results", () => {
  const site = fixture(); site.config.directories = [{ family: "tools", title: "Tools", description: "Tools.", categories: [], pageSize: 24, searchProvider: "pagefind" }];
  const search = renderSearchPage(site)[0]!, file = pageMarkdownFiles(site, new Map([[search.path, search.html]]))[0]!;
  expect(file.path).toBe("/blog/search.md"); expect(file.markdown).toContain("noindex: true");
  expect(file.markdown).toContain("# Search"); expect(file.markdown).toContain("Search needs JavaScript.");
  expect(file.markdown).toContain("[articles and directories](https://fixture.test/blog/)");
  expect(file.markdown).not.toContain("Clear all"); expect(file.markdown).not.toContain("sources:");
});

it("replaces a preexisting alternate once and safely quotes authored metadata", () => {
  const site = fixture(), html = document('<h1>Title: "quoted"</h1><p>Useful text.</p>', '<meta name="description" content="Line &quot;one&quot;"><link rel="alternate" type="text/markdown" href="/wrong.md">');
  const file = pageMarkdownFiles(site, new Map([["/blog/about/", html]]))[0]!;
  expect(file.markdown).toContain('title: "Title: \\"quoted\\""');
  expect(file.markdown).toContain('description: "Line \\"one\\""');
  expect(file.html.match(/type="text\/markdown"/g)).toHaveLength(1); expect(file.html).not.toContain("/wrong.md");
});

it("emits alternates for every retained content page and removes an omitted page's owned Markdown", async () => {
  const site = fixture(), output = mkdtempSync(join(tmpdir(), "blogdawg-page-markdown-"));
  site.config.article = { ...site.config.article, downloadPdf: false };
  try {
    const rendered = renderAll(site, extraPaths(site));
    await writeBuild(rendered.kept, rendered, output);
    for (const path of rendered.pages.keys()) {
      const html = readFileSync(outputFile(output, path, site.config.trailingSlash), "utf8");
      expect(html, path).toMatch(/<link rel="alternate" type="text\/markdown" href="[^"]+">/);
    }
    const about = join(output, "blog/about.md"); expect(existsSync(about)).toBe(true);
    site.pages = site.pages.filter(page => page.slug !== "about");
    const pruned = renderAll(site, extraPaths(site));
    await writeBuild(pruned.kept, pruned, output);
    expect(existsSync(about)).toBe(false); expect(existsSync(join(output, "blog/index.md"))).toBe(true);
  } finally { rmSync(output, { recursive: true, force: true }); }
});

it("does not expose links inside hidden browse-navigation branches in Markdown", () => {
  const html = document('<nav class="bk-directory-alphabet"><a href="/visible">Visible</a><div hidden><a href="/hidden">Hidden</a></div></nav>');
  const markdown = htmlToPageMarkdown(html, "https://fixture.test/blog/");
  expect(markdown).toContain("[Visible](https://fixture.test/visible)");
  expect(markdown).not.toContain("Hidden");
  expect(markdown).not.toContain("/hidden");
});


it("converts a large code sample with many backtick runs without overflowing", () => {
  const content = "`a".repeat(150000), markdown = htmlToPageMarkdown(document(`<pre><code>${content}</code></pre>`), url);
  expect(markdown).toContain(`\`\`\`\n${content}\n\`\`\``);
});
