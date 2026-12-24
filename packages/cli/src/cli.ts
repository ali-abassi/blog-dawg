#!/usr/bin/env node
import { HELP_TOPICS, helpDocument } from "./help.js";
import { UsageError, first, hasFlag, parseArgs, type Envelope, type Flags } from "./commands/shared.js";

const HELP = `Blog Dawg — CLI-first publishing for SEO and AI-readable content.

Usage: blogdawg <command> [args] [--root <dir>] [--json]

Commands:
  help [topic]               Agent guide, integration, config, theme, seo or strategy
  add [project]              Add a blog to an existing site in one step (--origin, --dry-run, --verify)
  init [dir]                 Scaffold a blog folder (--theme, --base-path)
  new post --title <t>       Draft a post (--slug, --hub, --author, --template)
  new page --template <t>    Render one programmatic row to a draft (--data, --slug)
  generate <family> --data   Install a dataset, report per-row gate verdicts
  build --out <dir>          Render + gate + emit the static site (--emit-robots)
  check                      SEO lint + quality gates, in memory (--strict)
  serve [--out <dir>]        Preview the build locally (--port, --build)
  list [scope]               Inventory: all, posts, rows, hubs, authors, pages, drafts
  theme list|use|preview     Choose a template or compare Editorial, Studio and Guide
  campaign list|set|disable  Manage banners and promotions centrally
  optin list|set|disable     Manage end-of-post email forms
  leads list|export         Inspect local preview leads (CLI only)
  infographic <slug>        Generate blog, Pinterest and X assets (--data, --out)
  file get|import|export|list Manage author bios, pages, assets and template files
  config get|set|unset|import|export|validate  Manage site, growth and image settings
  post get|update <slug>     Read or update article metadata or --body-file
  page get|update <slug>     Read or update standalone page metadata or --body-file
  image list|set|disable     Manage inline image placements centrally
  directory <action>        Manage directories and entries (init/list/get/put/remove/import/export)
  cloudflare init           Prepare Cloudflare Workers Static Assets deployment
  redirects <action>        Manage and validate exact-path HTTP redirects
  strategy <action>         Plan topics, audit coverage, brief, links, report, performance
  compare <family>          Create a sourced comparison draft from selected listings
  ai-performance            Review Google AI Search impressions exports
  seo inspect               Check delivered pages, robots, canonicals and sitemaps
  sources check <family>    Check source availability and changes for review
  citations check           Ask ChatGPT search, Perplexity and Gemini your target questions; see who they cite
  search-console pull       Pull the blog's Search Console data and review it (needs Google credentials)
  indexnow init|submit      Tell Bing and other IndexNow engines which blog URLs changed after a deploy
  results                   One review list: what to write, refresh, keep current or reconsider
  autopilot init|ideas|run|status  Research topics from your data, then write, check, illustrate and publish posts
  brand capture|apply|compare  Match the blog to the site's colours, type, logo and voice

Every command supports --json for agents.
`;

type Runner = (positional: string[], flags: Flags, json: boolean) => Envelope | Promise<Envelope>;

const RUNNERS: Record<string, () => Promise<Runner>> = {
  add: () => import("./commands/add.js").then(module => module.runAdd),
  init: () => import("./commands/init.js").then(module => module.runInit),
  new: () => import("./commands/new.js").then(module => module.runNew),
  generate: () => import("./commands/generate.js").then(module => module.runGenerate),
  build: () => import("./commands/build.js").then(module => module.runBuild),
  check: () => import("./commands/check.js").then(module => module.runCheck),
  serve: () => import("./commands/serve.js").then(module => module.runServe),
  list: () => import("./commands/list.js").then(module => module.runList),
  theme: () => import("./commands/theme.js").then(module => module.runTheme),
  campaign: () => import("./commands/campaign.js").then(module => module.runCampaign),
  optin: () => import("./commands/optin.js").then(module => module.runOptin),
  leads: () => import("./commands/leads.js").then(module => module.runLeads),
  infographic: () => import("./commands/infographic.js").then(module => module.runInfographic),
  image: () => import("./commands/image.js").then(module => module.runImage),
  config: () => import("./commands/config.js").then(module => module.runConfig),
  file: () => import("./commands/file.js").then(module => module.runFile),
  post: () => import("./commands/post.js").then(module => module.runPost),
  page: () => import("./commands/post.js").then(module => module.runPage),
  strategy: () => import("./commands/strategy.js").then(module => module.runStrategy),
  directory: () => import("./commands/directory.js").then(module => module.runDirectory),
  cloudflare: () => import("./commands/cloudflare.js").then(module => module.runCloudflare),
  redirects: () => import("./commands/redirects.js").then(module => module.runRedirects),
  compare: () => import("./commands/compare.js").then(module => module.runCompare),
  "ai-performance": () => import("./commands/ai-performance.js").then(module => module.runAiPerformance),
  seo: () => import("./commands/seo.js").then(module => module.runSeo),
  sources: () => import("./commands/sources.js").then(module => module.runSources),
  citations: () => import("./commands/citations.js").then(module => module.runCitations),
  "search-console": () => import("./commands/search-console.js").then(module => module.runSearchConsole),
  indexnow: () => import("./commands/indexnow.js").then(module => module.runIndexNow),
  results: () => import("./commands/results.js").then(module => module.runResults),
  autopilot: () => import("./commands/autopilot.js").then(module => module.runAutopilotCommand),
  brand: () => import("./commands/brand.js").then(module => module.runBrand),
};

async function dispatch(command: string, positional: string[], flags: Flags, json: boolean): Promise<Envelope> {
  const load = Object.hasOwn(RUNNERS, command) ? RUNNERS[command] : undefined;
  if (!load) throw new UsageError(`unknown command "${command}".\n\n${HELP}`);
  return (await load())(positional, flags, json);
}

function isHelp(command: string, flags: Flags): boolean {
  return command === "" || command === "help" || command === "--help" || hasFlag(flags, "help");
}

function printHelp(json: boolean, topic = ""): void {
  const text = topic ? helpDocument(topic) : HELP;
  if (json) {
    process.stdout.write(`${JSON.stringify({ ok: true, command: "help", data: { topic, text, commands: Object.keys(RUNNERS), topics: Object.keys(HELP_TOPICS), exitCodes: { success: 0, failure: 1, usage: 2 } }, warnings: [], errors: [] })}\n`);
    return;
  }
  process.stdout.write(`${text.trimEnd()}\n`);
}

function emitFailure(command: string, json: boolean, code: string, message: string): void {
  if (json) {
    process.stdout.write(`${JSON.stringify({ ok: false, command, data: {}, warnings: [], errors: [{ code, message, path: "" }] })}\n`);
    return;
  }
  process.stderr.write(`blogdawg: ${message}\n`);
}

function reportFailure(command: string, json: boolean, error: Error): void {
  if (error instanceof UsageError) {
    emitFailure(command, json, "USAGE", error.message);
    process.exitCode = 2;
    return;
  }
  emitFailure(command, json, "ERROR", error.message);
  process.exitCode = 1;
}

async function runCommand(command: string, positional: string[], flags: Flags, json: boolean): Promise<void> {
  try {
    const out = await dispatch(command, positional, flags, json);
    if (json) process.stdout.write(`${JSON.stringify(out)}\n`);
    if (!out.ok) process.exitCode = 1;
  } catch (error) {
    reportFailure(command, json, error instanceof Error ? error : new Error(String(error)));
  }
}

async function main(): Promise<void> {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const json = hasFlag(flags, "json");
  const command = first(positional, "");
  if (isHelp(command, flags)) {
    const topic = command === "help" ? positional[1] ?? "" : Object.hasOwn(HELP_TOPICS, command) ? command : "";
    try { printHelp(json, topic); }
    catch (error) { reportFailure("help", json, error instanceof Error ? error : new Error(String(error))); }
    return;
  }
  await runCommand(command, positional.slice(1), flags, json);
}

void main().catch(error => {
  const json = process.argv.includes("--json") || process.argv.includes("--json=true");
  reportFailure("parse", json, error instanceof Error ? error : new Error(String(error)));
});
