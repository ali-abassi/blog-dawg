import { expect, it } from "vitest";
import { buildSitemaps } from "../src/core/emit.js";
import { loadSite } from "../src/core/site.js";

it("indexes every sitemap shard and keeps each file inside its URL budget", () => {
  const site = loadSite(new URL("./fixtures/site", import.meta.url).pathname);
  const sample = site.rows[0]!;
  site.posts = []; site.hubs = []; site.authors = []; site.pages = []; site.families = [];
  site.rows = Array.from({ length: 45001 }, (_, index) => ({ ...sample, slug: `entry-${index}`, path: `resources/entry-${index}`, draft: false, noindex: false }));
  const pages = new Map(site.rows.map(row => [`/blog/${row.path}/`, ""]));
  const rendered = { pages, kept: site, omitted: [], report: { errors: [], warnings: [] }, known: new Set<string>(), skip: new Set<string>() };
  const maps = buildSitemaps(site, rendered);
  expect(maps.index).toContain("https://blog.example/blog/sitemap-rows-2.xml".replace("https://blog.example", site.config.origin));
  expect(maps.files["sitemap-rows.xml"]!.match(/<url>/g)).toHaveLength(45000);
  expect(maps.files["sitemap-rows-2.xml"]!.match(/<url>/g)).toHaveLength(1);
  expect(maps.files["sitemap-rows-2.xml"]).toContain("resources/entry-45000/");
});
