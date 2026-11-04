import { loadSite } from "../core/site.js";
import { renderAll } from "../core/build.js";
import { buildSitemaps, extraPaths } from "../core/emit.js";
import { inspectSeo, sitemapLocations, type InspectPage } from "../core/seo-inspect.js";
import { seoElements, seoHtml } from "../core/seo-html.js";
import { commandFlags } from "./io.js";
import { envelope, flag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

export async function runSeo(positional: string[], flags: Flags, json: boolean): Promise<Envelope> {
  commandFlags(flags, "seo inspect", ["url", "limit", "timeout"]);
  if (positional.length !== 1 || positional[0] !== "inspect") throw new UsageError("Use seo inspect [--url <origin>] [--limit 8] [--timeout 8000]; run blogdawg help seo.");
  const limit = Number(flag(flags, "limit", "8")), timeout = Number(flag(flags, "timeout", "8000"));
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new UsageError("--limit must be an integer from 1 to 20.");
  if (!Number.isInteger(timeout) || timeout < 100 || timeout > 30000) throw new UsageError("--timeout must be an integer from 100 to 30000 milliseconds.");
  const site = loadSite(resolveRoot(flags)), rendered = renderAll(site, extraPaths(site));
  if (rendered.report.errors.length) throw new UsageError("Resolve local publishing errors with blogdawg check before inspecting delivery.");
  const sitemapUrls = new Set(Object.values(buildSitemaps(rendered.kept, rendered).files).flatMap(xml => sitemapLocations(xml).locations));
  const pages: InspectPage[] = [...rendered.pages].map(([path, html]) => {
    const tree = seoHtml(html), head = seoElements(tree).find(node => node.tag === "head"), nodes = head ? seoElements(head) : [];
    const canonical = nodes.find(node => node.tag === "link" && node.attributes.get("rel") === "canonical")?.attributes.get("href") ?? null;
    const index = !nodes.some(node => node.tag === "meta" && node.attributes.get("name") === "robots" && /(?:^|[\s,])noindex(?:$|[\s,])/i.test(node.attributes.get("content") ?? ""));
    const sitemap = sitemapUrls.has(new URL(path, site.config.origin).href);
    return { path, canonical, index, sitemap };
  });
  const group = (page: InspectPage): string => !page.index ? "utility" : page.path === `${site.config.basePath}/` ? "home" : /\/collection\//.test(page.path) ? "collection" : /\/category\//.test(page.path) ? "category" : site.posts.some(post => page.path === `${site.config.basePath}/${post.slug}${site.config.trailingSlash ? "/" : ""}`) ? "article" : "other";
  const selected: InspectPage[] = [], groups = new Set<string>();
  for (const page of pages) if (!groups.has(group(page))) { groups.add(group(page)); selected.push(page); }
  for (const page of pages) if (!selected.includes(page)) selected.push(page);
  const result = await inspectSeo({ target: flag(flags, "url", site.config.origin), origin: site.config.origin, basePath: site.config.basePath, pages: selected.slice(0, limit), timeoutMs: timeout });
  const out = envelope("seo inspect"); out.data = result as unknown as Record<string, unknown>;
  out.errors = result.checks.filter(check => check.status === "fail").map(check => ({ code: check.check.toUpperCase().replace(/[^A-Z0-9]+/g, "-"), path: check.path, message: check.message }));
  out.warnings = result.checks.filter(check => check.status === "warning").map(check => `${check.path}: ${check.message}`); out.ok = !out.errors.length;
  say(json, `Blog Dawg · HTTP SEO inspection · ${result.target} (${result.environment})`);
  say(json, `${result.requests} requests · ${out.errors.length} failures · ${out.warnings.length} warnings · ${selected.slice(0, limit).length} sampled pages`);
  for (const check of result.checks) if (check.status !== "pass") say(json, `[${check.status}] ${check.path} · ${check.check}: ${check.message}`);
  say(json, "HTTP delivery is checked. Indexing, rankings, real crawler access and field performance remain unverified.");
  return out;
}
