// One autopilot run: pick the best evidence-backed ideas, research each, brief, draft, check,
// revise until the gates pass, make a checked cover, and write the post. A draft that never
// passes is kept in the run folder for inspection and is not added to the blog.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readAutopilot, siteProfile, type AutopilotConfig, type SiteProfile } from "./autopilot-config.js";
import { autopilotDir, nextIdeas, readIdeas, researchIdeas, writeIdeas, type Idea, type IdeaBook, type ResearchReport } from "./autopilot-ideas.js";
import { makeCover, type CoverResult } from "./autopilot-images.js";
import { auditClaims, baselineErrors, claimIssue, deterministicIssues, editorReview, evidenceOf, numbersIn, resolveReviewer, unsourcedNumbers, type EditorReview, judge, markdownLinks, postSource, rubricScores, siteGateIssues, type QaIssue, type QaScores } from "./autopilot-qa.js";
import { claimSentences, draftArticle, editArticle, editorSentences, fixMeta, fixSentences, trimBold, makeBrief, readDataset, research, reviseArticle, voiceSample, writeInput, type Brief, type Research } from "./autopilot-write.js";
import { flaggedSentences, styleLint } from "./style-lint.js";
import { addUsage, newUsage, resolveWriter, type Usage, type Writer } from "./ai-models.js";
import { loadSite, type Site } from "./site.js";

export interface AttemptRecord { attempt: number; words: number; issues: QaIssue[]; scores: QaScores; failed: string[]; composite: number; pass: boolean }
export interface PostRun {
  idea: string; query: string; slug: string; title: string; status: "published" | "drafted" | "failed"; reason: string; file: string;
  attempts: AttemptRecord[]; cover: CoverResult | null; sources: number; facts: number; data: string[]; usage: Usage; seconds: number; dir: string;
}
export interface RunResult { ranAt: string; writer: string; decisions: string; paced: string; ideas: ResearchReport | null; posts: PostRun[]; usage: Usage; saved: string }
export interface RunOptions { researchFrom?: string; limit?: number; idea?: string; draftOnly?: boolean; skipImages?: boolean; refreshIdeas?: boolean; force?: boolean; maxRevisions?: number; log?: (line: string) => void }

const today = () => new Date().toISOString().slice(0, 10);
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

export function postsThisWeek(site: Site, now = new Date()): number {
  const since = new Date(now.getTime() - 6 * 86400000).toISOString().slice(0, 10);
  return site.posts.filter(post => !post.draft && post.date >= since).length;
}

function frontMatter(site: Site, autopilot: AutopilotConfig, idea: Idea, brief: Brief, found: Research, body: string, draft: boolean, cover: CoverResult | null): Record<string, string> {
  const cited = new Set(markdownLinks(body).filter(link => found.sources.some(source => source.url.replace(/\/+$/, "") === link.replace(/#.*$/, "").replace(/\/+$/, "")))).size;
  const howMade = autopilot.howMade.replace("{sources}", String(cited || found.sources.length)).replace("{data}", found.data.length ? ` and ${site.config.siteName}'s own data` : "");
  return {
    title: brief.title, description: brief.description.replace(/\s+/g, " ").slice(0, 160), date: today(), updated: today(),
    author: site.config.authors[0]?.id ?? "", hubs: idea.hub, cluster: idea.hub, template: brief.format,
    draft: draft ? "true" : "false", cover: cover?.url ?? "", coverAlt: cover?.url ? cover.alt : "", howMade,
  };
}

// Reuse a previous run's research so a prompt or model change can be compared on identical
// evidence (and a failed idea can be rewritten without paying for research again).
function loadResearch(root: string, idea: Idea, from: string): Research {
  const file = existsSync(join(from, "research.json")) ? join(from, "research.json") : join(from, idea.id, "research.json");
  if (!existsSync(file)) throw new Error(`No research.json in ${from}.`);
  const saved = JSON.parse(readFileSync(file, "utf8")) as Research & { data: { file: string }[] };
  const budget = Math.floor(70000 / Math.max(1, saved.data.length));
  const data = saved.data.map(item => readDataset(root, item.file, idea.query, budget)).filter((item): item is NonNullable<typeof item> => item !== null);
  return { ...saved, data };
}

function save(dir: string, name: string, value: unknown): void {
  writeFileSync(join(dir, name), typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
}

async function writeOne(site: Site, profile: SiteProfile, autopilot: AutopilotConfig, idea: Idea, writer: Writer, options: RunOptions, baseline: Set<string>, runDir: string): Promise<PostRun> {
  const started = Date.now(), usage = newUsage(), log = options.log ?? (() => undefined);
  const dir = join(runDir, idea.id); mkdirSync(dir, { recursive: true });
  const record: PostRun = { idea: idea.id, query: idea.query, slug: "", title: "", status: "failed", reason: "", file: "", attempts: [], cover: null, sources: 0, facts: 0, data: [], usage, seconds: 0, dir };
  const finish = (status: PostRun["status"], reason: string) => { record.status = status; record.reason = reason; record.seconds = Math.round((Date.now() - started) / 1000); save(dir, "post-run.json", record); return record; };
  try {
    log(`${options.researchFrom ? "Reusing research" : "Researching"}: ${idea.query}`);
    const found = options.researchFrom ? loadResearch(site.root, idea, options.researchFrom) : await research(site.root, profile, autopilot, idea, writer, usage);
    record.sources = found.sources.length; record.facts = found.facts.length; record.data = found.data.map(item => item.file);
    save(dir, "research.json", { ...found, sources: found.sources.map(source => ({ ...source, text: source.text.slice(0, 20000) })), data: found.data.map(item => ({ file: item.file, rows: item.rows, truncated: item.truncated })) });
    log(`  ${found.sources.length} sources, ${found.facts.length} verified facts${found.data.length ? `, data: ${record.data.join(", ")}` : ""}`);
    if (!found.sources.length && !found.data.length) return finish("failed", `no evidence: ${found.errors.join("; ") || "no sources or data found"}`);
    if (found.facts.length < 4 && !found.data.length) return finish("failed", `too little verified evidence (${found.facts.length} facts) to write a page worth publishing`);
    const brief = await makeBrief(profile, idea, found, writer, usage);
    record.title = brief.title; record.slug = brief.slug;
    save(dir, "brief.json", brief);
    if (site.posts.some(post => post.slug === brief.slug) || existsSync(join(site.root, "content", "posts", `${brief.slug}.md`))) return finish("failed", `the slug ${brief.slug} already exists; the idea duplicates a post`);
    await fixMeta(brief, writer, usage);
    record.title = brief.title;
    save(dir, "brief.json", brief);
    log(`  Brief: "${brief.title}" (${brief.format}, ${brief.outline.length} sections)`);
    const input = writeInput(profile, autopilot, idea, found, brief, voiceSample(site.posts, autopilot.voiceSample));
    const reviewer = resolveReviewer(writer);
    let body = await draftArticle(profile, input, writer, usage);
    save(dir, "draft-0.md", body);
    body = (await editArticle(profile, body, writer, usage)).body;
    let best: { body: string; attempt: AttemptRecord } | null = null;
    // Editor-only objections are fixed sentence by sentence, which converges, so they get two
    // extra rounds beyond the normal revision budget.
    const rounds = 1 + (options.maxRevisions ?? 3) + 2;
    let editorRounds = 0;
    let lastMajors: { quote: string; issue: string; fix: string }[] = [];
    for (let attempt = 1; attempt <= rounds; attempt++) {
      save(dir, `draft-${attempt}.md`, body);
      const issues = deterministicIssues(body, brief, found, profile, autopilot.minWords);
      for (const finding of styleLint(body).findings) issues.push({ code: `STYLE-${finding.code}`, message: `${finding.count} found${finding.examples.length ? `: ${finding.examples.slice(0, 3).map(example => `"${example}"`).join("; ")}` : ""}.`, fix: `${finding.fix}${finding.examples.length ? ` Rewrite: ${finding.examples.map(example => `"${example}"`).join("; ")}` : ""}` });
      const front = frontMatter(site, autopilot, idea, brief, found, body, false, null);
      for (const gate of siteGateIssues(site.root, brief.slug, postSource(front, body), baseline)) if (gate.code !== "NO-COVER") issues.push({ code: `GATE-${gate.code}`, message: gate.message, fix: `Fix Blog Dawg check ${gate.code}: ${gate.message}` });
      const [{ scores, via }, claims] = await Promise.all([rubricScores(profile, idea.query, body, brief, found, usage, writer), auditClaims(body, found, usage, writer)]);
      const claimProblem = claimIssue(claims.unsupported, claims.checked.length);
      if (claimProblem) issues.push(claimProblem);
      let verdict = judge(scores, issues);
      // Only a draft that passes every other check goes to the editor-in-chief (a different model).
      let review: EditorReview | null = null;
      if (verdict.pass && reviewer) {
        try { review = await editorReview(profile, idea.query, brief.title, body, found, reviewer, usage, lastMajors); lastMajors = review.problems.filter(item => item.severity === "major"); } catch (error) { log(`  editor review unavailable: ${error instanceof Error ? error.message : String(error)}`); }
        if (review && !review.publish) {
          for (const problem of review.problems.filter(item => item.severity === "major")) issues.push({ code: "EDITOR", message: `${problem.issue} ("${problem.quote}")`, fix: `${problem.fix} (The editor flagged: "${problem.quote}": ${problem.issue})` });
          verdict = judge(scores, issues);
        }
      }
      const entry: AttemptRecord = { attempt, words: body.split(/\s+/).length, issues, scores, failed: verdict.failed, composite: verdict.composite, pass: verdict.pass };
      record.attempts.push(entry);
      save(dir, `qa-${attempt}.json`, { ...entry, via, claims: claims.checked, style: styleLint(body), review, feedback: verdict.feedback });
      log(`  Draft ${attempt}: ${verdict.pass ? "passes" : `fails ${[...issues.map(issue => issue.code), ...verdict.failed].join(", ")}`} (score ${verdict.composite})`);
      if (!best || (verdict.pass && !best.attempt.pass) || (verdict.pass === best.attempt.pass && verdict.composite > best.attempt.composite)) best = { body, attempt: entry };
      if (verdict.pass || attempt === rounds) break;
      const editorOnly = issues.length > 0 && issues.every(issue => issue.code === "EDITOR") && verdict.failed.length === 0;
      if (editorOnly) editorRounds++;
      if (attempt - editorRounds >= 1 + (options.maxRevisions ?? 3)) break;
      // Sentence-level problems (style, unsupported claims, unsourced numbers) are fixed in place,
      // so the fix cannot introduce new claims. Anything else goes back to the writer.
      const local = new Set(["UNSUPPORTED-CLAIM", "UNSOURCED-NUMBER", "EDITOR", "LONG-OPENING"]);
      const sentenceLevel = issues.every(issue => issue.code.startsWith("STYLE-") || local.has(issue.code)) && verdict.failed.every(name => name === "unsupported");
      if (sentenceLevel) {
        const editorFixes = review && !review.publish ? editorSentences(body, review.problems.filter(item => item.severity === "major"), numbersIn(evidenceOf(found))) : [];
        const opener = body.trim().split(/\n\s*\n/)[0] ?? "";
        const openerFix = issues.some(issue => issue.code === "LONG-OPENING") && opener ? [{ text: opener.trim(), problems: ["opening paragraph too long: cut it to 2-3 short sentences under 60 words that answer the question and say who it helps; keep its links"], removeOnly: true }] : [];
        const fixes = [...flaggedSentences(body), ...claimSentences(body, claims.unsupported.map(item => item.claim), unsourcedNumbers(body, evidenceOf(found), new Date().getUTCFullYear())), ...editorFixes, ...openerFix];
        const fixed = await fixSentences(profile, trimBold(body), fixes, writer, usage);
        body = fixed.changed ? fixed.body : (await editArticle(profile, await reviseArticle(profile, input, body, verdict.feedback, writer, usage), writer, usage)).body;
      } else body = (await editArticle(profile, await reviseArticle(profile, input, body, verdict.feedback, writer, usage), writer, usage)).body;
    }
    if (!best?.attempt.pass) return finish("failed", `no draft passed the checks in ${rounds} rounds (best failed: ${[...(best?.attempt.issues.map(issue => issue.code) ?? []), ...(best?.attempt.failed ?? [])].join(", ")}); kept in ${dir}`);
    body = best.body;
    record.cover = options.skipImages ? null : await makeCover(site.root, site.config, autopilot, brief, brief.slug, writer, usage, 3, dir);
    if (record.cover?.url) log(`  Cover: ${record.cover.file} (${record.cover.attempts.length} tries)`); else if (record.cover) log(`  No cover: ${record.cover.skipped}`);
    const draft = options.draftOnly === true || autopilot.publish === "draft";
    let front = frontMatter(site, autopilot, idea, brief, found, body, draft, record.cover);
    let source = postSource(front, body);
    const finalGates = siteGateIssues(site.root, brief.slug, source, baseline);
    let reason = draft ? "written as a draft (publish: draft)" : "passed every check";
    if (finalGates.length && !draft) {
      front = { ...front, draft: "true" }; source = postSource(front, body);
      reason = `kept as a draft: ${finalGates.map(gate => `${gate.code} ${gate.message}`).join("; ")}`;
    }
    const file = join(site.root, "content", "posts", `${brief.slug}.md`);
    mkdirSync(join(site.root, "content", "posts"), { recursive: true });
    writeFileSync(file, source, { flag: "wx" });
    record.file = `content/posts/${brief.slug}.md`;
    save(dir, "final.md", source);
    return finish(front.draft === "true" ? "drafted" : "published", reason);
  } catch (error) {
    return finish("failed", error instanceof Error ? error.message : String(error));
  }
}

export async function runAutopilot(root: string, options: RunOptions = {}): Promise<RunResult> {
  const log = options.log ?? (() => undefined);
  const autopilot = readAutopilot(root);
  let site = loadSite(root);
  const writer = resolveWriter(autopilot.writer);
  const usage = newUsage(), ranAt = new Date().toISOString();
  const result: RunResult = { ranAt, writer: `${writer.provider}:${writer.model}`, decisions: process.env.PERPLEXITY_API_KEY ? "perplexity:pplx-decider-latest" : `writer fallback (${writer.provider}:${writer.model})`, paced: "", ideas: null, posts: [], usage, saved: "" };
  const weekly = postsThisWeek(site);
  const room = options.force ? Infinity : autopilot.maxPostsPerWeek - weekly;
  if (room <= 0 && !options.idea) { result.paced = `${weekly} posts in the last 7 days already meets maxPostsPerWeek (${autopilot.maxPostsPerWeek}); nothing written. Steady pacing is what survives Google's scaled-content updates.`; return finishRun(root, result); }
  const profile = siteProfile(site, autopilot);
  let book: IdeaBook = readIdeas(root);
  const queuedCount = book.ideas.filter(idea => idea.status === "queued" && idea.scores).length;
  if (options.refreshIdeas || (!options.idea && queuedCount === 0)) {
    log("Researching topics from search data, AI answers, your plan, community questions and your own data...");
    const researched = await researchIdeas(site, profile, autopilot, writer, usage);
    book = researched.book; result.ideas = researched.report; writeIdeas(root, book);
    log(`  ${researched.report.candidates} candidates, ${researched.report.queued} queued, ${researched.report.rejected} rejected`);
  }
  const picks = options.idea ? book.ideas.filter(idea => idea.id === options.idea) : nextIdeas(book, Math.min(options.limit ?? autopilot.postsPerRun, room));
  if (options.idea && !picks.length) throw new Error(`No idea with id ${options.idea}. Run blogdawg autopilot ideas to list them.`);
  if (!picks.length) { result.paced = "No idea passed the value checks, so nothing was written. Add questions.txt, strategy topics, a Search Console pull or a citations run to give the autopilot more evidence."; return finishRun(root, result); }
  const runDir = join(autopilotDir(root), "runs", stamp()); mkdirSync(runDir, { recursive: true });
  const baseline = baselineErrors(root);
  for (const idea of picks) {
    const post = await writeOne(site, profile, autopilot, idea, writer, options, baseline, runDir);
    result.posts.push(post); addUsage(usage, post.usage);
    idea.attempts += 1; idea.updatedAt = new Date().toISOString();
    if (post.status === "published" || post.status === "drafted") { idea.status = post.status; idea.post = post.slug; idea.reason = post.reason; }
    else { idea.reason = post.reason; if (idea.attempts >= 2 || /already exists|duplicates/.test(post.reason)) idea.status = "failed"; }
    writeIdeas(root, book);
    site = loadSite(root);
    profile.posts = siteProfile(site, autopilot).posts;
  }
  result.saved = join(runDir, "run.json");
  return finishRun(root, result, runDir);
}

function finishRun(root: string, result: RunResult, runDir?: string): RunResult {
  const dir = runDir ?? join(autopilotDir(root), "runs");
  mkdirSync(dir, { recursive: true });
  const file = runDir ? join(runDir, "run.json") : join(dir, `${stamp()}-paced.json`);
  result.saved = file;
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

export function recentRuns(root: string, count = 5): RunResult[] {
  const dir = join(autopilotDir(root), "runs");
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).map(name => existsSync(join(dir, name, "run.json")) ? join(dir, name, "run.json") : name.endsWith(".json") ? join(dir, name) : "").filter(Boolean).sort().slice(-count);
  return files.map(file => { try { return JSON.parse(readFileSync(file, "utf8")) as RunResult; } catch { return null; } }).filter((item): item is RunResult => item !== null).reverse();
}
