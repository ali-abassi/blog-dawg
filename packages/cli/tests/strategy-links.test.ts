import { expect, it } from "vitest";
import { analyzeStrategyLinks } from "../src/core/strategy-links.js";
import { loadSite } from "../src/core/site.js";
import type { RenderedSite } from "../src/core/build.js";
import { makePost } from "./helpers.js";
import { canonicalPath, pagePath } from "../src/core/urls.js";
const fixture = new URL("./fixtures/site", import.meta.url).pathname;
function setup() {
  const site = loadSite(fixture);
  const first = makePost(); Object.assign(first, { slug: "planning", title: "Plan an editorial workflow", html: '<p>The publishing checklist helps editors verify sources and spot missing evidence before sending a draft for review.</p>', hubs: ["category/apps"], canonicalUrl: "" });
  const second = makePost(); Object.assign(second, { slug: "checklist", title: "The publishing checklist", html: '<p>Check the evidence for every consequential claim. Open the original source before sharing it with readers.</p>', hubs: ["category/apps"], canonicalUrl: "" });
  site.posts = [first, second];
  const rendered: RenderedSite = { kept: site, pages: new Map(site.posts.map(post => [canonicalPath(site.config, pagePath(site.config, post.slug)), "<html></html>"])), omitted: [], report: { errors: [], warnings: [] }, known: new Set(), skip: new Set() };
  return { site, rendered, first, second };
}
it("suggests only context supported by two real terms and exposes its evidence", () => {
  const {site,rendered}=setup(); const report=analyzeStrategyLinks(site,rendered,[{id:"check",query:"publishing checklist",post:"checklist"}]);
  expect(report.suggestions).toHaveLength(1); expect(report.suggestions[0]).toMatchObject({from:"planning",to:"checklist",suggestedAnchor:"publishing checklist",sharedTerms:["checklist","publishing"]});
  expect(report.suggestions[0]?.excerpt).toContain("helps editors verify sources"); expect(report.coverage[1]?.incoming).toBe(0);
});
it("normalizes same-origin absolute and relative body links, ignoring navigation", () => {
  const {site,rendered,first}=setup();
  for (const href of [`${site.config.origin}/blog/checklist/?source=article#check`, "../checklist/", "/blog/checklist"]) {
    first.html=`<p>A <a href='${href}'>publishing checklist</a> helps editors verify sources before sharing.</p>`;
    const result=analyzeStrategyLinks(site,rendered); expect(result.suggestions).toHaveLength(0);expect(result.coverage[1]?.incoming).toBe(1);expect(result.coverage[0]?.outgoing).toBe(1);
  }
});
it("excludes drafts, noindex, omitted pages and offsite canonical targets", () => {
  for (const mode of ["draft","noindex","omitted","canonical"]) {
    const {site,rendered,second}=setup();
    if(mode==="draft")second.draft=true; if(mode==="noindex")second.noindex=true;
    if(mode==="omitted")rendered.pages.delete("/blog/checklist/"); if(mode==="canonical")second.canonicalUrl="https://elsewhere.test/checklist/";
    expect(analyzeStrategyLinks(site,rendered).suggestions).toEqual([]);
  }
});
it("does not infer a useful link from hub membership alone or a single generic match", () => {
  const {site,rendered,first}=setup();first.html="<p>This article is a useful guide to writing blog content with a checklist. Every reader gets a next step.</p>";
  expect(analyzeStrategyLinks(site,rendered).suggestions).toEqual([]);
});
it("foreign-origin lookalikes do not count as incoming internal links", () => {
  const {site,rendered,first}=setup();first.html='<p>A publishing checklist has useful evidence. <a href="https://foreign.test/blog/checklist/">Reference</a></p>';
  const result=analyzeStrategyLinks(site,rendered);expect(result.coverage[1]?.incoming).toBe(0);expect(result.suggestions).toHaveLength(1);
});
it("ignores comments and non-rendered blocks for link counts and quoted suggestions", () => {
  const {site,rendered,first}=setup(); const visible=first.html;
  for (const wrap of [(value:string)=>`<!-- ${value} -->`, ...["script","style","template","noscript"].map(tag=>(value:string)=>`<${tag}>${value}</${tag}>`)]) {
    first.html = visible + wrap('<a href="/blog/checklist/">publishing checklist</a>');
    const report = analyzeStrategyLinks(site,rendered); expect(report.coverage[1]?.incoming).toBe(0); expect(report.suggestions).toHaveLength(1);
    first.html = wrap(visible); expect(analyzeStrategyLinks(site,rendered).suggestions).toEqual([]);
  }
});
it("counts unquoted hrefs but does not treat data-href as a link", () => {
  const {site,rendered,first}=setup();
  first.html = '<p>A <a data-href="/blog/checklist/">publishing checklist</a> helps editors verify sources before sharing.</p>';
  expect(analyzeStrategyLinks(site,rendered).coverage[1]?.incoming).toBe(0);
  first.html = first.html.replace('data-href="/blog/checklist/"','href=/blog/checklist/');
  expect(analyzeStrategyLinks(site,rendered).coverage[1]?.incoming).toBe(1);
});
