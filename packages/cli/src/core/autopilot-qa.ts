// Quality gates for an autopilot draft. Deterministic checks first (links, numbers, banned
// phrases, structure, Blog Dawg's own content gates), then the decision model grades the draft
// against an anchored editorial rubric. A draft publishes only when both pass.
import { renderAll } from "./build.js";
import { parsePost } from "./content.js";
import { extraPaths } from "./emit.js";
import type { SiteProfile } from "./autopilot-config.js";
import { BANNED_PHRASES, type Brief, type Research } from "./autopilot-write.js";
import { decide, jsonPrompt, level, resolveWriter, type Question, type Usage, type Writer } from "./ai-models.js";
import { claimsPrompt, editorReviewPrompt } from "./autopilot-prompts.js";
import { loadSite } from "./site.js";
import type { GateIssue } from "./types.js";
import { canonicalPath, pagePath } from "./urls.js";

export interface QaIssue { code: string; message: string; fix: string }
export interface QaScores { [name: string]: number }
export interface QaResult { pass: boolean; issues: QaIssue[]; scores: QaScores; failed: string[]; composite: number; words: number; via: string }

const HEDGES = ["may vary", "results may", "not guaranteed", "consult a", "this is not advice", "not financial advice", "not legal advice", "your mileage", "snapshot", "we cannot guarantee", "for informational purposes"];
const strip = (url: string) => url.replace(/#.*$/, "").replace(/\/+$/, "");

export function markdownLinks(body: string): string[] {
  return [...body.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)].map(match => match[1] ?? "");
}

function rawMarkup(body: string): boolean {
  const text = body.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").replace(/`[^`\n]*`/g, "").replace(/<!--[\s\S]*?-->/g, "");
  return /<\/?[a-z][a-z0-9-]*(?=[\s/>])/i.test(text) || /(\]\(|\]:)\s*<?\s*(javascript|data|vbscript):/i.test(text);
}

export function proseText(body: string): string {
  return body.replace(/\]\([^)]*\)/g, "]").replace(/<[^>]+>/g, " ").replace(/https?:\/\/\S+/g, " ");
}

export function wordCount(body: string): number {
  return proseText(body).replace(/[#>*_`|[\]-]/g, " ").split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length;
}

const normalNumber = (value: string) => value.replace(/[$€£,]/g, "").replace(/%$/, "").replace(/\.0+$/, "");

const NUMBER = /(?<![\w.,:])([$€£]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(%?)(?![\w:]|[.,]\d)/g;

export function numbersIn(text: string): Set<string> {
  return new Set([...text.matchAll(NUMBER)].map(match => normalNumber(match[0])));
}

// Numbers a reader could check: percentages, money, decimals and any number above 12 must appear
// in the verified facts, the fetched sources or the publication's data. Small counts and the
// current or publication year are structure, not claims.
// A worked example may be an openly hypothetical illustration: a paragraph that opens with
// "Say" or "Suppose". Its numbers are arithmetic, not claims, so number checks skip it.
export function withoutIllustrations(body: string): string {
  return body.split(/\n\s*\n/).filter(block => !/^\s*(?:[-*]\s+|\d+[.)]\s+)?(?:say|suppose|imagine|picture this|for example, say|for instance, say)\b/i.test(block)).join("\n\n");
}

export function unsourcedNumbers(body: string, evidence: string, year: number): string[] {
  body = withoutIllustrations(body);
  const known = numbersIn(evidence);
  // Clock times (7:40) and list markers are structure, not claims.
  const prose = proseText(body).split("\n").filter(line => !/^\s*#/.test(line)).map(line => line.replace(/^\s*(\d+)[.)]\s/, " ").replace(/\b\d{1,2}:\d{2}\b/g, " ")).join("\n");
  const out = new Set<string>();
  for (const match of prose.matchAll(NUMBER)) {
    const raw = match[0], value = normalNumber(raw), number = Number(value);
    const claimlike = Boolean(match[1]) || Boolean(match[4]) || Boolean(match[3]) || number > 12;
    if (!claimlike || known.has(value)) continue;
    if (!match[1] && !match[3] && (number === year || number === year - 1)) continue;
    out.add(raw);
  }
  return [...out].slice(0, 20);
}

export function evidenceOf(found: Research): string {
  return [found.facts.map(fact => `${fact.claim} ${fact.quote}`).join("\n"), found.sources.map(source => source.text).join("\n"), found.data.map(item => item.text).join("\n")].join("\n");
}

export function deterministicIssues(body: string, brief: Brief, found: Research, profile: SiteProfile, minWords: number, now = new Date()): QaIssue[] {
  const issues: QaIssue[] = [];
  const add = (code: string, message: string, fix: string) => issues.push({ code, message, fix });
  const words = wordCount(body);
  if (words < minWords) add("SHORT", `${words} words; the minimum is ${minWords}.`, `Expand with substance from the evidence (a worked example, the data, the gaps) to at least ${minWords} words. Do not pad.`);
  if (words > 4500) add("LONG", `${words} words.`, "Cut repetition and tangents; keep it under 4000 words.");
  const blocks = body.trim().split(/\n\s*\n/);
  const opener = blocks[0] ?? "";
  if (/^\s*(#|[-*] |\d+\. |\||:::)/.test(opener)) add("NO-OPENING-ANSWER", "The article does not open with a paragraph.", "Start with a 2-3 sentence paragraph that answers the question directly.");
  else if (wordCount(opener) > 90) add("LONG-OPENING", `The opening paragraph has ${wordCount(opener)} words; the limit is 90.`, `Cut the first paragraph from ${wordCount(opener)} to at most 60 words: 2-3 short sentences that answer the question and say who it helps. Move any extra detail into the first section.`);
  if (/^#\s/m.test(body)) add("H1-IN-BODY", "The body contains a # heading.", "Remove the # heading; the title is set separately. Use ## for sections.");
  const h2 = (body.match(/^##\s+/gm) ?? []).length;
  if (h2 < 3) add("FEW-SECTIONS", `${h2} sections.`, "Organise the article into at least 3 ## sections following the outline.");
  if (/^##\s+(introduction|conclusion|summary|final thoughts)\b/im.test(body)) add("GENERIC-HEADING", "A section is called Introduction, Conclusion, Summary or Final thoughts.", "Rename every heading to the reader's question or the specific answer.");
  const faq = /^##\s+frequently asked questions\s*$/im.exec(body);
  if (!faq || (body.slice(faq.index).match(/^###\s+/gm) ?? []).length < 2) add("NO-FAQ", "There is no FAQ section with at least 2 questions.", "End with ## Frequently asked questions and 2-4 ### questions, each answered in one paragraph.");
  const lower = proseText(body).toLowerCase();
  const banned = BANNED_PHRASES.filter(phrase => lower.includes(phrase));
  if (banned.length) add("AI-PHRASES", `Uses: ${banned.join(", ")}.`, `Rewrite these phrases in plain, specific words: ${banned.join(", ")}.`);
  const hedges = HEDGES.filter(phrase => lower.includes(phrase));
  if (hedges.length > 1) add("HEDGING", `Stacks caveats: ${hedges.join(", ")}.`, "Keep at most one caveat, where it matters most; state everything else plainly.");
  // Quoted ad copy, headlines and reader comments keep their own punctuation and emoji.
  const ownWords = proseText(body).replace(/!\[[^\]]*\]/g, "").replace(/\u201c[^\u201d]*\u201d|"[^"\n]*"/g, " ");
  if (/!/.test(ownWords)) add("EXCLAMATION", "Uses exclamation marks outside quotations.", "Remove every exclamation mark from your own sentences; quoted copy may keep its punctuation.");
  if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(ownWords)) add("EMOJI", "Uses emoji outside quotations.", "Remove every emoji from your own sentences; quoted copy may keep its emoji.");
  // The writer reads fetched web pages, so any markup it emits could have been planted there.
  if (rawMarkup(body)) add("RAW-HTML", "Uses raw HTML or a script link.", "Remove every HTML tag and every javascript: or data: link; write plain Markdown.");
  const sources = new Set(found.sources.map(source => strip(source.url)));
  const internal = new Set(profile.links.map(link => strip(link.path)));
  const badExternal: string[] = [], badInternal: string[] = [];
  for (const link of markdownLinks(body)) {
    if (/^https?:\/\//i.test(link)) {
      let sameSite = false;
      try { sameSite = new URL(link).hostname.replace(/^www\./, "") === profile.domain; } catch { /* malformed */ }
      if (sameSite) { const path = strip(new URL(link).pathname); if (!internal.has(path)) badInternal.push(link); }
      else if (!sources.has(strip(link))) badExternal.push(link);
    } else if (link.startsWith("/")) { if (!internal.has(strip(link))) badInternal.push(link); }
    else if (!link.startsWith("#") && !link.startsWith("mailto:")) badInternal.push(link);
  }
  if (badExternal.length) add("UNKNOWN-SOURCE", `Links to pages outside the research: ${[...new Set(badExternal)].slice(0, 6).join(", ")}.`, `Remove these links or replace them with one of the listed source URLs: ${[...new Set(badExternal)].slice(0, 6).join(", ")}.`);
  if (badInternal.length) add("UNKNOWN-PAGE", `Links to pages that are not on the list: ${[...new Set(badInternal)].slice(0, 6).join(", ")}.`, `Use only the listed internal paths; remove ${[...new Set(badInternal)].slice(0, 6).join(", ")}.`);
  const linked = markdownLinks(body).filter(link => /^https?:\/\//i.test(link) && sources.has(strip(link)));
  if (found.sources.length >= 3 && new Set(linked).size < 2) add("FEW-SOURCES", `Cites ${new Set(linked).size} web sources.`, "Cite at least 2 of the listed sources inline where their facts are used.");
  const numbers = unsourcedNumbers(body, evidenceOf(found), now.getUTCFullYear());
  if (numbers.length) add("UNSOURCED-NUMBER", `Numbers not found in the evidence: ${numbers.join(", ")}.`, `Remove or correct these numbers; use only numbers that appear in the verified facts or the data: ${numbers.join(", ")}.`);
  if (brief.title.length > 60) add("LONG-TITLE", `The title has ${brief.title.length} characters.`, "Shorten the title to 60 characters or fewer.");
  if (brief.description.length < 100 || brief.description.length > 160) add("DESCRIPTION-LENGTH", `The description has ${brief.description.length} characters.`, "Write a 120-155 character description.");
  return issues;
}

// ---------------------------------------------------------------- site gates

export function postSource(front: Record<string, string>, body: string): string {
  const lines = ["---", ...Object.entries(front).filter(([, value]) => value !== "").map(([key, value]) => `${key}: ${value.replace(/[\r\n]+/g, " ")}`), "---", "", body.trimEnd(), ""];
  return lines.join("\n");
}

// Render the whole site with the draft published, in memory, and return only the gate errors
// the draft adds (pre-existing errors elsewhere are not the draft's to fix).
export function siteGateIssues(root: string, slug: string, source: string, baseline?: Set<string>): GateIssue[] {
  const site = loadSite(root);
  const key = (issue: GateIssue) => `${issue.code}|${issue.path}|${issue.message}`;
  const before = baseline ?? new Set(renderAll(site, extraPaths(site)).report.errors.map(key));
  site.posts = site.posts.filter(post => post.slug !== slug);
  site.posts.push(parsePost(slug, source, `content/posts/${slug}.md`, new Date().toISOString().slice(0, 10), site.ctaHtml));
  const rendered = renderAll(site, extraPaths(site));
  return rendered.report.errors.filter(issue => !before.has(key(issue)));
}

export function baselineErrors(root: string): Set<string> {
  const site = loadSite(root);
  return new Set(renderAll(site, extraPaths(site)).report.errors.map(issue => `${issue.code}|${issue.path}|${issue.message}`));
}

export function postPath(root: string, slug: string): string {
  const site = loadSite(root);
  return canonicalPath(site.config, pagePath(site.config, slug));
}

// ---------------------------------------------------------------- editorial rubric

export const RUBRIC: Record<string, Question> = {
  answer_first: { type: "score", instructions: "Does the opening paragraph directly answer the question in the state?", criteria: ["No answer in the opening", "The answer is vague or buried", "A clear answer within the first paragraph", "A direct, specific answer in the first two sentences that says who it helps"] },
  information_gain: { type: "score", instructions: "Compared with the competitor excerpts in the state, does the draft give the reader information they do not?", criteria: ["Repeats what the competitors say", "Mostly the same, slightly better organised", "Adds specific examples, numbers or methods the competitors lack", "Clearly more useful: first-party data, worked examples or analysis no competitor has"] },
  specificity: { type: "score", instructions: "How specific and evidence-dense is the draft?", criteria: ["Vague generalities", "Some specifics among generic advice", "Mostly concrete: named examples, numbers, clear steps", "Concrete throughout, every point backed by a named example, number or source"] },
  voice: { type: "score", instructions: "How does the writing read? Machine-written prose shows contrast formulas (\"not X but Y\", \"X, not Y\"), significance padding (\"serves as\", \"plays a crucial role\", \"underscores\"), trailing \"-ing\" commentary clauses, stock transitions, uniform sentence rhythm and many em dashes.", criteria: ["Generic machine prose: filler, hype, hedging and the patterns above throughout", "Competent but bland; several of the patterns above", "Clear, natural and confident; the patterns above are rare", "Expert, plain and precise, with varied rhythm; reads like a respected practitioner and shows none of the patterns"] },
  structure: { type: "score", instructions: "How well is it organised for a reader who scans and for a search engine quoting one section?", criteria: ["Hard to follow", "Organised but with vague headings or long blocks", "Clear descriptive headings, short paragraphs, sections that stand alone", "Excellent: every section answers one question and stands alone; tables or steps where they help"] },
  audience_fit: { type: "score", instructions: "How well does it serve the stated audience's real task?", criteria: ["Wrong audience or task", "Partly relevant", "Serves the audience's task", "Exactly what this audience needs, with a clear next step"] },
  unsupported: { type: "noul", instructions: "Does the draft state any specific fact (number, date, name, study, quote, customer story or personal experience) that the evidence facts and data in the state do not support?" },
  ai_speak: { type: "noul", instructions: "Does the draft read like generic machine-written content: filler phrases, empty transitions, hype, hedging, or repetitive listicle padding?" },
  helpful: { type: "noul", instructions: "Would a reader from the stated audience finish this article with their question fully answered and a clear next step?" },
  publish_ready: { type: "noul", instructions: "Would a demanding editor at a respected publication publish this draft as-is, without edits?" },
  title_match: { type: "noul", instructions: "Does the title promise exactly what the article delivers, without clickbait or overpromising?" },
  consistent: { type: "noul", instructions: "Is the draft internally consistent: no statement (a count, a 'only', 'all', 'none', a ranking or a conclusion) is contradicted by numbers or examples elsewhere in the same draft?" },
  answer_correct: { type: "noul", instructions: "Is the article's main answer (its opening and its conclusions) correct according to the evidence and data in the state, within the exact scope of the question? Answer no if it draws on examples outside the scope (another category, market or period) as if they answered the question, or generalises beyond what the evidence shows." },
};

// Calibrated on live drafts (2026-11-03): answer_correct scored the right beauty answer 0.96 and
// three flawed ones 0.75-0.87, so it must reach 0.9. An evidence-free roundup scored information_gain 0.67,
// specificity 0.56 and voice 0.68; a researched draft scored 0.83-0.87, 0.81-0.83 and 0.90.
export const THRESHOLDS = { score: 0.62, information_gain: 0.75, specificity: 0.7, voice: 0.75, mean: 0.72, unsupported: 0.35, ai_speak: 0.35, helpful: 0.6, publish_ready: 0.5, title_match: 0.6, answer_correct: 0.9, consistent: 0.8 };
const floorOf = (name: string) => (THRESHOLDS as Record<string, number>)[name] ?? THRESHOLDS.score;

const FIXES: Record<string, string> = {
  answer_first: "Rewrite the opening so its first two sentences answer the question directly and say who it helps.",
  information_gain: "Add what the competitor pages lack: use the publication's own data, a worked example and the specific gaps from the brief.",
  specificity: "Replace general statements with named examples, exact numbers from the evidence and concrete steps.",
  voice: "Rewrite in a plain, confident practitioner's voice: cut filler, hype and hedges; prefer short concrete sentences.",
  structure: "Make every ## heading a specific question or answer, keep paragraphs to 4 sentences, and make each section stand on its own; use a table or numbered steps where they help.",
  audience_fit: "Aim every section at the stated audience's real task and end with a clear next step for them.",
  unsupported: "Remove or correct every specific claim that is not in the verified facts or the data. Do not add new claims.",
  ai_speak: "Remove generic AI phrasing, empty transitions and padding; say each thing once, specifically.",
  helpful: "Make sure the reader's question is fully answered and the next step is obvious.",
  publish_ready: "Edit as a demanding editor would: tighten, cut repetition, sharpen headings and examples.",
  title_match: "Make the article deliver exactly what the title promises, or tell the editor the title overpromises.",
  consistent: "Make every count, 'only', 'all', 'none', ranking and conclusion agree with the numbers and examples elsewhere in the article.",
  answer_correct: "Re-derive the main answer from the evidence inside the question's exact scope (filter out other categories, markets or periods), then rewrite the opening and conclusions to match it.",
};

export async function rubricScores(profile: SiteProfile, question: string, body: string, brief: Brief, found: Research, usage: Usage, writer: Writer): Promise<{ scores: QaScores; via: string }> {
  const state = {
    question, audience: profile.audience || profile.description, title: brief.title, description: brief.description, draft: body,
    evidence: found.facts.map(fact => `${fact.id}: ${fact.claim} — "${fact.quote}"`),
    ownData: found.data.map(item => `${item.file} (${item.rows} rows): ${item.text}`),
    competitorExcerpts: found.sources.slice(0, 4).map(source => `${source.host}: ${source.text.slice(0, 1500)}`),
  };
  const { answers, via } = await decide(state, RUBRIC, usage, writer);
  return { scores: Object.fromEntries(Object.keys(RUBRIC).map(name => [name, Math.round(level(answers[name]) * 1000) / 1000])), via };
}

export function judge(scores: QaScores, issues: QaIssue[]): { pass: boolean; failed: string[]; composite: number; feedback: string[] } {
  const rubric = ["answer_first", "information_gain", "specificity", "voice", "structure", "audience_fit"];
  const failed: string[] = [];
  for (const name of rubric) if ((scores[name] ?? 0) < floorOf(name)) failed.push(name);
  const mean = rubric.reduce((sum, name) => sum + (scores[name] ?? 0), 0) / rubric.length;
  if (mean < THRESHOLDS.mean) failed.push("mean");
  if ((scores.unsupported ?? 1) > THRESHOLDS.unsupported) failed.push("unsupported");
  if ((scores.ai_speak ?? 1) > THRESHOLDS.ai_speak) failed.push("ai_speak");
  if ((scores.helpful ?? 0) < THRESHOLDS.helpful) failed.push("helpful");
  if ((scores.publish_ready ?? 0) < THRESHOLDS.publish_ready) failed.push("publish_ready");
  if ((scores.title_match ?? 0) < THRESHOLDS.title_match) failed.push("title_match");
  if ((scores.answer_correct ?? 1) < THRESHOLDS.answer_correct) failed.push("answer_correct");
  if ((scores.consistent ?? 1) < THRESHOLDS.consistent) failed.push("consistent");
  const composite = Math.round((mean * 6 + (1 - (scores.unsupported ?? 1)) + (1 - (scores.ai_speak ?? 1)) + (scores.helpful ?? 0) + (scores.publish_ready ?? 0) - 0.15 * issues.length) * 1000) / 1000;
  const weakest = rubric.filter(name => failed.includes(name)).sort((a, b) => (scores[a] ?? 0) - (scores[b] ?? 0));
  const feedback = [...issues.map(issue => issue.fix), ...[...weakest, ...["answer_correct", "consistent", "unsupported", "ai_speak", "helpful", "publish_ready", "title_match"].filter(name => failed.includes(name))].map(name => FIXES[name]!).filter(Boolean)];
  if (failed.includes("mean") && !weakest.length) feedback.push(FIXES.information_gain!, FIXES.specificity!);
  return { pass: failed.length === 0 && issues.length === 0, failed, composite, feedback: [...new Set(feedback)] };
}

// ---------------------------------------------------------------- claim audit

// The writer lists every checkable claim in the draft; the decision model checks each against
// the verified facts and the publication's data. A holistic "anything unsupported?" question
// misses invented product features in an otherwise fluent draft; one question per claim does not.
const squash = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}%$.]+/gu, " ").replace(/\s+/g, " ").trim();

export interface ClaimCheck { claim: string; support: number }

export async function auditClaims(body: string, found: Research, usage: Usage, writer: Writer): Promise<{ checked: ClaimCheck[]; unsupported: ClaimCheck[] }> {
  const reply = await jsonPrompt(writer, claimsPrompt(body), usage, "low", 6000);
  const text = squash(body);
  const claims = [...new Set((Array.isArray(reply.claims) ? reply.claims : []).filter((item): item is string => typeof item === "string" && item.trim().length > 10).map(item => item.trim()))].filter(claim => text.includes(squash(claim)) || squash(claim).split(" ").filter(word => text.includes(word)).length >= squash(claim).split(" ").length * 0.8).slice(0, 30);
  if (!claims.length) return { checked: [], unsupported: [] };
  const questions: Record<string, Question> = Object.fromEntries(claims.map((claim, index) => [`c${index}`, { type: "noul", instructions: `Is claim c${index} ("${claim.slice(0, 300)}") directly supported by the evidence facts or the publication's data in the state? Answer no if the evidence does not state it, even if it sounds plausible.` } as Question]));
  const state = { evidence: found.facts.map(fact => `${fact.claim} — "${fact.quote}"`), ownData: found.data.map(item => `${item.file}: ${item.text}`) };
  const { answers } = await decide(state, questions, usage, writer);
  const checked = claims.map((claim, index) => ({ claim, support: Math.round(level(answers[`c${index}`]) * 1000) / 1000 }));
  return { checked, unsupported: checked.filter(item => item.support < 0.5) };
}

export function claimIssue(unsupported: ClaimCheck[], total: number): QaIssue | null {
  if (!unsupported.length || (unsupported.length <= 1 && total >= 8)) return null;
  const list = unsupported.slice(0, 8).map(item => `"${item.claim}"`).join("; ");
  return { code: "UNSUPPORTED-CLAIM", message: `${unsupported.length} of ${total} claims are not supported by the evidence: ${list}.`, fix: `Remove these claims or rewrite them to say only what the verified facts or the data state: ${list}.` };
}

// ---------------------------------------------------------------- editor-in-chief review

export interface EditorReview { reviewer: string; publish: boolean; problems: { quote: string; issue: string; fix: string; severity: string }[] }

// The reviewer is a different model from the writer when one is available: OpenAI's gpt-5.5 by
// default (BLOGDAWG_REVIEWER=provider:model overrides; "none" turns it off).
export function resolveReviewer(writer: Writer): Writer | null {
  const spec = process.env.BLOGDAWG_REVIEWER ?? "";
  if (spec === "none") return null;
  try {
    if (spec) return resolveWriter(spec);
    if (process.env.OPENAI_API_KEY && writer.provider !== "openai") return resolveWriter("openai:gpt-5.5");
  } catch { return null; }
  return null;
}

export async function editorReview(profile: SiteProfile, question: string, title: string, body: string, found: Research, reviewer: Writer, usage: Usage, previous: { quote: string; issue: string; fix: string }[] = []): Promise<EditorReview> {
  const reply = await jsonPrompt(reviewer, editorReviewPrompt(profile, { question, title, draft: body, previous, facts: found.facts.map(fact => `${fact.claim} — "${fact.quote}"`).join("\n"), data: found.data.map(item => `${item.file}: ${item.text}`).join("\n\n") }), usage, "high", 8000);
  const problems = (Array.isArray(reply.problems) ? reply.problems : []).map(raw => raw as Record<string, unknown>).map(item => ({ quote: String(item.quote ?? "").slice(0, 300), issue: String(item.issue ?? "").slice(0, 500), fix: String(item.fix ?? "").slice(0, 500), severity: item.severity === "major" ? "major" : "minor" }));
  return { reviewer: `${reviewer.provider}:${reviewer.model}`, publish: reply.publish === true && !problems.some(item => item.severity === "major"), problems };
}
