import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { loadConfig } from "../core/config.js";
import { renderAll } from "../core/build.js";
import { extraPaths } from "../core/emit.js";
import { loadSite, type Site } from "../core/site.js";
import { analyzeStrategyLinks } from "../core/strategy-links.js";
import { renderStrategyReport } from "../core/strategy-report.js";
import { analyzeSearchPerformance, type SearchPerformanceInput, type SearchType } from "../core/search-performance.js";
import { searchPerformanceLines } from "../core/search-performance-display.js";
import { auditStrategy, emptyStrategyTopic, readStrategy, seedStrategy, strategyBrief, validateStrategy, type StrategyPlan } from "../core/strategy.js";
import { atomicReplaceFile } from "./config.js";
import { envelope, hasFlag, requireFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

const PRACTICAL = ["query", "intent", "hub", "post", "format", "audience", "angle", "questions", "evidence", "sources", "resource"];
function jsonObject(text: string): Record<string, unknown> {
  if (Buffer.byteLength(text) > 2 * 1024 * 1024) throw new UsageError("Strategy JSON exceeds 2 MiB.");
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new UsageError("Strategy input must be valid JSON."); }
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new UsageError("Strategy input must be a JSON object.");
  return value as Record<string, unknown>;
}
const PLAN_BYTES = 2 * 1024 * 1024;
export const STRATEGY_ARTIFACT_BYTES = 64 * 1024 * 1024;
function boundedText(file: string, maximum: number, label: string): string {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new UsageError(`${label} must be a regular local file, not a symlink.`);
  const descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = fstatSync(descriptor);
    if (!opened.isFile()) throw new UsageError(`${label} must be a regular file.`);
    if (opened.size > maximum) throw new UsageError(`${label} exceeds ${maximum / (1024 * 1024)} MiB.`);
    const chunks: Buffer[] = []; let bytes = 0;
    for (;;) {
      const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, maximum - bytes + 1));
      const count = readSync(descriptor, chunk, 0, chunk.length, null);
      if (count === 0) break;
      bytes += count;
      if (bytes > maximum) throw new UsageError(`${label} exceeds ${maximum / (1024 * 1024)} MiB.`);
      chunks.push(chunk.subarray(0, count));
    }
    try { return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, bytes)); }
    catch { throw new UsageError(`${label} must be valid UTF-8.`); }
  } finally { closeSync(descriptor); }
}
function inputFile(file: string): string { return boundedText(file, PLAN_BYTES, "Strategy input"); }

function planPath(root: string): string {
  const path = join(realpathSync(root), "strategy.json");
  try { const stat = lstatSync(path); if (!stat.isFile() || stat.isSymbolicLink()) throw new UsageError("strategy.json must be a regular file, not a symlink."); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  return path;
}
function save(root: string, site: Site, candidate: StrategyPlan, replace: boolean, dryRun: boolean, creating: boolean, snapshot?: { original: string | undefined }): void {
  const valid = validateStrategy(candidate, site, { allowStaleReferences: !creating }), path = planPath(root), present = existsSync(path);
  if (creating && present && !replace) throw new UsageError("strategy.json already exists. Pass --replace to explicitly replace it.");
  const original = snapshot ? snapshot.original : present ? inputFile(path) : undefined;
  const serialized = `${JSON.stringify(valid, null, 2)}\n`;
  if (Buffer.byteLength(serialized) > 2 * 1024 * 1024) throw new UsageError("Saved strategy plan would exceed 2 MiB; split or reduce the plan before saving.");
  if (!dryRun) atomicReplaceFile(path, serialized, original);
}
function parsedList(value: string, name: string): unknown {
  let result: unknown;
  try { result = JSON.parse(value); } catch { throw new UsageError(`--${name} must be a JSON array of strings.`); }
  if (!Array.isArray(result)) throw new UsageError(`--${name} must be a JSON array of strings.`);
  return result;
}
function checkFlags(action: string, positional: string[], flags: Flags): void {
  const map: Record<string, string[]> = {
    init: ["replace", "dry-run"], import: ["file", "replace", "dry-run"], set: ["data", "file", "dry-run", ...PRACTICAL],
    get: [], list: [], audit: ["strict"], brief: ["out", "replace", "dry-run"], links: [], report: ["out", "replace", "dry-run"],
    performance: ["file", "previous-file", "current-start", "current-end", "previous-start", "previous-end", "search-type", "previous-search-type"],
  };
  const fields = map[action]; if (!fields) throw new UsageError("strategy supports init, import, set, get, list, audit, brief, links, report, performance.");
  const permitted = new Set(["root", "json", ...fields]);
  for (const key of [...flags.values.keys(), ...flags.bools]) if (!permitted.has(key)) throw new UsageError(`Unsupported strategy ${action} flag --${key}.`);
  const booleans = new Set(["json", "dry-run", "replace", "strict"]);
  for (const key of flags.bools) if (!booleans.has(key)) throw new UsageError(`--${key} needs a value.`);
  for (const key of flags.values.keys()) if (booleans.has(key)) throw new UsageError(`--${key} is a boolean flag without a value.`);
  const maximum = ["set", "get", "brief"].includes(action) ? 2 : 1;
  if (positional.length > maximum) throw new UsageError(`Too many positional arguments for strategy ${action}.`);
}
function publicOutputMarkers(root: string, basePath: string): boolean {
  const prefixes = [root, join(root, basePath.replace(/^\//, ""))];
  return prefixes.some((prefix) => existsSync(join(prefix, "blog.css")) && ["sitemap.xml", "feed.xml", "atom.xml"].some((file) => existsSync(join(prefix, file))));
}
interface ArtifactLocation { directories: Set<string>; fileIdentity: string | null }
function identity(stat: { dev: bigint; ino: bigint }): string { return `${stat.dev}:${stat.ino}`; }
function artifactLocation(file: string): ArtifactLocation {
  const directories = new Set<string>();
  let cursor = dirname(file);
  for (;;) {
    let stat;
    try { stat = statSync(cursor, { bigint: true }); } catch { throw new UsageError("Cannot establish private output safety: output ancestry is unreadable."); }
    if (!stat.isDirectory()) throw new UsageError("Private output parent must be a directory.");
    directories.add(identity(stat));
    const parent = dirname(cursor); if (parent === cursor) break; cursor = parent;
  }
  let fileIdentity: string | null = null;
  try {
    const stat = lstatSync(file, { bigint: true });
    if (!stat.isFile() || stat.isSymbolicLink()) throw new UsageError("Private output must be a regular file, not a symlink.");
    fileIdentity = identity(stat);
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  return { directories, fileIdentity };
}

function outsideStaticAliases(root: string, candidate: string, location: ArtifactLocation): void {
  const assets = join(realpathSync(root), "static");
  try { lstatSync(assets); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw new UsageError("Cannot establish private output safety: static assets are unreadable."); }
  let visited = 0;
  const inspected = new Set<string>();
  function visit(path: string, ancestors: Set<string>, depth: number): void {
    if (++visited > 25000 || depth > 128) throw new UsageError("Cannot establish private output safety: static asset traversal exceeds its safety bound.");
    let real: string, stat;
    try { real = realpathSync(path); stat = statSync(path, { bigint: true }); }
    catch { throw new UsageError("Cannot establish private output safety: static assets contain a broken or unreadable alias."); }
    if (depth === 0 && !stat.isDirectory()) throw new UsageError("Cannot establish private output safety: static assets must be a directory.");
    if (stat.isDirectory()) {
      if (candidate === real || candidate.startsWith(`${real}${sep}`) || location.directories.has(identity(stat))) throw new UsageError("Private strategy output is reachable through publishable static assets or their directory aliases.");
      const directoryIdentity = identity(stat);
      if (ancestors.has(directoryIdentity)) throw new UsageError("Cannot establish private output safety: static assets contain a directory alias cycle.");
      if (inspected.has(directoryIdentity)) return;
      inspected.add(directoryIdentity);
      const next = new Set(ancestors); next.add(directoryIdentity);
      let names: string[];
      try { names = readdirSync(path); } catch { throw new UsageError("Cannot establish private output safety: static asset directory is unreadable."); }
      for (const name of names) visit(join(path, name), next, depth + 1);
    } else if (stat.isFile()) {
      if (candidate === real || location.fileIdentity === identity(stat)) throw new UsageError("Private strategy output is reachable through a publishable static asset file alias.");
    } else throw new UsageError("Cannot establish private output safety: static assets include an unsupported filesystem entry.");
  }
  visit(assets, new Set(), 0);
}
export function writePrivateStrategyArtifact(root: string, site: Site, output: string, contents: string, replace = false, dryRun = false): string {
  if (Buffer.byteLength(contents) > STRATEGY_ARTIFACT_BYTES) throw new UsageError("Strategy artifact output exceeds 64 MiB; shorten the report or brief before exporting.");
  if (!output.trim() || output === "-") throw new UsageError("Choose an explicit private output file.");
  const file = resolve(output), realRoot = realpathSync(root);
  if (file === resolve(root) || file.startsWith(`${resolve(root)}${sep}`)) throw new UsageError("Strategy artifacts must be outside the blog root and its publishable assets.");
  const parts = file.split(sep).filter(Boolean); let cursor: string = sep;
  for (let at = 0; at < parts.length; at += 1) {
    cursor = join(cursor, parts[at]!);
    let stat;
    try { stat = lstatSync(cursor); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    if (stat.isSymbolicLink() && cursor !== "/tmp" && cursor !== "/var") throw new UsageError("Private strategy output must not traverse symlinks.");
    if (stat.isDirectory() && publicOutputMarkers(cursor, site.config.basePath)) throw new UsageError("Strategy output points inside an existing publishing output directory.");
    if (at < parts.length - 1 && !stat.isDirectory() && !stat.isSymbolicLink()) throw new UsageError("Private output parent must be a directory.");
    if (at === parts.length - 1 && !stat.isFile()) throw new UsageError("Private output must be a regular file.");
  }
  if (!existsSync(dirname(file))) throw new UsageError("Create the private output directory before exporting a strategy artifact.");
  const realFile = join(realpathSync(dirname(file)), basename(file));
  if (realFile === realRoot || realFile.startsWith(`${realRoot}${sep}`)) throw new UsageError("Private strategy output resolves inside the blog root.");
  const verifyLocation = (): void => {
    const location = artifactLocation(file);
    if (location.directories.has(identity(statSync(realRoot, { bigint: true })))) throw new UsageError("Private strategy output is inside the blog root (filesystem directory identity).");
    outsideStaticAliases(root, realFile, location);
  };
  verifyLocation();
  const original = existsSync(file) ? boundedText(file, STRATEGY_ARTIFACT_BYTES, "Strategy artifact") : undefined;
  if (original !== undefined && !replace) throw new UsageError("Private output already exists. Pass --replace to explicitly replace it.");
  if (!dryRun) {
    verifyLocation();
    atomicReplaceFile(file, contents, original);
  }
  return file;
}
function performance(root: string, flags: Flags, json: boolean): Envelope {
  const config = loadConfig(root), input: SearchPerformanceInput = { file: requireFlag(flags, "file", "strategy performance"), origin: config.origin, basePath: config.basePath };
  const strings = [["previous-file", "previousFile"], ["current-start", "currentStart"], ["current-end", "currentEnd"], ["previous-start", "previousStart"], ["previous-end", "previousEnd"]] as const;
  for (const [key, property] of strings) { const value = flags.values.get(key); if (value !== undefined) input[property] = value; }
  for (const [key, property] of [["search-type", "searchType"], ["previous-search-type", "previousSearchType"]] as const) {
    const value = flags.values.get(key); if (value === undefined) continue;
    if (!["web", "image", "video", "news", "discover"].includes(value)) throw new UsageError(`--${key} is web, image, video, news or discover.`);
    input[property] = value as SearchType;
  }
  const analysis = analyzeSearchPerformance(input), out = envelope("strategy performance"); out.data = { ...analysis }; out.warnings = analysis.warnings;
  for (const line of searchPerformanceLines(analysis)) say(json, line);
  return out;
}
export function runStrategy(positional: string[], flags: Flags, json: boolean): Envelope {
  const action = positional[0] ?? "list", root = resolve(resolveRoot(flags)), dryRun = hasFlag(flags, "dry-run"), replace = hasFlag(flags, "replace"), out = envelope(`strategy ${action}`);
  checkFlags(action, positional, flags);
  if (action === "performance") return performance(root, flags, json);
  const site = loadSite(root);
  if (action === "init" || action === "import") {
    const plan = action === "init" ? seedStrategy(site) : validateStrategy(jsonObject(inputFile(requireFlag(flags, "file", "strategy import"))), site);
    save(root, site, plan, replace, dryRun, true);
    out.data = { file: "strategy.json", topics: plan.topics.length, dryRun, queryDemandVerified: false };
    say(json, `${dryRun ? "Validated dry run" : "Saved"} strategy.json (${plan.topics.length} topics). Queries, angles and evidence require deliberate research; existing titles were not treated as verified queries.`);
    return out;
  }
  if (action === "set") {
    const id = positional[1]; if (!id) throw new UsageError("strategy set needs a topic id.");
    const path = planPath(root), original = existsSync(path) ? inputFile(path) : undefined;
    const plan = original === undefined ? { version: 1 as const, topics: [] } : validateStrategy(jsonObject(original), site, { allowStaleReferences: true });
    const hasData = flags.values.has("data"), hasFile = flags.values.has("file"), hasFields = PRACTICAL.some((field) => flags.values.has(field));
    if (Number(hasData) + Number(hasFile) + Number(hasFields) !== 1) throw new UsageError("strategy set needs exactly one of --data <JSON object>, --file <topic.json>, or practical field flags.");
    const patch: Record<string, unknown> = hasData ? jsonObject(requireFlag(flags, "data", "strategy set")) : hasFile ? jsonObject(inputFile(requireFlag(flags, "file", "strategy set"))) : {};
    if (patch.id !== undefined && patch.id !== id) throw new UsageError("Topic JSON id must match the strategy set id.");
    if (hasFields) for (const field of PRACTICAL) { const value = flags.values.get(field); if (value !== undefined) patch[field] = ["questions", "evidence", "sources"].includes(field) ? parsedList(value, field) : value; }
    const topic = { ...(plan.topics.find((entry) => entry.id === id) ?? emptyStrategyTopic(id)), ...patch, id };

    validateStrategy({ version: 1, topics: [{ ...emptyStrategyTopic(id), hub: Object.hasOwn(patch, "hub") ? patch.hub : "", post: Object.hasOwn(patch, "post") ? patch.post : "" }] }, site);
    const next = validateStrategy({ version: 1, topics: [...plan.topics.filter((entry) => entry.id !== id), topic] }, site, { allowStaleReferences: true });
    save(root, site, next, true, dryRun, false, { original });
    out.data = { file: "strategy.json", topic: next.topics.find((entry) => entry.id === id), dryRun }; say(json, `${dryRun ? "Validated dry run for" : "Saved"} strategy topic ${id}. No article or provider was changed.`); return out;
  }
  const plan = readStrategy(root, site);
  if (action === "get" || action === "list") {
    const id = positional[1], topic = id ? plan.topics.find((entry) => entry.id === id) : undefined;
    if (id && !topic) throw new UsageError("Strategy topic does not exist.");
    out.data = action === "get" ? id ? { topic } : { plan } : { topics: plan.topics, count: plan.topics.length };
    if (action === "get") say(json, JSON.stringify(id ? topic : plan, null, 2));
    else for (const entry of plan.topics) say(json, `${entry.id} · ${entry.query || "query not supplied"} · ${entry.intent || "intent not supplied"} · ${entry.post || "planned article"}`);
    return out;
  }
  const preflightOutput = flags.values.get("out");
  if (["report", "brief"].includes(action) && preflightOutput) writePrivateStrategyArtifact(root, site, preflightOutput, "", replace, true);
  const rendered = renderAll(site, extraPaths(site)), audit = auditStrategy(site, plan, rendered), links = analyzeStrategyLinks(site, rendered, plan.topics);
  if (action === "links") {
    out.data = { ...links };
    say(json, `${links.suggestions.length} paragraph-supported link suggestions across ${links.coverage.length} retained articles.`);
    for (const link of links.suggestions) {
      say(json, `${link.from} → ${link.to}: ${link.suggestedAnchor} — ${link.reason}`);
      say(json, `  Source excerpt: ${link.excerpt}`);
      say(json, `  Shared terms: ${link.sharedTerms.join(", ")}`);
    }
    for (const limit of links.limitations) say(json, `Limit: ${limit}`); return out;
  }
  if (action === "audit") {
    const planningComplete = audit.topics.length > 0 && audit.topics.every((topic) => topic.missing.length === 0)
      && audit.overlaps.length === 0 && audit.unmappedPosts.length === 0 && audit.hubs.every((hub) => hub.topics > 0)
      && !audit.findings.some((finding) => ["HUB-MISMATCH", "STALE-HUB", "STALE-ARTICLE"].includes(finding.code));
    out.data = { ...audit, links, planningComplete, planningMeaning: "Local input and topic-map completeness only; evidence verification, article completion, deployment, indexing and search outcomes are not certified." };
    if (hasFlag(flags, "strict") && audit.findings.length) out.ok = false;
    for (const topic of audit.topics) say(json, `${topic.state.padEnd(9)} ${topic.id} → ${topic.post || "not mapped"}${topic.missing.length ? ` · missing ${topic.missing.join(", ")}` : ""}`);
    for (const item of audit.nextSteps) say(json, `P${item.priority} ${item.code}: ${item.message} ${item.action}`);
    for (const limit of audit.limitations) say(json, `Limit: ${limit}`); return out;
  }
  const id = positional[1];
  if (action === "brief" && !id) throw new UsageError("strategy brief needs a topic id.");
  const contents = action === "report" ? renderStrategyReport(site, plan, audit, links) : strategyBrief(site, plan, id!, audit);
  const output = flags.values.get("out");
  if (action === "report" && !output) throw new UsageError("strategy report needs --out <private-file.html> outside the blog root.");
  if (!output) {
    if (replace || dryRun) throw new UsageError("--replace/--dry-run for a brief require --out.");
    out.data = { topic: id, markdown: contents }; say(json, contents); return out;
  }
  const file = writePrivateStrategyArtifact(root, site, output, contents, replace, dryRun);
  out.data = { ...(id ? { topic: id } : {}), file, dryRun, privateArtifact: true };
  say(json, `${dryRun ? "Validated dry run for" : "Wrote private"} ${action} ${file}. No publication, subscription or source content changed.`); return out;
}
