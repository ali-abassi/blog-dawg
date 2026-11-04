// Research, brief and draft one article. Research follows the STORM pattern: ask the question
// from several reader perspectives, search for each, keep only facts whose verbatim quote is in
// the fetched page, then have the decision model confirm each quote supports its claim. The brief
// names what this page adds that the top pages lack; the draft may use only that evidence.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AutopilotConfig, SiteProfile } from "./autopilot-config.js";
import type { Idea } from "./autopilot-ideas.js";
import { ARTICLE_BLUEPRINTS } from "./blueprints.js";
import { chatPrompt, decide, hasResearch, jsonPrompt, level, webSearch, type Question, type Usage, type Writer } from "./ai-models.js";
import { briefPrompt, draftPrompt, factsPrompt, lineEditPrompt, researchPlanPrompt, revisePrompt, type WriteInput } from "./autopilot-prompts.js";
import { flaggedSentences, styleLint } from "./style-lint.js";
import { slugifyText, tokensOf } from "./util.js";

export interface Source { id: string; url: string; title: string; published: string; host: string; text: string }
export interface Fact { id: string; claim: string; quote: string; source: string; attribution: string; support: number }
export interface OwnData { file: string; text: string; rows: number; truncated: boolean }
export interface Research { searchQueries: string[]; readerQuestions: string[]; sources: Source[]; facts: Fact[]; data: OwnData[]; errors: string[] }
export interface Brief {
  scope: string; analysis: string; answer: string; tableStakes: string[]; angle: string; gaps: string[];
  outline: { heading: string; points: string[]; facts: string[] }[];
  faq: string[]; titles: string[]; title: string; description: string; slug: string;
  internalLinks: { path: string; why: string }[]; imageIdea: string; imageAlt: string; format: string;
}

const squash = (value: string) => value.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, "\"").replace(/[^\p{L}\p{N}%$.']+/gu, " ").replace(/\s+/g, " ").trim();
const strings = (value: unknown, max: number): string[] => (Array.isArray(value) ? value : []).filter((item): item is string => typeof item === "string" && item.trim() !== "").map(item => item.trim()).slice(0, max);
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };

// ---------------------------------------------------------------- research

async function planResearch(profile: SiteProfile, idea: Idea, writer: Writer, usage: Usage): Promise<{ searchQueries: string[]; readerQuestions: string[] }> {
  const reply = await jsonPrompt(writer, researchPlanPrompt(profile, idea.query, idea.angle, idea.evidence.map(item => item.detail)), usage, "low");
  return { searchQueries: strings(reply.searchQueries, 6), readerQuestions: strings(reply.readerQuestions, 8) };
}

async function gatherSources(profile: SiteProfile, autopilot: AutopilotConfig, queries: string[], usage: Usage, errors: string[]): Promise<Source[]> {
  if (!hasResearch()) { errors.push("EXA_API_KEY is not set, so no web sources were gathered."); return []; }
  const exclude = [...new Set([profile.domain, ...autopilot.excludeDomains].filter(Boolean))];
  const batches = await Promise.all(queries.map(query => webSearch(query, usage, { results: 5, chars: 9000, excludeDomains: exclude }).catch(error => { errors.push(`search "${query}": ${error instanceof Error ? error.message : String(error)}`); return []; })));
  const seen = new Set<string>(), perHost = new Map<string, number>(), out: Source[] = [];
  // Round-robin across queries so every perspective is represented; at most two pages per host.
  for (let rank = 0; rank < 5; rank++) for (const batch of batches) {
    const item = batch[rank];
    if (!item || seen.has(item.url) || item.text.length < 400) continue;
    const name = host(item.url);
    if ((perHost.get(name) ?? 0) >= 2) continue;
    seen.add(item.url); perHost.set(name, (perHost.get(name) ?? 0) + 1);
    out.push({ id: `S${out.length + 1}`, url: item.url, title: item.title || name, published: item.published, host: name, text: item.text });
    if (out.length >= 12) return out;
  }
  return out;
}

async function extractFacts(question: string, sources: Source[], writer: Writer, usage: Usage, errors: string[]): Promise<Fact[]> {
  const facts: Fact[] = [];
  for (let start = 0; start < sources.length; start += 4) {
    const batch = sources.slice(start, start + 4);
    try {
      const pages = batch.map(source => `<source id="${source.id}" url="${source.url}"${source.published ? ` published="${source.published}"` : ""} title="${source.title.replace(/"/g, "'")}">\n${source.text}\n</source>`).join("\n\n");
      const reply = await jsonPrompt(writer, factsPrompt(question, pages), usage, "high", 8000);
      for (const raw of Array.isArray(reply.facts) ? reply.facts : []) {
        const item = raw as Record<string, unknown>;
        const source = batch.find(entry => entry.id === item.source), claim = typeof item.claim === "string" ? item.claim.trim() : "", quote = typeof item.quote === "string" ? item.quote.trim() : "";
        if (!source || !claim || quote.length < 20 || !squash(source.text).includes(squash(quote))) continue;
        if (facts.some(fact => squash(fact.quote) === squash(quote))) continue;
        facts.push({ id: `F${facts.length + 1}`, claim: claim.slice(0, 400), quote: quote.slice(0, 600), source: source.id, attribution: typeof item.attribution === "string" ? item.attribution.trim().slice(0, 120) : source.host, support: 0 });
      }
    } catch (error) { errors.push(`facts ${batch.map(item => item.id).join(",")}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  // The decision model confirms each claim says no more than its quote.
  for (let start = 0; start < facts.length; start += 60) {
    const batch = facts.slice(start, start + 60);
    const questions: Record<string, Question> = Object.fromEntries(batch.map(fact => [fact.id, { type: "noul", instructions: `For fact ${fact.id}: does its quote fully support its claim, with no number, scope, certainty or causation in the claim that the quote lacks?` }]));
    try {
      const { answers } = await decide({ facts: batch.map(fact => ({ id: fact.id, claim: fact.claim, quote: fact.quote })) }, questions, usage, writer);
      for (const fact of batch) fact.support = level(answers[fact.id]);
    } catch (error) { errors.push(`fact check: ${error instanceof Error ? error.message : String(error)}`); for (const fact of batch) fact.support = 0.5; }
  }
  return facts.filter(fact => fact.support >= 0.5).map((fact, index) => ({ ...fact, id: `F${index + 1}` })).slice(0, 45);
}

export function readDataset(root: string, file: string, query: string, budget: number): OwnData | null {
  const path = join(root, file);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    const rows = Array.isArray(parsed) ? parsed : Array.isArray((parsed as Record<string, unknown>)?.rows) ? (parsed as { rows: unknown[] }).rows : [parsed];
    const whole = JSON.stringify(rows);
    if (whole.length <= budget) return { file, text: whole, rows: rows.length, truncated: false };
    // Too big for the prompt: keep the rows that mention the question's words first.
    const wanted = new Set(tokensOf(query).filter(token => token.length > 3));
    const ranked = rows.map(row => { const text = JSON.stringify(row); return { text, hits: tokensOf(text).filter(token => wanted.has(token)).length }; }).sort((a, b) => b.hits - a.hits);
    const kept: string[] = []; let size = 2;
    for (const row of ranked) { if (size + row.text.length + 1 > budget) break; kept.push(row.text); size += row.text.length + 1; }
    return { file, text: `[${kept.join(",")}]`, rows: rows.length, truncated: true };
  } catch { return null; }
}

async function chooseData(root: string, profile: SiteProfile, idea: Idea, writer: Writer, usage: Usage): Promise<OwnData[]> {
  let files = idea.dataFiles.filter(file => profile.datasets.some(item => item.file === file));
  if (!files.length && profile.datasets.length) {
    const questions: Record<string, Question> = Object.fromEntries(profile.datasets.map((item, index) => [`d${index}`, { type: "noul", instructions: `Would ${item.file} (${item.rows} rows; fields ${item.fields.slice(0, 15).join(", ")}) give specific numbers or examples that help answer the question?` } as Question]));
    const { answers } = await decide({ question: idea.query, datasets: profile.datasets.map(item => ({ file: item.file, rows: item.rows, fields: item.fields, sample: item.sample })) }, questions, usage, writer);
    files = profile.datasets.filter((_, index) => level(answers[`d${index}`]) >= 0.6).map(item => item.file);
  }
  const budget = Math.floor(70000 / Math.max(1, files.length));
  return files.slice(0, 3).map(file => readDataset(root, file, idea.query, budget)).filter((item): item is OwnData => item !== null);
}

export async function research(root: string, profile: SiteProfile, autopilot: AutopilotConfig, idea: Idea, writer: Writer, usage: Usage): Promise<Research> {
  const errors: string[] = [];
  const plan = await planResearch(profile, idea, writer, usage);
  const queries = [idea.query, ...plan.searchQueries].slice(0, 6);
  const [sources, data] = await Promise.all([gatherSources(profile, autopilot, queries, usage, errors), chooseData(root, profile, idea, writer, usage).catch(error => { errors.push(`data: ${error instanceof Error ? error.message : String(error)}`); return []; })]);
  const facts = sources.length ? await extractFacts(idea.query, sources, writer, usage, errors) : [];
  return { searchQueries: queries, readerQuestions: plan.readerQuestions, sources, facts, data, errors };
}

// ---------------------------------------------------------------- brief

export function evidenceText(facts: Fact[], sources: Source[]): string {
  return facts.map(fact => { const source = sources.find(item => item.id === fact.source); return `${fact.id} | ${fact.attribution || source?.host || fact.source} | ${source?.url ?? ""}\n   claim: ${fact.claim}\n   quote: "${fact.quote}"`; }).join("\n");
}

function dataText(data: OwnData[]): string {
  return data.map(item => `${item.file} (${item.rows} rows${item.truncated ? "; only the most relevant rows are shown" : ""}):\n${item.text}`).join("\n\n");
}

export async function makeBrief(profile: SiteProfile, idea: Idea, found: Research, writer: Writer, usage: Usage): Promise<Brief> {
  const format = Object.hasOwn(ARTICLE_BLUEPRINTS, idea.format) ? idea.format : "essay";
  const competitors = found.sources.slice(0, 6).map(source => `<page id="${source.id}" site="${source.host}" title="${source.title.replace(/"/g, "'")}">\n${source.text.slice(0, 1800)}\n</page>`).join("\n\n");
  const links = profile.links.map(link => `- ${link.path} — ${link.title}`).join("\n");
  const reply = await jsonPrompt(writer, briefPrompt(profile, { question: idea.query, intent: idea.intent, format, sections: ARTICLE_BLUEPRINTS[format]!, angle: idea.angle, readerQuestions: found.readerQuestions, competitors, facts: evidenceText(found.facts, found.sources), data: found.data.length ? dataText(found.data).slice(0, 30000) : "", links }), usage, "high", 10000);
  const outline = (Array.isArray(reply.outline) ? reply.outline : []).map(raw => { const item = raw as Record<string, unknown>; return { heading: typeof item.heading === "string" ? item.heading.trim() : "", points: strings(item.points, 5), facts: strings(item.facts, 12) }; }).filter(item => item.heading).slice(0, 8);
  const known = new Set(profile.links.map(link => link.path));
  const titles = strings(reply.titles, 6).filter(title => title.length <= 70);
  const brief: Brief = {
    scope: typeof reply.scope === "string" ? reply.scope.trim().slice(0, 500) : "", analysis: typeof reply.analysis === "string" ? reply.analysis.trim().slice(0, 4000) : Array.isArray(reply.analysis) ? strings(reply.analysis, 20).join("\n") : "",
    answer: typeof reply.answer === "string" ? reply.answer.trim() : "", tableStakes: strings(reply.tableStakes, 6), angle: typeof reply.angle === "string" ? reply.angle.trim() : "", gaps: strings(reply.gaps, 5),
    outline, faq: strings(reply.faq, 4), titles, title: titles[0] ?? idea.query.slice(0, 60),
    description: typeof reply.description === "string" ? reply.description.trim() : "",
    slug: slugifyText((typeof reply.slug === "string" && reply.slug ? reply.slug : idea.query).toLowerCase()).split("-").slice(0, 8).join("-"),
    internalLinks: (Array.isArray(reply.internalLinks) ? reply.internalLinks : []).map(raw => raw as Record<string, unknown>).filter(item => typeof item.path === "string" && known.has(item.path)).map(item => ({ path: item.path as string, why: typeof item.why === "string" ? item.why : "" })).slice(0, 5),
    imageIdea: typeof reply.imageIdea === "string" ? reply.imageIdea.trim() : "", imageAlt: typeof reply.imageAlt === "string" ? reply.imageAlt.trim().slice(0, 160) : "", format,
  };
  if (!brief.outline.length) throw new Error("The brief has no outline.");
  // The decision model picks the title a searcher is most likely to click that the article delivers.
  if (titles.length > 1) {
    const criteria = Object.fromEntries(titles.map((title, index) => [`t${index}`, title]));
    const { answers } = await decide({ question: idea.query, audience: profile.audience, articleAnswer: brief.answer, angle: brief.angle }, { title: { type: "choice", instructions: `A person searched "${idea.query}". Which title would they most likely click, while promising exactly what this article delivers (no clickbait, no overpromise)?`, criteria } }, usage, writer);
    const pick = answers.title?.type === "choice" ? answers.title.choice : "t0";
    brief.title = criteria[pick] ?? brief.title;
  }
  return brief;
}

// ---------------------------------------------------------------- draft, edit, revise

export { BANNED_PHRASES } from "./autopilot-prompts.js";

// A sample of the publication's own writing shows the voice better than adjectives can. Pick the
// published post with the fewest machine-writing patterns and take its opening sections.
export function voiceSample(posts: { slug: string; source: string; draft: boolean; noindex: boolean; words: number }[], pinned = ""): string {
  // Opt-in: an auto-picked sample from a site whose posts were machine-written teaches the tells.
  if (!pinned || pinned === "none") return "";
  const candidates = posts.filter(post => !post.draft && !post.noindex && post.words >= 500 && post.slug === pinned);
  if (!candidates.length) return "";
  const scored = candidates.slice(0, 30).map(post => {
    const body = post.source.replace(/^:::[\s\S]*?^:::/gm, "").replace(/^\|.*$/gm, "");
    const report = styleLint(body);
    return { body, penalty: report.findings.reduce((sum, finding) => sum + finding.count, 0) / Math.max(1, report.words / 1000) };
  }).sort((a, b) => a.penalty - b.penalty);
  const best = scored[0]!.body.split(/\n\s*\n/).filter(block => !/^\s*(<!--|!\[|\{)/.test(block));
  const out: string[] = []; let words = 0;
  for (const block of best) { out.push(block.trim()); words += block.split(/\s+/).length; if (words >= 420) break; }
  return out.join("\n\n");
}

export function writeInput(profile: SiteProfile, autopilot: AutopilotConfig, idea: Idea, found: Research, brief: Brief, sample: string): WriteInput {
  return {
    question: idea.query, title: brief.title, answer: brief.scope || brief.analysis ? `${brief.answer}\nScope: ${brief.scope}\nAnalysis behind it:\n${brief.analysis}` : brief.answer, angle: brief.angle, gaps: [...brief.tableStakes.map(item => `cover briefly: ${item}`), ...brief.gaps],
    outline: brief.outline.map(section => `## ${section.heading}\n${section.points.map(point => `- ${point}`).join("\n")}${section.facts.length ? `\n  uses: ${section.facts.join(", ")}` : ""}`).join("\n"),
    faq: brief.faq, facts: evidenceText(found.facts, found.sources), data: found.data.length ? dataText(found.data) : "",
    links: [...profile.links.map(link => `${link.path} — ${link.title}`), ...brief.internalLinks.map(link => `suggested: ${link.path} (${link.why})`)].join("\n"),
    voiceSample: sample, minWords: autopilot.minWords, voice: autopilot.voice, offerUrl: profile.offerUrl,
  };
}

function cleanBody(text: string): string {
  let body = text.replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/m, "$1").trim();
  body = body.replace(/^---\n[\s\S]*?\n---\n/, "").replace(/^#\s+.*\n+/, "").trim();
  return `${body}\n`;
}

export async function draftArticle(profile: SiteProfile, input: WriteInput, writer: Writer, usage: Usage): Promise<string> {
  return cleanBody(await chatPrompt(writer, draftPrompt(profile, input), usage, { maxTokens: 16000, effort: "max" }));
}

// The line edit is surgical: style-lint flags exact sentences (and the checks flag sentences
// with unsupported claims or numbers), the editor returns a replacement for each, and code swaps
// them in. A style fix must keep every link, number and quotation; a claim fix may only remove.
export interface SentenceFix { text: string; problems: string[]; removeOnly?: boolean; allowNumbers?: Set<string> }

export function claimSentences(body: string, claims: string[], numbers: string[]): SentenceFix[] {
  const out: SentenceFix[] = [];
  const sentences = body.split("\n").filter(line => line.trim() && !/^\s*(#|\||```|:::)/.test(line)).flatMap(line => line.replace(/^\s*([-*]|\d+[.)])\s+/, "").split(/(?<!\b(?:Dr|Mr|Mrs|Ms|St|vs|Inc|Ltd|Co|No|e\.g|i\.e|etc)\.)(?<=[.!?])\s+(?=[A-Z0-9"“(\[*])/));
  const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}%$.]+/gu, " ").trim();
  for (const claim of claims) {
    const hit = sentences.find(sentence => squash(sentence).includes(squash(claim)));
    if (hit) out.push({ text: hit.trim(), problems: [`unsupported claim: "${claim}"`], removeOnly: true });
  }
  for (const number of numbers) {
    const hit = sentences.find(sentence => sentence.includes(number));
    if (hit && !out.some(item => item.text === hit.trim())) out.push({ text: hit.trim(), problems: [`unsourced number: ${number}`], removeOnly: true });
  }
  return out;
}

// Sentences the editor-in-chief quoted, with its fix as the instruction. New numbers are allowed
// only when they appear in the evidence.
export function editorSentences(body: string, problems: { quote: string; issue: string; fix: string }[], evidenceNumbers: Set<string>): SentenceFix[] {
  const sentences = body.split("\n").filter(line => line.trim() && !/^\s*(```|:::)/.test(line)).flatMap(line => /^\s*(#|\|)/.test(line) ? [line] : line.replace(/^\s*([-*]|\d+[.)])\s+/, "").split(/(?<!\b(?:Dr|Mr|Mrs|Ms|St|vs|Inc|Ltd|Co|No|e\.g|i\.e|etc)\.)(?<=[.!?])\s+(?=[A-Z0-9"“(\[*])/));
  const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}%$.]+/gu, " ").trim();
  const out: SentenceFix[] = [];
  for (const problem of problems) {
    const quote = squash(problem.quote);
    if (quote.length < 8) continue;
    const hit = sentences.find(sentence => squash(sentence).includes(quote)) ?? sentences.find(sentence => quote.includes(squash(sentence)) && squash(sentence).length > 20);
    if (hit) out.push({ text: hit.trim(), problems: [`editor: ${problem.issue} Fix: ${problem.fix}`], allowNumbers: evidenceNumbers });
  }
  return out;
}

export async function fixSentences(profile: SiteProfile, draft: string, items: SentenceFix[], writer: Writer, usage: Usage): Promise<{ body: string; changed: number }> {
  const merged = new Map<string, SentenceFix>();
  for (const item of items) { const known = merged.get(item.text); merged.set(item.text, known ? { ...known, problems: [...known.problems, ...item.problems], removeOnly: Boolean(known.removeOnly || item.removeOnly), ...(known.allowNumbers ?? item.allowNumbers ? { allowNumbers: known.allowNumbers ?? item.allowNumbers! } : {}) } : item); }
  const list = [...merged.values()].slice(0, 40);
  if (!list.length) return { body: draft, changed: 0 };
  let reply: Record<string, unknown>;
  // A failed line edit leaves the draft as it was; the checks and the reviser still run.
  try { reply = await jsonPrompt(writer, lineEditPrompt(profile, list.map((item, index) => ({ id: index + 1, text: item.text, problems: item.problems }))), usage, "low", 8000); } catch { return { body: draft, changed: 0 }; }
  const linksOf = (text: string) => [...text.matchAll(/\]\(([^)]+)\)/g)].map(match => match[1]!);
  const numbersOf = (text: string) => [...text.replace(/\]\([^)]*\)/g, "]").matchAll(/\d[\d,.]*%?/g)].map(match => match[0].replace(/[.,]$/, ""));
  const quotesOf = (text: string) => [...text.matchAll(/\u201c[^\u201d]*\u201d|"[^"]*"/g)].map(match => match[0]);
  const same = (a: string[], b: string[]) => [...a].sort().join("|") === [...b].sort().join("|");
  const subset = (a: string[], b: string[]) => a.every(item => b.includes(item));
  let body = draft, changed = 0;
  for (const raw of Array.isArray(reply.edits) ? reply.edits : []) {
    const edit = raw as Record<string, unknown>, item = list[Number(edit.id) - 1];
    if (!item || typeof edit.text !== "string" || !body.includes(item.text)) continue;
    const text = edit.text.trim();
    if (text === item.text) continue;
    const ok = item.allowNumbers
      ? subset(linksOf(text), linksOf(item.text)) && numbersOf(text).every(number => numbersOf(item.text).includes(number) || item.allowNumbers!.has(number.replace(/[$€£,]/g, "").replace(/%$/, ""))) && subset(quotesOf(text), quotesOf(item.text))
      : item.removeOnly
      ? subset(linksOf(text), linksOf(item.text)) && subset(numbersOf(text), numbersOf(item.text)) && subset(quotesOf(text), quotesOf(item.text))
      : text !== "" && same(linksOf(text), linksOf(item.text)) && same(numbersOf(text), numbersOf(item.text)) && same(quotesOf(text), quotesOf(item.text));
    if (!ok) continue;
    body = body.replace(item.text, text).replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n"); changed++;
  }
  return { body, changed };
}

// Bold is emphasis, not content: keep the first two bold phrases and unwrap the rest, which fixes
// bold overuse and bold-label lists without a model call or a changed word.
export function trimBold(body: string, keep = 2): string {
  let seen = 0;
  return body.split("\n").map(line => /^\s*\|/.test(line) ? line.replace(/\*\*([^*\n]+)\*\*/g, "$1") : line.replace(/\*\*([^*\n]+)\*\*/g, (match, inner: string) => ++seen <= keep ? match : inner)).join("\n");
}

export async function editArticle(profile: SiteProfile, draft: string, writer: Writer, usage: Usage): Promise<{ body: string; changed: number }> {
  const trimmed = trimBold(draft);
  const fixed = await fixSentences(profile, trimmed, flaggedSentences(trimmed), writer, usage);
  return { body: fixed.body, changed: fixed.changed + (trimmed === draft ? 0 : 1) };
}

// Titles and descriptions live in the brief, not the body, so a revision cannot fix their length.
export async function fixMeta(brief: Brief, writer: Writer, usage: Usage): Promise<void> {
  if (brief.title.length > 60) brief.title = brief.titles.find(title => title.length <= 60) ?? brief.title.slice(0, 60).replace(/\s+\S*$/, "");
  for (let attempt = 0; attempt < 2 && (brief.description.length < 110 || brief.description.length > 158); attempt++) {
    try {
      const reply = await jsonPrompt(writer, { system: "You write meta descriptions for search results.", user: `Title: ${brief.title}\nAnswer: ${brief.answer}\nWhat the reader gets: ${brief.angle}\n\nWrite one sentence of 120-150 characters that names the concrete payoff for the reader. No quotes, no clickbait. Answer in json like this example: {"description": "See which 6 ad formats beauty brands kept running past 90 days, with the real ads, run lengths and a test shortlist."}` }, usage, "low", 2000);
      if (typeof reply.description === "string" && reply.description.trim()) brief.description = reply.description.trim();
    } catch { break; }
  }
  if (brief.description.length > 158) brief.description = `${brief.description.slice(0, 155).replace(/\s+\S*$/, "")}.`;
}

export async function reviseArticle(profile: SiteProfile, input: WriteInput, body: string, feedback: string[], writer: Writer, usage: Usage): Promise<string> {
  return cleanBody(await chatPrompt(writer, revisePrompt(profile, input, body, feedback), usage, { maxTokens: 16000, effort: "high" }));
}
