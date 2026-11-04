// `blogdawg citations check`: ask ChatGPT search, Perplexity and Gemini the publication's
// target questions and report who they cite. Saves each run and compares it with the last.
import { loadSite } from "../core/site.js";
import { ENGINES, engineKey, type EngineName } from "../core/answer-engines.js";
import { CITATION_LIMITATIONS, compareRuns, loadQueries, previousRun, runChecks, saveRun, summarize } from "../core/citations.js";
import { commandFlags } from "./io.js";
import { envelope, flag, hasFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

const ALL: EngineName[] = ["openai", "perplexity", "gemini"];

function engines(flags: Flags): EngineName[] {
  const named = flag(flags, "engines");
  if (!named) {
    const available = ALL.filter(engine => engineKey(engine));
    if (!available.length) throw new UsageError(`No answer engine key is set. Set at least one of ${ALL.map(engine => ENGINES[engine].key).join(", ")}.`);
    return available;
  }
  const chosen = [...new Set(named.split(",").map(name => name.trim()).filter(Boolean))];
  for (const name of chosen) {
    if (!ALL.includes(name as EngineName)) throw new UsageError(`Unknown engine "${name}". Use ${ALL.join(", ")}.`);
    if (!engineKey(name as EngineName)) throw new UsageError(`--engines ${name} needs ${ENGINES[name as EngineName].key} in the environment.`);
  }
  return chosen as EngineName[];
}

function pct(part: number, whole: number): string {
  return whole ? `${part}/${whole} (${Math.round(part / whole * 100)}%)` : "0/0";
}

export async function runCitations(positional: string[], flags: Flags, json: boolean): Promise<Envelope> {
  commandFlags(flags, "citations", ["queries", "engines", "limit", "openai-model", "perplexity-preset", "gemini-model", "concurrency"], ["from-posts", "dry-run"]);
  if (positional[0] !== "check" || positional.length > 1) throw new UsageError("Use citations check --root <blog> [--queries file.txt | --from-posts] [--engines openai,perplexity,gemini] [--limit 25] [--dry-run].");
  const root = resolveRoot(flags), site = loadSite(root);
  const limit = Number(flag(flags, "limit", "25"));
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new UsageError("--limit is a whole number from 1 to 500.");
  const queryFile = flag(flags, "queries") || undefined;
  const queries = loadQueries(site, { ...(queryFile ? { file: queryFile } : {}), fromPosts: hasFlag(flags, "from-posts"), limit });
  if (!queries.length) throw new UsageError("No questions to check. Add topics with a query to strategy.json, pass --queries <file> (one question per line, optional tab + post slug), or use --from-posts to ask each published post's title.");
  const chosen = engines(flags);
  const out = envelope("citations");
  if (hasFlag(flags, "dry-run")) {
    out.data = { dryRun: true, queries, engines: chosen.map(engine => ({ engine, label: ENGINES[engine].label })), checks: queries.length * chosen.length };
    say(json, `Would ask ${queries.length} questions on ${chosen.join(", ")} (${queries.length * chosen.length} checks).`);
    for (const item of queries) say(json, `  ${item.query}${item.post ? `  -> ${item.post}` : ""}`);
    return out;
  }
  const concurrency = Number(flag(flags, "concurrency", "4"));
  const models = { openai: flag(flags, "openai-model"), perplexity: flag(flags, "perplexity-preset"), gemini: flag(flags, "gemini-model") };
  say(json, `Asking ${queries.length} questions on ${chosen.join(", ")}...`);
  const run = await runChecks(site, queries, chosen, { models, concurrency: Number.isInteger(concurrency) && concurrency > 0 ? Math.min(concurrency, 8) : 4 });
  const previous = previousRun(root);
  const saved = saveRun(root, run), summary = summarize(run);
  const comparison = previous ? compareRuns(run, previous.run) : null;
  out.data = { run: { ranAt: run.ranAt, engines: run.engines }, summary, comparison, checks: run.checks, saved, limitations: CITATION_LIMITATIONS };
  if (summary.errors) out.warnings.push(`${summary.errors} of ${run.checks.length} checks failed: ${[...new Set(run.checks.filter(check => !check.ok).map(check => `${check.engine}: ${check.error}`))].slice(0, 3).join("; ")}`);
  if (summary.checks === 0) { out.ok = false; out.errors.push({ code: "NO-ANSWERS", message: "Every check failed; nothing was measured.", path: root }); }

  say(json, `\nCited (blog or site) in ${pct(summary.siteCited, summary.checks)} answers; blog pages in ${pct(summary.blogCited, summary.checks)}; brand named in ${pct(summary.mentioned, summary.checks)}.`);
  if (summary.readNotCited) say(json, `Engines read your site but cited others in ${summary.readNotCited} answers: the page was found, the answer used someone else.`);
  for (const [engine, stats] of Object.entries(summary.byEngine)) say(json, `  ${engine.padEnd(10)} cited ${pct(stats.siteCited, stats.checks)}  named ${stats.mentioned}${stats.errors ? `  errors ${stats.errors}` : ""}`);
  if (comparison) say(json, `Since ${comparison.previousRanAt.slice(0, 16)}: gained ${comparison.gained.length}, lost ${comparison.lost.length}.`);
  for (const item of comparison?.lost ?? []) say(json, `  lost   ${item.engine}: ${item.query}`);
  for (const item of comparison?.gained ?? []) say(json, `  gained ${item.engine}: ${item.query}`);
  if (summary.competitors.length) say(json, `Cited instead: ${summary.competitors.slice(0, 8).map(item => `${item.domain} (${item.citations})`).join(", ")}`);
  for (const item of summary.opportunities.slice(0, 10)) say(json, `  missing ${item.engine}: "${item.query}" cites ${item.citedInstead.join(", ")}`);
  if (summary.reportedCostUsd !== null) say(json, `Provider-reported cost: $${summary.reportedCostUsd} (OpenAI, and Gemini on its direct API, report tokens only).`);
  say(json, `Saved ${saved}`);
  return out;
}
