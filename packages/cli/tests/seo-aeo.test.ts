import { afterEach, expect, it } from "vitest";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { loadSite } from "../src/core/site.js";
import { renderAll } from "../src/core/build.js";
import { extraPaths } from "../src/core/emit.js";
import { renderedSeoIssues, seoReport } from "../src/core/seo.js";
const fixture = new URL("./fixtures/site", import.meta.url).pathname, directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });
function context() {
  const site = loadSite(fixture); for (const post of site.posts) post.mtime = post.updated;
  const pages = renderAll(site, extraPaths(site)).pages, post = site.posts[0]!, path = `/blog/${post.slug}/`;
  const checks = () => seoReport(site, { errors: [], warnings: [] }, pages).checks.filter(check => check.path === path);
  return { site, pages, post, path, checks, named: (name: string) => checks().find(check => check.check === name)! };
}
it("does not count commented, hidden, inert, fake href or same-origin links as sources", () => {
  const c = context(); c.post.html = `<p>Original observations should be documented with a reproducible method.</p>
    <!-- <a href="https://source.test/comment">Comment</a> -->
    <script>"<a href='https://source.test/script'>Script</a>"</script>
    <template><a href="https://source.test/template">Template</a></template>
    <p hidden><a href="https://source.test/hidden">Hidden</a></p>
    <p style="display:none"><a href="https://source.test/style">Hidden style</a></p>
    <a title='A fake href="https://source.test/fake"'>Not a link</a>
    <a href="${c.site.config.origin}/internal/">Our own page</a>`;
  expect(c.named("Source links").status).toBe("amber");
  c.post.html += '<p>Compare the <a href="//source.test/paper">caf&eacute; field study</a> before repeating its claim.</p>';
  expect(c.named("Source links")).toMatchObject({ status: "green", message: expect.stringContaining("1 named external") });
});
it("requires actual reading text rather than metadata, infographic labels or article tools", () => {
  const c = context(), head = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(c.pages.get(c.path)!)![1];
  c.pages.set(c.path, `<html><head>${head}</head><body><main><article><header><h1>${c.post.title}</h1><p>A description is metadata.</p></header><div class="bk-body"><div class="bk-article-tools"><p>Summarize this article in ChatGPT or Claude.</p><a href="https://chatgpt.com/">ChatGPT</a></div><script type="application/json">{"body":"The original article copied for playback"}</script><textarea>AI query with copied article prose</textarea><figure class="bk-infographic"><p>Generated visual summary text</p></figure><p hidden>Hidden authored copy</p></div></article></main></body></html>`);
  expect(c.named("Readable article text").status).toBe("red");
  expect(renderedSeoIssues(c.site, c.pages)).toContainEqual(expect.objectContaining({ path: c.path, code: "SEO-READABLE-ARTICLE-TEXT" }));
  expect(c.named("Snippet-eligible article text").status).toBe("unknown");
});
it("handles supported data-nosnippet boundaries including inherited false-valued boolean attributes", () => {
  const c = context();
  c.pages.set(c.path, '<main><article><section data-nosnippet="false"><div class="bk-body"><p>A useful, accessible explanation remains readable on the page.</p></div></section></article></main>');
  expect(c.named("Readable article text").status).toBe("green"); expect(c.named("Snippet-eligible article text").status).toBe("amber");
  c.pages.set(c.path, '<main><article><div class="bk-body"><p data-nosnippet="true">This unsupported p attribute does not hide text from Google snippets.</p><div data-nosnippet>Some deliberately excluded text.</div></div></article></main>');
  expect(c.named("Snippet-eligible article text").status).toBe("green");
});
it("keeps answer quality unmeasured while surfacing the real opening excerpt and clear missing-intro guidance", () => {
  const c = context(); c.post.html = '<p>The caf&eacute; checklist records actual observations &amp; who will resolve each exception.</p><h2>Evidence</h2><p>Review what the record establishes.</p>';
  expect(c.named("Opening answer review")).toMatchObject({ status: "unknown", message: expect.stringContaining("café checklist") });
  c.post.html = '<h2>The evidence</h2><p>A narrative may intentionally start here.</p>';
  expect(c.named("Opening answer review")).toMatchObject({ status: "amber", message: expect.stringContaining("not an indexing requirement") });
});
it("checks reader-accessible author profiles and accepts sameAs as a schema identity alternative", () => {
  const c = context(); expect(c.named("Visible author profile").status).toBe("green");
  c.pages.delete("/blog/author/ann/"); expect(c.named("Visible author profile").status).toBe("amber");
  const html = c.pages.get(c.path)!.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, (tag, json: string) => {
    const data = JSON.parse(json); if (data["@type"] !== "BlogPosting") return tag;
    data.author = [{ "@type": "Person", name: "Ann", sameAs: ["https://writer.example.test/ann"] }];
    return `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
  });
  c.pages.set(c.path, html); expect(c.named("Schema author identity").status).toBe("green");
});
it("ignores inert metadata lookalikes and requires the actual canonical inside the head", () => {
  const c = context(), original = c.pages.get(c.path)!, canonical = /<link\b[^>]*rel="canonical"[^>]*>/.exec(original)![0];
  c.pages.set(c.path, original.replace(canonical, `<!-- ${canonical} --><script>const example = '${canonical}'</script><template>${canonical}</template>`).replace("</article>", `${canonical}</article>`));
  expect(c.named("Canonical URL").status).toBe("red");
  c.pages.set(c.path, original.replace("</head>", '<!-- <script type="application/ld+json">{not-json}</script> --></head>'));
  expect(c.named("Article schema").status).toBe("green");
  c.pages.set(c.path, original.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, "<!-- <title>Example title, not metadata</title> -->"));
  expect(c.named("Rendered title").status).toBe("red");
  const siteChecks = seoReport(c.site, { errors: [], warnings: [] }, c.pages).checks;
  for (const name of ["AI search crawler access", "AI citations and answer quality"]) expect(siteChecks.find(check => check.check === name)?.status).toBe("unknown");
});
it("the actual CLI rejects a metadata-only custom template even when its utility widgets contain article text", () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-aeo-cli-")); directories.push(root); cpSync(fixture, root, { recursive: true });
  for (const name of readdirSync(join(root, "content/posts"))) {
    const file = join(root, "content/posts", name), source = readFileSync(file, "utf8");
    const date = /^updated: (\d{4}-\d{2}-\d{2})$/m.exec(source)?.[1] ?? /^date: (\d{4}-\d{2}-\d{2})$/m.exec(source)![1]!;
    const snapshot = new Date(`${date}T12:00:00Z`); utimesSync(file, snapshot, snapshot);
  }
  mkdirSync(join(root, "templates"), { recursive: true });
  writeFileSync(join(root, "templates/post.html"), '<!doctype html><html><head>{{{head}}}</head><body><main><article><header><h1>{{siteName}}</h1></header><div class="bk-body"><div class="bk-article-tools"><p>Utility text with a complete answer.</p><a href="https://chatgpt.com/">Ask ChatGPT</a></div><textarea>Copied article text</textarea><script type="application/json">{"body":"Full copied text"}</script></div></article></main></body></html>');
  const result = spawnSync(process.execPath, [new URL("../dist/cli.js", import.meta.url).pathname, "check", "--root", root, "--json"], { encoding: "utf8", timeout: 20000 });
  expect(result.error).toBeUndefined(); expect(result.status).toBe(1);
  const reply = JSON.parse(result.stdout); expect(reply.errors).toContainEqual(expect.objectContaining({ code: "SEO-READABLE-ARTICLE-TEXT" }));
});
