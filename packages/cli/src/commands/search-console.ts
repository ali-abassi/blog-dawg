// `blogdawg search-console pull`: fetch the blog's Search Console data for two equal windows
// and run the same review `strategy performance` runs on exported CSVs.
import { join } from "node:path";
import { loadConfig } from "../core/config.js";
import { accessToken, chooseProperty, credentialsFile, inspectUrl, listSitemaps, queryRows, readCredentials, siteTotals, submitSitemap, toCsv, windows, writeCsv } from "../core/search-console.js";
import { loadSite } from "../core/site.js";
import { postUrl } from "../core/pagebits.js";
import { analyzeSearchPerformance, type SearchType } from "../core/search-performance.js";
import { searchPerformanceLines } from "../core/search-performance-display.js";
import { commandFlags } from "./io.js";
import { envelope, flag, hasFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";
import { stateDir } from "../core/state.js";

async function connect(flags: Flags, root: string, write = false) {
  const config = loadConfig(root);
  const credentials = readCredentials(credentialsFile(flag(flags, "credentials") || undefined), flag(flags, "quota-project") || process.env.GOOGLE_CLOUD_QUOTA_PROJECT || undefined);
  const token = await accessToken(credentials, write);
  const property = await chooseProperty(token, credentials, config, flag(flags, "site") || undefined);
  return { config, credentials, token, property };
}

// Google's index status for the blog home and the newest posts (or --url).
async function inspect(root: string, flags: Flags, json: boolean): Promise<Envelope> {
  const { config, credentials, token, property } = await connect(flags, root), out = envelope("search-console");
  const site = loadSite(root);
  const newest = site.posts.filter(post => !post.draft && !post.noindex).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5).map(post => postUrl(config, post));
  const urls = flag(flags, "url") ? [flag(flags, "url")] : [`${config.origin}${config.basePath}${config.trailingSlash ? "/" : ""}`, ...newest];
  const results = [];
  for (const url of urls) results.push(await inspectUrl(token, credentials, property, url));
  const unknown = results.filter(item => /unknown to Google/i.test(item.coverage)).length;
  out.data = { property, inspected: results, unknownToGoogle: unknown };
  say(json, `Google's index status (${property}):`);
  for (const item of results) say(json, `  ${item.coverage || item.verdict || "unknown"}  ${item.url}${item.lastCrawl ? `  (crawled ${item.lastCrawl.slice(0, 10)})` : ""}${item.googleCanonical && item.googleCanonical !== item.url ? `  Google prefers ${item.googleCanonical}` : ""}`);
  if (unknown) {
    const hint = `${unknown} of ${results.length} URLs are unknown to Google. Submit the sitemap (blogdawg search-console sitemaps --submit) and link the blog from pages Google already indexes, such as the home page.`;
    out.warnings.push(hint); say(json, hint);
  }
  return out;
}

async function sitemaps(root: string, flags: Flags, json: boolean): Promise<Envelope> {
  const submit = hasFlag(flags, "submit");
  const { config, credentials, token, property } = await connect(flags, root, submit), out = envelope("search-console");
  const sitemap = `${config.origin}${config.basePath}/sitemap.xml`;
  if (submit) { await submitSitemap(token, credentials, property, sitemap); say(json, `Submitted ${sitemap} to ${property}.`); }
  const listed = await listSitemaps(token, credentials, property);
  const blog = listed.find(item => item.path === sitemap) ?? null;
  out.data = { property, sitemap, submitted: submit, blogSitemap: blog, sitemaps: listed };
  say(json, listed.length ? `Sitemaps in ${property}:` : `No sitemaps have been submitted to ${property}.`);
  for (const item of listed) say(json, `  ${item.path}  submitted ${item.lastSubmitted?.slice(0, 10) ?? "-"}  read ${item.lastDownloaded?.slice(0, 10) ?? "not yet"}${item.errors ? `  errors ${item.errors}` : ""}${item.isPending ? "  (pending)" : ""}`);
  if (!blog) { const hint = `The blog sitemap ${sitemap} is not submitted. Run blogdawg search-console sitemaps --submit.`; out.warnings.push(hint); say(json, hint); }
  return out;
}

export async function runSearchConsole(positional: string[], flags: Flags, json: boolean): Promise<Envelope> {
  commandFlags(flags, "search-console", ["site", "days", "end", "type", "credentials", "out-dir", "quota-project", "url"], ["submit"]);
  const action = positional[0];
  if (positional.length > 1 || !["pull", "inspect", "sitemaps"].includes(action ?? "")) throw new UsageError("Use search-console pull|inspect|sitemaps --root <blog> [--site sc-domain:example.com] [--credentials key.json] [--quota-project id]. pull: --days 28 --end YYYY-MM-DD --type web. inspect: --url <one URL>. sitemaps: --submit.");
  const root = resolveRoot(flags);
  if (action === "inspect") return inspect(root, flags, json);
  if (action === "sitemaps") return sitemaps(root, flags, json);
  const config = loadConfig(root);
  const days = Number(flag(flags, "days", "28"));
  if (!Number.isInteger(days) || days < 1 || days > 240) throw new UsageError("--days is a whole number from 1 to 240.");
  const type = flag(flags, "type", "web");
  if (!["web", "image", "video", "news", "discover"].includes(type)) throw new UsageError("--type is web, image, video, news or discover.");
  const range = windows(flag(flags, "end") || undefined, days);
  const { credentials, token, property } = await connect(flags, root);
  const dir = flag(flags, "out-dir") || join(stateDir(root), "results", "search-console", `${range.current.start}_${range.current.end}`);
  const out = envelope("search-console"), files: Record<string, string> = {}, counts: Record<string, number> = {};
  const dimensionSets = type === "discover" ? { pages: ["page"] } : { pages: ["page"], queries: ["query", "page"] };
  for (const [period, window] of Object.entries(range)) {
    for (const [name, dimensions] of Object.entries(dimensionSets)) {
      const { rows, truncated } = await queryRows(token, credentials, property, config, window, dimensions, type);
      const csv = toCsv(rows, dimensions);
      files[`${period}-${name}`] = writeCsv(dir, `${period}-${name}.csv`, csv.text);
      counts[`${period}-${name}`] = csv.written;
      if (truncated || csv.written < rows.length) out.warnings.push(`${period} ${name}: kept the ${csv.written} rows with the most impressions of ${rows.length}${truncated ? "+" : ""}.`);
    }
  }
  const site = await siteTotals(token, credentials, property, range.current, type);
  const hasCurrent = counts["current-pages"]! > 0, hasPrevious = counts["previous-pages"]! > 0;
  const windowArgs = { origin: config.origin, basePath: config.basePath, currentStart: range.current.start, currentEnd: range.current.end, searchType: type as SearchType };
  const analysis = !hasCurrent ? null : analyzeSearchPerformance({
    ...windowArgs, file: files["current-pages"]!,
    ...(hasPrevious ? { previousFile: files["previous-pages"]!, previousStart: range.previous.start, previousEnd: range.previous.end, previousSearchType: type as SearchType } : {}),
  });
  const queries = files["current-queries"] && counts["current-queries"]! > 0 ? analyzeSearchPerformance({ ...windowArgs, file: files["current-queries"] }) : null;
  out.data = { property, windows: range, type, files, rows: counts, site, pages: analysis, queries };
  writeCsv(dir, "pull.json", `${JSON.stringify({ version: 1, pulledAt: new Date().toISOString(), property, windows: range, type, site, rows: analysis?.rows ?? [], recommendations: analysis?.recommendations ?? [], queryRecommendations: queries?.recommendations ?? [] }, null, 2)}\n`);
  if (analysis) out.warnings.push(...analysis.warnings);
  say(json, `Search Console ${property}, ${range.current.start}..${range.current.end}: the whole site had ${site.impressions} impressions and ${site.clicks} clicks; ${counts["current-pages"]} blog pages had impressions.`);
  if (!hasCurrent) {
    const message = `No blog page had a Google impression in ${range.current.start}..${range.current.end}. Check that the pages are indexable and in Google's index: blogdawg seo inspect --root ${root} --url ${config.origin}${config.basePath}/, then Search Console's URL Inspection for one article.`;
    out.warnings.push(message);
    say(json, message);
  } else {
    if (!hasPrevious) say(json, `No blog impressions in the previous window (${range.previous.start}..${range.previous.end}), so there is nothing to compare yet.`);
    for (const line of searchPerformanceLines(analysis!)) say(json, line);
  }
  say(json, `CSVs: ${dir}`);
  return out;
}
