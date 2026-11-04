// AI citation checks: ask answer engines the publication's target questions and record
// whether they cite the blog, the wider site, or someone else. Runs are saved so the next
// run can report what was gained and lost. Answers vary by run, account and location, so
// a check is a sample, not a ranking.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { askEngine, type EngineAnswer, type EngineName, type EngineOptions } from "./answer-engines.js";
import { postUrl } from "./pagebits.js";
import type { Site } from "./site.js";
import { readStrategy } from "./strategy.js";
import { stateDir } from "./state.js";

export interface CitationQuery { query: string; post: string; expected: string }

export interface CitationCheck {
  query: string;
  post: string;
  engine: EngineName;
  model: string;
  ok: boolean;
  error: string;
  blogCited: string[];
  siteCited: string[];
  expectedCited: boolean | null;
  mentioned: boolean;
  firstOursRank: number | null;
  citedDomains: string[];
  consultedOurs: boolean;
  costUsd: number | null;
  ms: number;
  excerpt: string;
}

export interface CitationRun {
  version: 1;
  ranAt: string;
  origin: string;
  basePath: string;
  engines: { engine: EngineName; model: string }[];
  checks: CitationCheck[];
}

export const CITATION_LIMITATIONS = [
  "Each check is one sampled answer from a provider API. Consumer apps can answer differently by account, location, model and time; repeat runs before drawing conclusions.",
  "API search tools approximate, but are not identical to, ChatGPT, Perplexity and Google AI Overviews as people see them.",
  "A citation is not a click. Google's own AI Overviews and AI Mode impressions come from Search Console's Generative AI report (blogdawg ai-performance).",
];

const TRACKING = /^(utm_[a-z]+|srsltid|gclid|fbclid|ref|ref_src)$/i;

export function normalizeUrl(input: string): string | null {
  let url: URL;
  try { url = new URL(input); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "/";
  return `https://${host}${path}${url.search}`;
}

export function domainOf(url: string): string {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; }
}

export function loadQueries(site: Site, options: { file?: string; fromPosts?: boolean; limit: number }): CitationQuery[] {
  const bySlug = new Map(site.posts.map(post => [post.slug, post]));
  const expected = (slug: string) => { const post = bySlug.get(slug); return post ? normalizeUrl(postUrl(site.config, post)) ?? "" : ""; };
  let queries: CitationQuery[] = [];
  if (options.file) {
    const text = readFileSync(options.file, "utf8");
    queries = text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith("#")).map(line => {
      const [query, post = ""] = line.split("\t").map(part => part.trim());
      return { query: query!, post, expected: post ? expected(post) : "" };
    });
  } else if (options.fromPosts) {
    queries = site.posts.filter(post => !post.draft && !post.noindex).map(post => ({ query: post.title, post: post.slug, expected: expected(post.slug) }));
  } else if (existsSync(join(site.root, "strategy.json"))) {
    queries = readStrategy(site.root, site).topics.filter(topic => topic.query).map(topic => ({ query: topic.query, post: topic.post, expected: topic.post ? expected(topic.post) : "" }));
  }
  const seen = new Set<string>();
  return queries.filter(item => { const key = item.query.toLowerCase(); if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, options.limit);
}

function brandNames(site: Site): string[] {
  const names = [site.config.siteName, site.config.publisher?.name ?? "", domainOf(site.config.origin)].map(name => name.trim()).filter(name => name.length >= 3);
  return [...new Set(names.map(name => name.toLowerCase()))];
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function classify(site: Site, item: CitationQuery, answer: EngineAnswer): CitationCheck {
  const host = domainOf(site.config.origin), base = site.config.basePath;
  const cited = answer.cited.map(normalizeUrl).filter((url): url is string => Boolean(url));
  const onSite = (url: string) => domainOf(url) === host;
  const inBlog = (url: string) => { const path = new URL(url).pathname; return onSite(url) && (base === "" || path === base || path.startsWith(`${base}/`)); };
  const firstOurs = cited.findIndex(onSite);
  const mentioned = brandNames(site).some(name => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(name)}($|[^\\p{L}\\p{N}])`, "iu").test(answer.text));
  return {
    query: item.query, post: item.post, engine: answer.engine, model: answer.model, ok: answer.ok, error: answer.error,
    blogCited: cited.filter(inBlog), siteCited: cited.filter(url => onSite(url) && !inBlog(url)),
    expectedCited: item.expected ? cited.includes(item.expected) : null,
    mentioned, firstOursRank: firstOurs === -1 ? null : firstOurs + 1,
    citedDomains: [...new Set(cited.map(domainOf).filter(domain => domain && domain !== host))],
    consultedOurs: answer.consulted.some(url => domainOf(url) === host),
    costUsd: answer.costUsd, ms: answer.ms, excerpt: answer.text.replace(/\s+/g, " ").trim().slice(0, 600),
  };
}

export async function runChecks(site: Site, queries: CitationQuery[], engines: EngineName[], options: EngineOptions & { concurrency?: number } = {}): Promise<CitationRun> {
  const jobs = queries.flatMap(item => engines.map(engine => ({ item, engine })));
  const checks: CitationCheck[] = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const index = next++, job = jobs[index]!;
      checks[index] = classify(site, job.item, await askEngine(job.engine, job.item.query, options));
    }
  };
  await Promise.all(Array.from({ length: Math.min(options.concurrency ?? 4, jobs.length) }, worker));
  const models = new Map(checks.map(check => [check.engine, check.model]));
  return { version: 1, ranAt: new Date().toISOString(), origin: site.config.origin, basePath: site.config.basePath, engines: engines.map(engine => ({ engine, model: models.get(engine) ?? "" })), checks };
}

export function summarize(run: CitationRun) {
  const answered = run.checks.filter(check => check.ok);
  const count = (items: CitationCheck[]) => ({
    checks: items.length,
    blogCited: items.filter(check => check.blogCited.length).length,
    siteCited: items.filter(check => check.blogCited.length || check.siteCited.length).length,
    mentioned: items.filter(check => check.mentioned).length,
    readNotCited: items.filter(check => check.consultedOurs && !check.blogCited.length && !check.siteCited.length).length,
  });
  const byEngine = Object.fromEntries(run.engines.map(({ engine }) => [engine, { ...count(answered.filter(check => check.engine === engine)), errors: run.checks.filter(check => check.engine === engine && !check.ok).length }]));
  const domains = new Map<string, { citations: number; queries: Set<string> }>();
  for (const check of answered) for (const domain of check.citedDomains) {
    const entry = domains.get(domain) ?? { citations: 0, queries: new Set<string>() };
    entry.citations++; entry.queries.add(check.query); domains.set(domain, entry);
  }
  const competitors = [...domains].map(([domain, entry]) => ({ domain, citations: entry.citations, queries: entry.queries.size })).sort((a, b) => b.citations - a.citations || a.domain.localeCompare(b.domain)).slice(0, 15);
  const opportunities = answered.filter(check => !check.blogCited.length && !check.siteCited.length && check.citedDomains.length).map(check => ({ query: check.query, engine: check.engine, citedInstead: check.citedDomains.slice(0, 5) }));
  const costs = run.checks.map(check => check.costUsd).filter((cost): cost is number => cost !== null);
  return {
    ...count(answered), errors: run.checks.length - answered.length, byEngine, competitors, opportunities,
    reportedCostUsd: costs.length ? Math.round(costs.reduce((a, b) => a + b, 0) * 10000) / 10000 : null,
  };
}

export function historyDir(root: string): string {
  return join(stateDir(root), "results");
}

export function previousRun(root: string): { file: string; run: CitationRun } | null {
  const dir = historyDir(root);
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter(name => /^citations-.+\.json$/.test(name)).sort();
  const latest = files.at(-1);
  if (!latest) return null;
  try { return { file: join(dir, latest), run: JSON.parse(readFileSync(join(dir, latest), "utf8")) as CitationRun }; } catch { return null; }
}

export function compareRuns(current: CitationRun, previous: CitationRun) {
  const key = (check: CitationCheck) => `${check.engine}\u0000${check.query.toLowerCase()}`;
  const before = new Map(previous.checks.filter(check => check.ok).map(check => [key(check), check.blogCited.length + check.siteCited.length > 0]));
  const gained: { query: string; engine: EngineName }[] = [], lost: { query: string; engine: EngineName }[] = [];
  for (const check of current.checks.filter(item => item.ok)) {
    const was = before.get(key(check));
    if (was === undefined) continue;
    const now = check.blogCited.length + check.siteCited.length > 0;
    if (now && !was) gained.push({ query: check.query, engine: check.engine });
    if (!now && was) lost.push({ query: check.query, engine: check.engine });
  }
  return { previousRanAt: previous.ranAt, gained, lost };
}

export function saveRun(root: string, run: CitationRun): string {
  const dir = historyDir(root);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `citations-${run.ranAt.replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, `${JSON.stringify(run, null, 2)}\n`);
  return file;
}
