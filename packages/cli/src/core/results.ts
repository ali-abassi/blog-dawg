// Join the latest Search Console pull, AI citation run and IndexNow state into one list of
// review actions per published post. Every action names the observation behind it; none is
// applied automatically, and thresholds are stated in the action text.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeUrl, previousRun, historyDir, type CitationRun } from "./citations.js";
import { readState } from "./indexnow.js";
import { postUrl } from "./pagebits.js";
import type { SearchComparedRow, SearchRecommendation } from "./search-performance.js";
import type { Site } from "./site.js";
import { tokensOf } from "./util.js";

interface Pull { pulledAt: string; property: string; windows: { current: { start: string; end: string } }; rows: SearchComparedRow[]; recommendations: SearchRecommendation[]; queryRecommendations: SearchRecommendation[] }

export interface ResultsAction { kind: "write" | "refresh-snippet" | "recover" | "keep-current" | "review-or-noindex" | "submit"; target: string; reason: string; action: string }

export const STALE_DAYS = 90;

function latestPull(root: string): { file: string; pull: Pull } | null {
  const dir = join(historyDir(root), "search-console");
  if (!existsSync(dir)) return null;
  const runs = readdirSync(dir).filter(name => existsSync(join(dir, name, "pull.json"))).sort();
  const latest = runs.at(-1);
  if (!latest) return null;
  try { return { file: join(dir, latest, "pull.json"), pull: JSON.parse(readFileSync(join(dir, latest, "pull.json"), "utf8")) as Pull }; } catch { return null; }
}

const key = (url: string) => normalizeUrl(url) ?? url;

const STOP = new Set("a an and are as at be best by can do does for from how i in is it make my of on or should show that the to what when which who why with you your".split(" "));
const words = (text: string) => new Set(tokensOf(text).map(token => token.length > 3 ? token.replace(/s$/, "") : token).filter(token => token.length >= 2 && !STOP.has(token)));

// The published post that best matches the question. Words are weighted by how rare they are
// across the blog's posts, so a shared "ads" counts for little and a shared "slideshow" for a lot.
export function closestPost(site: Site, query: string): { slug: string; title: string; score: number } | null {
  const posts = site.posts.filter(item => !item.draft && !item.noindex).map(post => ({ post, words: words(`${post.slug.replace(/-/g, " ")} ${post.title}`) }));
  const wanted = [...words(query)];
  if (!posts.length || !wanted.length) return null;
  const weight = (word: string) => Math.log((posts.length + 1) / (posts.filter(item => item.words.has(word)).length + 1)) + 1;
  const total = wanted.reduce((sum, word) => sum + weight(word), 0);
  let best: { slug: string; title: string; score: number } | null = null;
  for (const { post, words: have } of posts) {
    const shared = wanted.filter(word => have.has(word));
    const score = shared.reduce((sum, word) => sum + weight(word), 0) / total;
    if (shared.length >= 2 && score >= 0.4 && (!best || score > best.score)) best = { slug: post.slug, title: post.title, score: Math.round(score * 100) / 100 };
  }
  return best;
}

export function buildResults(site: Site, now = new Date()) {
  const root = site.root, gsc = latestPull(root), citations = previousRun(root), indexnow = readState(root);
  const run: CitationRun | null = citations?.run ?? null;
  const posts = site.posts.filter(post => !post.draft && !post.noindex);
  const metrics = new Map((gsc?.pull.rows ?? []).filter(row => row.page).map(row => [key(row.page!), row]));
  const cited = new Map<string, Set<string>>();
  for (const check of run?.checks ?? []) for (const url of [...check.blogCited, ...check.siteCited]) {
    const set = cited.get(url) ?? new Set<string>(); set.add(check.engine); cited.set(url, set);
  }
  const submitted = new Set(Object.keys(indexnow.submitted).map(key));
  const pages = posts.map(post => {
    const url = postUrl(site.config, post), id = key(url), row = metrics.get(id);
    const age = Math.floor((now.getTime() - Date.parse(`${post.date}T00:00:00Z`)) / 86400000);
    return {
      slug: post.slug, url, published: post.date, ageDays: Number.isFinite(age) ? age : null,
      search: row ? { clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position, previousClicks: row.previous?.clicks ?? null } : null,
      citedBy: [...(cited.get(id) ?? [])].sort(), indexNow: submitted.has(id),
    };
  });
  const actions: ResultsAction[] = [];
  for (const item of (run ? summarizeOpportunities(run) : [])) {
    actions.push({ kind: "write", target: item.query, reason: `${item.engines.join(", ")} answered without citing you and cited ${item.citedInstead.join(", ")}.`, action: actionFor(site, item.query, item.post) });
  }
  for (const rec of gsc?.pull.recommendations ?? []) {
    if (rec.kind === "visibility-review" && rec.page) actions.push({ kind: "refresh-snippet", target: rec.page, reason: rec.reason, action: rec.action });
    if (rec.kind === "click-decline-review" && rec.page) actions.push({ kind: "recover", target: rec.page, reason: rec.reason, action: rec.action });
  }
  for (const page of pages) {
    if (page.citedBy.length) actions.push({ kind: "keep-current", target: page.url, reason: `Cited by ${page.citedBy.join(", ")} in the latest citation run.`, action: "Keep its facts and dates accurate; a stale cited page is the easiest one to lose." });
    if (gsc && !page.search && page.ageDays !== null && page.ageDays >= STALE_DAYS) actions.push({ kind: "review-or-noindex", target: page.url, reason: `Published ${page.ageDays} days ago and had no Google impressions in ${gsc.pull.windows.current.start}..${gsc.pull.windows.current.end}.`, action: `Improve it, merge it into a stronger page, or set noindex. Pages nobody finds after ${STALE_DAYS} days are the thin pages Google's scaled-content policy targets.` });
    if (Object.keys(indexnow.submitted).length && !page.indexNow) actions.push({ kind: "submit", target: page.url, reason: "Not in the last accepted IndexNow submission.", action: "Deploy, then run blogdawg indexnow submit." });
  }
  return {
    sources: { searchConsole: gsc ? { file: gsc.file, pulledAt: gsc.pull.pulledAt, property: gsc.pull.property, window: gsc.pull.windows.current } : null, citations: citations ? { file: citations.file, ranAt: run!.ranAt } : null, indexNowUrls: Object.keys(indexnow.submitted).length },
    pages, actions,
  };
}

function actionFor(site: Site, query: string, post: string): string {
  const strengthen = (slug: string) => `Strengthen ${slug}: answer the question in its opening paragraph, add the evidence the cited sources lack, then re-run citations check.`;
  if (post) return strengthen(post);
  const near = closestPost(site, query);
  if (near) return `Closest post: ${near.slug} ("${near.title}"). If it should answer this, map it (strategy.json topic or a tab + slug in the questions file) and ${strengthen(near.slug).charAt(0).toLowerCase()}${strengthen(near.slug).slice(1)}`;
  return "No post covers this question. Add it to strategy.json and write the page (blogdawg strategy brief).";
}

function summarizeOpportunities(run: CitationRun) {
  const byQuery = new Map<string, { query: string; post: string; engines: string[]; citedInstead: Set<string>; anyOurs: boolean }>();
  for (const check of run.checks.filter(item => item.ok)) {
    const entry = byQuery.get(check.query) ?? { query: check.query, post: check.post, engines: [], citedInstead: new Set<string>(), anyOurs: false };
    if (check.blogCited.length || check.siteCited.length) entry.anyOurs = true;
    else if (check.citedDomains.length) { entry.engines.push(check.engine); for (const domain of check.citedDomains.slice(0, 3)) entry.citedInstead.add(domain); }
    byQuery.set(check.query, entry);
  }
  return [...byQuery.values()].filter(entry => entry.engines.length).map(entry => ({ ...entry, citedInstead: [...entry.citedInstead].slice(0, 4) }));
}
