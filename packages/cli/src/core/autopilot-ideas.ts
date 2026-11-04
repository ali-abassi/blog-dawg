// Topic research for the autopilot. Ideas come only from evidence: the blog's Google queries,
// questions answer engines answered without citing the site, the owner's plan and questions,
// questions real people asked online, and what the site's own data can answer. The decision
// model scores every idea; ideas that are off-audience, already covered, risky or unable to beat
// the existing answers are rejected, so a quiet week writes nothing rather than padding.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AutopilotConfig, SiteProfile } from "./autopilot-config.js";
import { ARTICLE_BLUEPRINTS } from "./blueprints.js";
import { historyDir, previousRun, summarize } from "./citations.js";
import { decide, hasResearch, jsonPrompt, level, webSearch, type Question, type Usage, type Writer } from "./ai-models.js";
import { communityQueriesPrompt, communityQuestionsPrompt, dataIdeasPrompt } from "./autopilot-prompts.js";
import { closestPost } from "./results.js";
import type { Site } from "./site.js";
import { normalizeStrategyQuery, readStrategy } from "./strategy.js";
import { jaccard, slugifyText, tokensOf } from "./util.js";
import { stateDir } from "./state.js";

export type EvidenceKind = "search-console" | "citations" | "strategy" | "questions" | "community" | "data";
export interface IdeaEvidence { kind: EvidenceKind; detail: string; url: string; impressions: number }
export interface IdeaScores { fit: number; value: number; demand: number; covered: number; risky: number; priority: number }
export type IdeaStatus = "queued" | "published" | "drafted" | "rejected" | "failed";
export interface Idea {
  id: string; query: string; evidence: IdeaEvidence[]; dataFiles: string[]; angle: string;
  status: IdeaStatus; reason: string; format: string; intent: string; hub: string;
  scores: IdeaScores | null; post: string; attempts: number; createdAt: string; updatedAt: string;
}
export interface IdeaBook { version: 1; updatedAt: string; ideas: Idea[] }

// Run artifacts (research, drafts, checks) stay local in .blogdawg; the idea book sits beside
// autopilot.json and is committed, so a scheduled run on CI remembers what it wrote or rejected.
export function autopilotDir(root: string): string { return join(stateDir(root), "autopilot"); }
export const IDEAS_FILE = "autopilot-ideas.json";
const bookFile = (root: string) => join(root, IDEAS_FILE);

export function readIdeas(root: string): IdeaBook {
  const file = bookFile(root);
  if (!existsSync(file)) return { version: 1, updatedAt: "", ideas: [] };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as IdeaBook;
    return parsed.version === 1 && Array.isArray(parsed.ideas) ? parsed : { version: 1, updatedAt: "", ideas: [] };
  } catch { return { version: 1, updatedAt: "", ideas: [] }; }
}

export function writeIdeas(root: string, book: IdeaBook): string {
  book.updatedAt = new Date().toISOString();
  writeFileSync(bookFile(root), `${JSON.stringify(book, null, 2)}\n`);
  return bookFile(root);
}

// ---------------------------------------------------------------- gather

interface Candidate { query: string; evidence: IdeaEvidence[]; dataFiles: string[]; angle: string }
const ev = (kind: EvidenceKind, detail: string, url = "", impressions = 0): IdeaEvidence => ({ kind, detail, url, impressions });

function parseCsvLine(line: string): string[] {
  const cells: string[] = []; let cell = "", quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index]!;
    if (quoted) {
      if (char === "\"" && line[index + 1] === "\"") { cell += "\""; index++; }
      else if (char === "\"") quoted = false;
      else cell += char;
    } else if (char === "\"") quoted = true;
    else if (char === ",") { cells.push(cell); cell = ""; }
    else cell += char;
  }
  cells.push(cell);
  return cells;
}

export function searchConsoleQueries(root: string): { query: string; impressions: number; clicks: number; position: number; page: string }[] {
  const dir = join(historyDir(root), "search-console");
  if (!existsSync(dir)) return [];
  const latest = readdirSync(dir).filter(name => existsSync(join(dir, name, "current-queries.csv"))).sort().at(-1);
  if (!latest) return [];
  const lines = readFileSync(join(dir, latest, "current-queries.csv"), "utf8").split(/\r?\n/).filter(Boolean);
  const header = parseCsvLine(lines.shift() ?? "").map(cell => cell.toLowerCase());
  const at = (name: string) => header.indexOf(name);
  const byQuery = new Map<string, { query: string; impressions: number; clicks: number; position: number; page: string }>();
  for (const line of lines) {
    const cells = parseCsvLine(line), query = (cells[at("query")] ?? "").trim();
    if (!query) continue;
    const impressions = Number(cells[at("impressions")] ?? 0) || 0, clicks = Number(cells[at("clicks")] ?? 0) || 0, position = Number(cells[at("position")] ?? 0) || 0;
    const entry = byQuery.get(query) ?? { query, impressions: 0, clicks: 0, position: 0, page: cells[at("page")] ?? "" };
    entry.position = entry.impressions + impressions > 0 ? (entry.position * entry.impressions + position * impressions) / (entry.impressions + impressions) : position;
    entry.impressions += impressions; entry.clicks += clicks;
    byQuery.set(query, entry);
  }
  return [...byQuery.values()].sort((a, b) => b.impressions - a.impressions);
}

function fromSearchConsole(site: Site): Candidate[] {
  return searchConsoleQueries(site.root).filter(row => row.impressions >= 3 && (row.position > 8 || !closestPost(site, row.query))).slice(0, 25).map(row => ({
    query: row.query, dataFiles: [], angle: "",
    evidence: [ev("search-console", `Google showed the blog for "${row.query}" ${row.impressions} times (average position ${row.position.toFixed(1)}, ${row.clicks} clicks) in the last pull.`, row.page, row.impressions)],
  }));
}

function fromCitations(site: Site): Candidate[] {
  const last = previousRun(site.root);
  if (!last) return [];
  const byQuery = new Map<string, Candidate>();
  for (const item of summarize(last.run).opportunities) {
    const entry = byQuery.get(item.query) ?? { query: item.query, evidence: [], dataFiles: [], angle: "" };
    entry.evidence.push(ev("citations", `${item.engine} answered this without citing the site and cited ${item.citedInstead.join(", ")}.`));
    byQuery.set(item.query, entry);
  }
  return [...byQuery.values()];
}

function fromStrategy(site: Site): Candidate[] {
  if (!existsSync(join(site.root, "strategy.json"))) return [];
  try {
    return readStrategy(site.root, site).topics.filter(topic => topic.query && (!topic.post || !site.posts.some(post => post.slug === topic.post))).map(topic => ({
      query: topic.query, dataFiles: [], angle: topic.angle,
      evidence: [ev("strategy", `Planned in strategy.json as ${topic.id}${topic.audience ? ` for ${topic.audience}` : ""}.`), ...topic.evidence.slice(0, 5).map(note => ev("strategy", note))],
    }));
  } catch { return []; }
}

function fromQuestions(site: Site): Candidate[] {
  const file = join(site.root, "questions.txt");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith("#")).map(line => line.split("\t")).filter(([, slug]) => !slug || !site.posts.some(post => post.slug === slug.trim())).map(([question = ""]) => ({
    query: question.trim(), dataFiles: [], angle: "", evidence: [ev("questions", "Listed by the publication as a buyer question in questions.txt.")],
  })).filter(item => item.query);
}

const COMMUNITY_DOMAINS = ["reddit.com", "quora.com", "news.ycombinator.com", "stackexchange.com", "indiehackers.com"];
const squash = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

async function fromCommunity(profile: SiteProfile, autopilot: AutopilotConfig, writer: Writer, usage: Usage): Promise<Candidate[]> {
  if (!hasResearch()) return [];
  const plan = await jsonPrompt(writer, communityQueriesPrompt(profile, autopilot.researchSeeds), usage, "low");
  const queries = (Array.isArray(plan.queries) ? plan.queries : []).filter((item): item is string => typeof item === "string").slice(0, 5);
  const results = (await Promise.all(queries.map(query => webSearch(query, usage, { results: 6, chars: 2500, includeDomains: COMMUNITY_DOMAINS }).catch(() => [])))).flat();
  const unique = [...new Map(results.map(item => [item.url, item])).values()].slice(0, 24);
  if (!unique.length) return [];
  const threads = unique.map((item, index) => `<thread index="${index}" url="${item.url}" title="${item.title.replace(/"/g, "'")}">\n${item.text.slice(0, 1500)}\n</thread>`).join("\n\n");
  const reply = await jsonPrompt(writer, communityQuestionsPrompt(profile, threads), usage, "low", 6000);
  const out: Candidate[] = [];
  for (const item of Array.isArray(reply.questions) ? reply.questions : []) {
    const entry = item as Record<string, unknown>, thread = unique[Number(entry.thread)];
    const question = typeof entry.question === "string" ? entry.question.trim() : "", quote = typeof entry.quote === "string" ? entry.quote.trim() : "";
    if (!thread || !question || quote.length < 12 || !squash(thread.text).includes(squash(quote))) continue;
    out.push({ query: question, dataFiles: [], angle: "", evidence: [ev("community", `Asked on ${new URL(thread.url).hostname.replace(/^www\./, "")}: "${quote.slice(0, 200)}"`, thread.url)] });
  }
  return out;
}

async function fromData(profile: SiteProfile, writer: Writer, usage: Usage): Promise<Candidate[]> {
  if (!profile.datasets.length) return [];
  const data = profile.datasets.map(item => `- ${item.file}: ${item.rows} rows; fields ${item.fields.join(", ")}; sample ${item.sample}`).join("\n");
  const reply = await jsonPrompt(writer, dataIdeasPrompt(profile, data), usage, "high");
  const known = new Set(profile.datasets.map(item => item.file));
  const out: Candidate[] = [];
  for (const item of Array.isArray(reply.ideas) ? reply.ideas : []) {
    const entry = item as Record<string, unknown>;
    const question = typeof entry.question === "string" ? entry.question.trim() : "";
    const files = (Array.isArray(entry.dataFiles) ? entry.dataFiles : []).filter((file): file is string => typeof file === "string" && known.has(file));
    if (!question || !files.length) continue;
    out.push({ query: question, dataFiles: files, angle: typeof entry.angle === "string" ? entry.angle.trim().slice(0, 600) : "", evidence: [ev("data", `Answerable from the publication's own data: ${files.join(", ")}.`)] });
  }
  return out;
}

// ---------------------------------------------------------------- merge + score

const similar = (a: string, b: string) => normalizeStrategyQuery(a) === normalizeStrategyQuery(b) || jaccard(tokensOf(a), tokensOf(b)) >= 0.6;

function mergeCandidates(items: Candidate[]): Candidate[] {
  const out: Candidate[] = [];
  for (const item of items) {
    if (item.query.length < 8 || item.query.length > 300) continue;
    const same = out.find(entry => similar(entry.query, item.query));
    if (!same) { out.push({ ...item, evidence: [...item.evidence], dataFiles: [...item.dataFiles] }); continue; }
    same.evidence.push(...item.evidence);
    same.dataFiles = [...new Set([...same.dataFiles, ...item.dataFiles])];
    if (!same.angle && item.angle) same.angle = item.angle;
  }
  return out;
}

const FORMATS: Record<string, string> = {
  essay: "A direct answer to a why/what question, backed by evidence and a worked example",
  "how-to": "Step-by-step instructions to get a task done",
  comparison: "A comparison of two or more named options",
  alternatives: "Alternatives to a named product or approach",
  examples: "A curated set of real examples with the lesson from each",
  glossary: "A definition of a term or concept",
};

function ideaQuestions(profile: SiteProfile): Record<string, Question> {
  const questions: Record<string, Question> = {
    fit: { type: "score", instructions: "How central is this question to the publication's stated audience and what it offers?", criteria: ["Off-topic for this audience", "Loosely related; the audience would rarely ask it", "Relevant to the audience", "A core question for this audience that leads naturally to what the publication offers"] },
    value: { type: "score", instructions: "Given the evidence and the publication's own data, could it publish an answer clearly more useful than what already exists on the web?", criteria: ["No: it would repeat what is everywhere", "Barely: a tidier summary of common knowledge", "Yes: it can add specific examples, numbers or methods", "Clearly: it can answer with first-party data or first-hand examples nobody else has"] },
    demand: { type: "noul", instructions: "Does the evidence show that real people search for or ask this question (search impressions, a forum thread, an answer engine answering it, or the owner listing it as a buyer question)?" },
    covered: { type: "noul", instructions: "Is this question already answered by one of the publication's existing posts listed in the state?" },
    risky: { type: "noul", instructions: "Would a good answer require medical, legal, tax, investment or safety advice where a mistake could harm the reader?" },
    format: { type: "choice", instructions: "Which article format answers this question best?", criteria: FORMATS },
    intent: { type: "choice", instructions: "What does the person asking want?", criteria: { informational: "To learn or understand something", commercial: "To compare or choose a product or service", transactional: "To buy or sign up now", navigational: "To reach a specific site or page" } },
  };
  if (profile.hubs.length) questions.hub = { type: "choice", instructions: "Which of the publication's topic hubs should this article be filed under?", criteria: { none: "None of the hubs fits", ...Object.fromEntries(profile.hubs.map(hub => [hub.key.replace(/[^a-z0-9]+/gi, "_"), hub.name])) } };
  return questions;
}

export interface ScoreOptions { concurrency?: number }

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; out[index] = await fn(items[index]!); }
  }));
  return out;
}

export async function scoreIdea(profile: SiteProfile, idea: Pick<Idea, "query" | "evidence" | "dataFiles" | "angle">, usage: Usage, writer: Writer) {
  const state = {
    publication: { name: profile.name, about: profile.description, audience: profile.audience, offer: profile.offer, never: profile.avoid },
    question: idea.query, angle: idea.angle, evidence: idea.evidence.map(item => item.detail), ownData: idea.dataFiles,
    datasets: profile.datasets.map(item => `${item.file} (${item.rows} rows: ${item.fields.slice(0, 12).join(", ")})`),
    existingPosts: profile.posts.map(post => post.title),
  };
  const questions = ideaQuestions(profile);
  const { answers } = await decide(state, questions, usage, writer);
  const fit = level(answers.fit), value = level(answers.value), demand = level(answers.demand), covered = level(answers.covered), risky = level(answers.risky);
  const impressions = idea.evidence.reduce((sum, item) => sum + item.impressions, 0);
  const hard = Math.min(1, Math.log10(1 + impressions) / 3 + (idea.evidence.some(item => item.kind === "citations") ? 0.35 : 0) + (idea.evidence.some(item => item.kind === "strategy" || item.kind === "questions") ? 0.3 : 0) + (idea.dataFiles.length ? 0.25 : 0));
  const priority = Math.round((0.35 * fit + 0.35 * value + 0.15 * demand + 0.15 * hard - 0.5 * covered) * 1000) / 1000;
  const format = answers.format?.type === "choice" ? answers.format.choice : "essay";
  const intent = answers.intent?.type === "choice" ? answers.intent.choice : "informational";
  const hubLabel = answers.hub?.type === "choice" ? answers.hub.choice : "none";
  const hub = profile.hubs.find(item => item.key.replace(/[^a-z0-9]+/gi, "_") === hubLabel)?.key ?? "";
  const reasons: string[] = [];
  if (fit < 0.45) reasons.push(`off-audience (fit ${fit.toFixed(2)})`);
  if (value < 0.4) reasons.push(`could not beat existing answers (value ${value.toFixed(2)})`);
  if (covered > 0.6) reasons.push(`already covered by an existing post (${covered.toFixed(2)})`);
  if (risky > 0.5) reasons.push(`needs high-stakes advice (${risky.toFixed(2)}); write it by hand if at all`);
  return { scores: { fit, value, demand, covered, risky, priority }, format: Object.hasOwn(ARTICLE_BLUEPRINTS, format) ? format : "essay", intent, hub, reasons };
}

export interface ResearchReport { gathered: Record<EvidenceKind, number>; candidates: number; added: number; merged: number; skipped: number; rejected: number; queued: number; errors: string[] }

export async function researchIdeas(site: Site, profile: SiteProfile, autopilot: AutopilotConfig, writer: Writer, usage: Usage, options: ScoreOptions = {}): Promise<{ book: IdeaBook; report: ResearchReport }> {
  const errors: string[] = [];
  const safe = async (label: string, run: () => Promise<Candidate[]>) => { try { return await run(); } catch (error) { errors.push(`${label}: ${error instanceof Error ? error.message : String(error)}`); return []; } };
  const groups: Record<EvidenceKind, Candidate[]> = {
    "search-console": fromSearchConsole(site), citations: fromCitations(site), strategy: fromStrategy(site), questions: fromQuestions(site),
    community: await safe("community questions", () => fromCommunity(profile, autopilot, writer, usage)),
    data: await safe("data ideas", () => fromData(profile, writer, usage)),
  };
  const candidates = mergeCandidates(Object.values(groups).flat());
  const book = readIdeas(site.root), now = new Date().toISOString();
  const fresh: Idea[] = []; let merged = 0, skipped = 0;
  for (const candidate of candidates) {
    const existing = book.ideas.find(idea => similar(idea.query, candidate.query));
    if (existing) {
      const known = new Set(existing.evidence.map(item => item.detail));
      const added = candidate.evidence.filter(item => !known.has(item.detail));
      if (added.length && existing.status === "queued") { existing.evidence.push(...added); existing.scores = null; existing.updatedAt = now; merged++; } else skipped++;
      continue;
    }
    const near = closestPost(site, candidate.query);
    const base = slugifyText(candidate.query.toLowerCase()).slice(0, 70).replace(/-+$/, "") || "idea";
    let id = base, n = 2;
    while (book.ideas.some(idea => idea.id === id) || fresh.some(idea => idea.id === id)) id = `${base}-${n++}`;
    fresh.push({ id, query: candidate.query, evidence: candidate.evidence, dataFiles: candidate.dataFiles, angle: candidate.angle, status: near && near.score >= 0.75 ? "rejected" : "queued", reason: near && near.score >= 0.75 ? `already covered by ${near.slug}` : "", format: "essay", intent: "informational", hub: "", scores: null, post: "", attempts: 0, createdAt: now, updatedAt: now });
  }
  book.ideas.push(...fresh);
  const toScore = book.ideas.filter(idea => idea.status === "queued" && !idea.scores);
  await mapLimit(toScore, options.concurrency ?? 4, async idea => {
    try {
      const scored = await scoreIdea(profile, idea, usage, writer);
      idea.scores = scored.scores; idea.format = scored.format; idea.intent = scored.intent; idea.hub = scored.hub; idea.updatedAt = new Date().toISOString();
      if (scored.reasons.length) { idea.status = "rejected"; idea.reason = scored.reasons.join("; "); }
    } catch (error) { errors.push(`score ${idea.id}: ${error instanceof Error ? error.message : String(error)}`); }
  });
  book.ideas.sort((a, b) => (a.status === "queued" ? 0 : 1) - (b.status === "queued" ? 0 : 1) || (b.scores?.priority ?? -1) - (a.scores?.priority ?? -1));
  const gathered = Object.fromEntries(Object.entries(groups).map(([kind, items]) => [kind, items.length])) as Record<EvidenceKind, number>;
  return { book, report: { gathered, candidates: candidates.length, added: fresh.length, merged, skipped, rejected: book.ideas.filter(idea => idea.status === "rejected").length, queued: book.ideas.filter(idea => idea.status === "queued" && idea.scores).length, errors } };
}

export function nextIdeas(book: IdeaBook, count: number): Idea[] {
  return book.ideas.filter(idea => idea.status === "queued" && idea.scores && idea.attempts < 2).sort((a, b) => (b.scores?.priority ?? 0) - (a.scores?.priority ?? 0)).slice(0, count);
}
