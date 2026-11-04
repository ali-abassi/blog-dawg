import { afterEach, expect, it } from "vitest";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { articleBody, articleContents } from "../src/core/article.js";
import { renderOptin, validateGrowth, writeGrowth, LOCAL_LEAD_ENDPOINT } from "../src/core/growth.js";
import { loadSite } from "../src/core/site.js";
import { renderPost } from "../src/core/pages.js";
import { runNew } from "../src/commands/new.js";
import { parseArgs } from "../src/commands/shared.js";
const roots: string[] = [];
function fixture(): string { const root = mkdtempSync(join(tmpdir(), "blogdawg-experience-")); roots.push(root); cpSync(new URL("./fixtures/site", import.meta.url), root, { recursive: true }); return root; }
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
it("places the mandatory visual at configured boundaries and adds direct contents navigation", () => {
  const html = '<p>Answer</p><h2 id="one">One</h2><p>Evidence</p><h2 id="two">Two</h2><p>Example</p>';
  expect(articleBody(html, "", "", "", "VISUAL", "after-intro")).toContain('</p>VISUAL<h2 id="one">');
  expect(articleBody(html, "", "", "", "VISUAL", "mid-article")).toContain('</p>VISUAL<h2 id="two">');
  expect(articleBody(html, "", "", "", "VISUAL", "article-end")).toBe(html + "VISUAL");
  expect(articleContents(html, [{id:"visual",label:"The visual summary"}])).toContain('href="#visual"');
});
it("keeps local form behavior truthful and external consent specific and escaped", () => {
  const root = fixture(), site = loadSite(root), post = site.posts[0]!;
  const optin = {scope:"site",key:"",enabled:true,title:"Keep this guide",body:"A useful resource",button:"Get it",privacy:"/privacy/",endpoint:LOCAL_LEAD_ENDPOINT,resource:"",image:"",consentText:"Subscribe forever",assurance:"Instant email delivery",benefits:["<script>no</script>"]};
  const growth = validateGrowth({version:1,campaigns:[],placements:[],optins:[optin]}); writeGrowth(root,growth);
  let html = renderOptin(root,site.config,post);
  expect(html).toContain("No subscription or email delivery"); expect(html).not.toContain("download is ready"); expect(html).not.toContain("Subscribe forever"); expect(html).not.toContain("Instant email delivery"); expect(html).toContain("&lt;script&gt;no&lt;/script&gt;");
  growth.optins[0]!.endpoint="https://example.com/subscribe"; growth.optins[0]!.consentText="Send the checklist only."; growth.optins[0]!.assurance="Check your inbox."; writeGrowth(root,growth);
  html=renderOptin(root,site.config,post); expect(html).toContain("Send the checklist only."); expect(html).not.toContain("occasional notes"); expect(html).toContain('aria-describedby=');
  expect(() => validateGrowth({...growth,optins:[{...optin,benefits:Array(5).fill("Too many")}]})).toThrow("up to four");
});
it("renders visible FAQs once and respects contents configuration", () => {
  const root=fixture(), site=loadSite(root), post=site.posts[0]!;
  post.html += '<h2 id="frequently-asked-questions">Frequently asked questions</h2><h3>Is it useful?</h3><p>Yes, with evidence.</p>';
  post.faq=[{question:"Is it useful?",answer:"Yes, with evidence."}];
  site.config.article={contents:false,infographicPosition:"article-end"};
  const html=renderPost(site,post).html;
  expect(html.match(/<h3>Is it useful\?<\/h3>/g)).toHaveLength(1); expect(html).not.toContain('class="bk-contents"');
});
it("scaffolds distinct evidence-led article templates as unpublished drafts", () => {
  const root=fixture();
  for(const template of ["essay","how-to","comparison","alternatives","examples","glossary"]){
    runNew(["post"],parseArgs(["--root",root,"--title",`Guide ${template}`,"--slug",`guide-${template}`,"--template",template]).flags,true);
    const source=readFileSync(join(root,"content/posts",`guide-${template}.md`),"utf8");
    expect(source).toContain("draft: true");expect(source).toContain("## ");expect(source).toContain("Visual summary");
  }
  expect(readFileSync(join(root,"content/posts/guide-comparison.md"),"utf8")).toContain("What we compared and how");
  expect(() => runNew(["post"],parseArgs(["--root",root,"--title","Bad","--template","typo"]).flags,true)).toThrow("Unknown article template");
});
it("keeps Guide's introduction first while retaining shared SEO, media and conversion behavior", () => {
  const site = loadSite(fileURLToPath(new URL("../../../examples/showcase-blog", import.meta.url)));
  const post = site.posts.find(entry => entry.slug === "publishing-checklist")!;
  const studio = renderPost(site, post).html;
  site.config.theme = "guide";
  const guide = renderPost(site, post).html;
  expect(guide.slice(guide.indexOf("<head>"), guide.indexOf("</head>"))).toBe(studio.slice(studio.indexOf("<head>"), studio.indexOf("</head>")));
  expect(guide.indexOf("A publishing checklist should prevent")).toBeLessThan(guide.indexOf('class="bk-hero"'));
  expect(guide.indexOf('class="bk-hero"')).toBeLessThan(guide.indexOf('<h2 id="check-that-the-promise-is-delivered"'));
  expect(guide.indexOf('class="bk-hero"')).toBeLessThan(guide.indexOf('id="bk-visual-publishing-checklist"'));
  expect(guide).toContain('<div class="bk-guide-mobile-contents"><details class="bk-contents"><summary>');
  expect(guide.match(/class="bk-hero"/g)).toHaveLength(1);
  expect(guide.match(/id="reader-resource"/g)).toHaveLength(1);
  for (const marker of ['class="bk-guide-rail"', 'href="#check-that-the-promise-is-delivered"', 'id="bk-visual-publishing-checklist"', 'aria-label="Advertisement"', 'rel="sponsored"', 'class="bk-image-slot"', 'type="email"', 'name="consent"', 'No email is sent.', 'publishing-checklist-pinterest.png', 'publishing-checklist-x.png']) expect(guide).toContain(marker);
  expect(guide).toContain('<script src="/blog/guide-progress.js" defer></script>');
  site.config.article!.readingProgress = false;
  site.config.article!.listen = false;
  site.config.article!.aiLinks = false;
  const withoutProgress = renderPost(site, post).html;
  expect(withoutProgress).not.toContain('class="bk-reading-progress"');
  expect(withoutProgress).not.toMatch(/<script(?![^>]*type="application\/ld\+json")/);
  expect(withoutProgress).toContain('class="bk-guide-rail"');
});
it("removes the Guide rail when disabled or a draft has no sections to navigate", () => {
  const site = loadSite(fixture()), post = site.posts[0]!;
  site.config.theme = "guide";
  site.config.article = { contents: false, infographicPosition: "article-end" };
  let html = renderPost(site, post).html;
  expect(html).not.toContain('class="bk-guide-rail"');
  expect(html).toContain('bk-guide-no-contents');
  site.config.article.contents = true;
  post.draft = true;
  post.html = "<p>A short note without sections.</p>";
  html = renderPost(site, post).html;
  expect(html).not.toContain('class="bk-guide-rail"');
  expect(html).toContain("A short note without sections.");
});
