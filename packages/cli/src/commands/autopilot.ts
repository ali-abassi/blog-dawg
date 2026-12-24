// `blogdawg autopilot`: research what to write from the site's own evidence, then research,
// write, check, illustrate and publish posts that pass every gate, with no human review.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { cronFor, gitRoot, workflowYaml } from "../core/autopilot-schedule.js";
import { autopilotFile, inferAutopilot, readAutopilot, seedAutopilot, siteProfile, writeAutopilot } from "../core/autopilot-config.js";
import { readIdeas, researchIdeas, writeIdeas } from "../core/autopilot-ideas.js";
import { postsThisWeek, recentRuns, runAutopilot } from "../core/autopilot-run.js";
import { DECIDER_MODEL, hasDecider, hasResearch, imageProvider, IMAGE_MODELS, newUsage, resolveWriter } from "../core/ai-models.js";
import { loadSite } from "../core/site.js";
import { commandFlags } from "./io.js";
import { envelope, flag, hasFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

const USAGE = "Use autopilot init|ideas|run|status|schedule --root <blog>. run: [--limit N] [--idea <id>] [--research-from <run dir>] [--draft-only] [--skip-images] [--refresh-ideas] [--force]. schedule: [--days mon,wed,fri] [--hour 14] [--deploy \"npm run deploy\"] [--dry-run].";

function readiness() {
  let writer = "missing", writerError = "";
  try { const resolved = resolveWriter(); writer = `${resolved.provider}:${resolved.model}`; } catch (error) { writerError = error instanceof Error ? error.message : String(error); }
  const provider = imageProvider();
  return {
    writer, writerError,
    decisions: hasDecider() ? `perplexity:${DECIDER_MODEL}` : "writer fallback (set PERPLEXITY_API_KEY for the decision model)",
    research: hasResearch() ? "exa" : "missing (set EXA_API_KEY; without it posts can only use your own data)",
    images: provider ? `${provider}:${IMAGE_MODELS[provider]}${hasDecider() ? "" : " (needs PERPLEXITY_API_KEY to check images)"}` : "missing (set OPENAI_API_KEY or OPENROUTER_API_KEY)",
  };
}

function sayReadiness(json: boolean, ready: ReturnType<typeof readiness>): void {
  say(json, `  writer     ${ready.writer}${ready.writerError ? ` — ${ready.writerError}` : ""}`);
  say(json, `  decisions  ${ready.decisions}`);
  say(json, `  research   ${ready.research}`);
  say(json, `  images     ${ready.images}`);
}

async function init(root: string, flags: Flags, json: boolean): Promise<Envelope> {
  const out = envelope("autopilot");
  if (existsSync(autopilotFile(root)) && !hasFlag(flags, "force")) throw new UsageError("autopilot.json already exists. Edit it, or pass --force to start over.");
  const site = loadSite(root);
  let config = seedAutopilot(site), inferred = false;
  try {
    config = await inferAutopilot(site, config, resolveWriter(), newUsage());
    inferred = true;
  } catch (error) {
    out.warnings.push(`Audience and offer were not inferred (${error instanceof Error ? error.message : String(error)}); edit autopilot.json.`);
  }
  writeAutopilot(root, config);
  const ready = readiness();
  out.data = { file: "autopilot.json", config, inferred, readiness: ready };
  say(json, inferred ? "Blog Dawg: wrote autopilot.json from what the site says about itself:" : "Blog Dawg: wrote autopilot.json. Edit audience, offer and voice so every post is aimed at the right reader.");
  if (inferred) { say(json, `  audience  ${config.audience}`); say(json, `  offer     ${config.offer}${config.offerUrl ? ` (${config.offerUrl})` : ""}`); if (config.avoid.length) say(json, `  avoid     ${config.avoid.join("; ")}`); say(json, "Edit it any time; every post is aimed at this reader."); }
  sayReadiness(json, ready);
  say(json, "Next: blogdawg autopilot ideas --root <blog> to see what it would write, then blogdawg autopilot run.");
  return out;
}

async function ideas(root: string, flags: Flags, json: boolean): Promise<Envelope> {
  const out = envelope("autopilot"), autopilot = readAutopilot(root), site = loadSite(root);
  const writer = resolveWriter(autopilot.writer), usage = newUsage();
  say(json, "Researching topics from search data, AI answers, your plan, community questions and your own data...");
  const { book, report } = await researchIdeas(site, siteProfile(site, autopilot), autopilot, writer, usage);
  const saved = writeIdeas(root, book);
  const limit = Number(flag(flags, "limit", "15"));
  const queued = book.ideas.filter(idea => idea.status === "queued" && idea.scores);
  out.data = { report, saved, usage, queued: queued.slice(0, limit), rejected: book.ideas.filter(idea => idea.status === "rejected").slice(0, limit) };
  out.warnings.push(...report.errors);
  say(json, `\nGathered: ${Object.entries(report.gathered).map(([kind, count]) => `${kind} ${count}`).join(", ")}. ${report.queued} ideas worth writing, ${report.rejected} rejected.`);
  for (const idea of queued.slice(0, limit)) say(json, `  ${idea.scores!.priority.toFixed(2)}  ${idea.query}  [${idea.format}${idea.hub ? `, ${idea.hub}` : ""}]  ${idea.evidence[0]?.detail ?? ""}`.slice(0, 220));
  const rejected = book.ideas.filter(idea => idea.status === "rejected").slice(0, 5);
  if (rejected.length) say(json, "Rejected (sample):");
  for (const idea of rejected) say(json, `  ${idea.query} — ${idea.reason}`.slice(0, 200));
  for (const error of report.errors) say(json, `  warning: ${error}`);
  say(json, `Saved ${saved}`);
  return out;
}

async function run(root: string, flags: Flags, json: boolean): Promise<Envelope> {
  const out = envelope("autopilot");
  const limit = flag(flags, "limit") ? Number(flag(flags, "limit")) : undefined;
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 20)) throw new UsageError("--limit is a whole number from 1 to 20.");
  const idea = flag(flags, "idea");
  const result = await runAutopilot(root, {
    ...(limit ? { limit } : {}), ...(idea ? { idea } : {}), ...(flag(flags, "research-from") ? { researchFrom: flag(flags, "research-from") } : {}),
    draftOnly: hasFlag(flags, "draft-only"), skipImages: hasFlag(flags, "skip-images"), refreshIdeas: hasFlag(flags, "refresh-ideas"), force: hasFlag(flags, "force"),
    log: line => say(json, line),
  });
  out.data = { ...result };
  if (result.paced) say(json, result.paced);
  for (const post of result.posts) {
    say(json, `${post.status.toUpperCase().padEnd(9)} ${post.title || post.query}${post.file ? `  ${post.file}` : ""}`);
    say(json, `          ${post.reason}`);
    if (post.status === "failed") out.warnings.push(`${post.idea}: ${post.reason}`);
  }
  const published = result.posts.filter(post => post.status === "published").length;
  if (result.posts.length) say(json, `\n${published} published, ${result.posts.filter(post => post.status === "drafted").length} drafted, ${result.posts.filter(post => post.status === "failed").length} failed. ${result.usage.calls} writer calls, ${result.usage.decisions} decisions, ${result.usage.searches} searches, ${result.usage.images} images${result.usage.reportedUsd ? `, $${result.usage.reportedUsd} provider-reported` : ""}.`);
  if (published) say(json, "Build and deploy as usual, then run blogdawg indexnow submit so Bing and other engines hear about the new pages.");
  say(json, `Saved ${result.saved}`);
  return out;
}

function status(root: string, json: boolean): Envelope {
  const out = envelope("autopilot"), site = loadSite(root);
  const configured = existsSync(autopilotFile(root));
  const autopilot = configured ? readAutopilot(root) : null;
  const book = readIdeas(root), runs = recentRuns(root);
  const counts = Object.fromEntries(["queued", "published", "drafted", "rejected", "failed"].map(state => [state, book.ideas.filter(idea => idea.status === state).length]));
  const ready = readiness();
  out.data = { configured, config: autopilot, readiness: ready, ideas: counts, postsThisWeek: postsThisWeek(site), runs: runs.map(run => ({ ranAt: run.ranAt, paced: run.paced, posts: run.posts.map(post => ({ status: post.status, title: post.title, file: post.file, reason: post.reason })) })) };
  say(json, configured ? `Autopilot: publish ${autopilot!.publish}, ${autopilot!.postsPerRun} per run, at most ${autopilot!.maxPostsPerWeek} a week (${postsThisWeek(site)} in the last 7 days).` : "Autopilot is not set up: run blogdawg autopilot init.");
  sayReadiness(json, ready);
  say(json, `Ideas: ${Object.entries(counts).map(([state, count]) => `${count} ${state}`).join(", ")}.`);
  for (const item of runs) say(json, `  ${item.ranAt.slice(0, 16)}  ${item.paced || item.posts.map(post => `${post.status} ${post.title || post.idea}`).join("; ")}`.slice(0, 200));
  return out;
}

function schedule(root: string, flags: Flags, json: boolean): Envelope {
  const out = envelope("autopilot");
  readAutopilot(root);
  const repo = gitRoot(root);
  if (!repo) throw new UsageError("The blog is not inside a git repository, so there is nothing for GitHub Actions to run.");
  let cron = "", yaml = "";
  try {
    cron = cronFor(flag(flags, "days", "mon,wed,fri").split(","), Number(flag(flags, "hour", "14")));
    yaml = workflowYaml({ blogRoot: root, repoRoot: repo, cron, deploy: flag(flags, "deploy") });
  } catch (error) { throw new UsageError(error instanceof Error ? error.message : String(error)); }
  const file = join(repo, ".github", "workflows", "blog-autopilot.yml");
  out.data = { file, cron, dryRun: hasFlag(flags, "dry-run"), yaml };
  if (hasFlag(flags, "dry-run")) { say(json, yaml); return out; }
  if (existsSync(file) && !hasFlag(flags, "force")) throw new UsageError(`${file} already exists; pass --force to replace it.`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, yaml);
  say(json, `Blog Dawg: wrote ${relative(process.cwd(), file) || file} (cron ${cron} UTC).`);
  say(json, "Add the API keys as repository secrets, commit the workflow, and the autopilot runs on its own. Run it once by hand from the Actions tab first.");
  if (!flag(flags, "deploy")) say(json, "No --deploy command was given, so this assumes your host deploys when the branch changes.");
  return out;
}

export async function runAutopilotCommand(positional: string[], flags: Flags, json: boolean): Promise<Envelope> {
  const action = positional[0] ?? "";
  // Only schedule has a dry run; anywhere else it would be ignored and the real work would run.
  commandFlags(flags, `autopilot ${action}`.trim(), ["limit", "idea", "days", "hour", "deploy", "research-from"], ["draft-only", "skip-images", "refresh-ideas", "force", ...(action === "schedule" ? ["dry-run"] : [])]);
  if (positional.length > 1 || !["init", "ideas", "run", "status", "schedule"].includes(action)) throw new UsageError(USAGE);
  if (action === "schedule") return schedule(resolveRoot(flags), flags, json);
  const root = resolveRoot(flags);
  if (action === "init") return init(root, flags, json);
  if (action === "ideas") return ideas(root, flags, json);
  if (action === "run") return run(root, flags, json);
  return status(root, json);
}
