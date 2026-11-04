import { DIRECTORY_IMPORT_PLAN_BYTES, planDirectoryImport, verifyDirectoryImportPlan, type DirectoryConflictPolicy } from "../core/directory-import.js";
import { auditDirectory } from "../core/directory-audit.js";
import { directoryRoutePlan } from "../core/directory-routes.js";
import { loadSite } from "../core/site.js";
import { renderAll } from "../core/build.js";
import { extraPaths } from "../core/emit.js";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadConfig } from "../core/config.js";
import { DIRECTORY_DATASET_BYTES, directoryConfig, directorySource, loadDirectory, parseDirectoryJson, validateDirectoryRows, type DirectorySource } from "../core/directory-data.js";
import { readConfigText, safeOutputFile } from "../core/files.js";
import type { BlogConfig, DataRecord, DirectoryConfig } from "../core/types.js";
import { atomicReplaceFile } from "./config.js";
import { commandFlags } from "./io.js";
import { envelope, flag, hasFlag, requireFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

function input(path: string, maximum = 2 * 1024 * 1024): string {
  const value = readConfigText(resolve(path), maximum);
  if (value === undefined) throw new UsageError(`Input file does not exist: ${path}`);
  return value;
}
function jsonText(value: unknown): string { return `${JSON.stringify(value, null, 2)}\n`; }
function familyName(value: string | undefined): string {
  if (!value || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value) || value.length > 120) throw new UsageError("Directory family must be a descriptive lowercase slug.");
  return value;
}
function usage(action: string, positional: string[], minimum: number, maximum = minimum): void {
  if (positional.length < minimum || positional.length > maximum) throw new UsageError(`Invalid arguments for directory ${action}; run blogdawg help directory.`);
}
function validateConfig(text: string): BlogConfig {
  const scratch = mkdtempSync(join(tmpdir(), "blogdawg-directory-config-"));
  try { writeFileSync(join(scratch, "blog.config.json"), text, { mode: 0o600 }); return loadConfig(scratch); }
  finally { rmSync(scratch, { recursive: true, force: true }); }
}
function initialize(root: string, family: string, flags: Flags, out: Envelope): DirectoryConfig {
  const source = join(root, "blog.config.json"), original = input(source), raw: Record<string, unknown> = JSON.parse(original);
  const config = loadConfig(root);
  if (config.families.some(entry => entry.name === family) || config.directories?.some(entry => entry.family === family)) throw new UsageError(`Family ${family} already exists; use config set to edit directory metadata.`);
  for (const suffix of ["json", "csv"]) if (existsSync(join(root, "content", "data", `${family}.${suffix}`))) throw new UsageError(`A dataset for ${family} already exists. Choose another name or move it before initializing.`);
  if (existsSync(join(root, "content", "generated", family))) throw new UsageError(`Generated content for ${family} already exists. Choose another name or move it before initializing.`);
  const categories: unknown = flags.values.has("categories") ? JSON.parse(input(requireFlag(flags, "categories", "directory init"))) : [];
  const pageSize = Number(flag(flags, "page-size", "24"));
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 48) throw new UsageError("--page-size must be an integer from 1 to 48.");
  const alphabetical = flag(flags, "alphabetical", "true");
  if (!["true", "false"].includes(alphabetical)) throw new UsageError("--alphabetical must be true or false.");
  const labels = flags.values.has("item-label") || flags.values.has("items-label") ? { singular: flag(flags, "item-label", "listing"), plural: flag(flags, "items-label", "listings") } : undefined;
  const directory = { family, title: requireFlag(flags, "title", "directory init"), description: requireFlag(flags, "description", "directory init"), categories, pageSize, alphabetical: alphabetical === "true", ...(labels ? { labels } : {}), ...(flags.values.has("search") ? { search: flag(flags, "search") } : {}) };
  raw.families = [...(Array.isArray(raw.families) ? raw.families : []), { name: family, urlPattern: `${family}/{slug}`, template: "family-directory.html", titleCompose: "{title}", descriptionCompose: "{description}", minimums: { minWords: 80, minExamples: 0, uniqueDataRatio: 0 } }];
  raw.directories = [...(Array.isArray(raw.directories) ? raw.directories : []), directory];
  const candidate = jsonText(raw), validated = directoryConfig(validateConfig(candidate), family);
  if (!hasFlag(flags, "dry-run")) atomicReplaceFile(source, candidate, original);
  out.data = { action: "init", directory: validated, source, dryRun: hasFlag(flags, "dry-run"), rebuildRequired: !hasFlag(flags, "dry-run"), publicationCondition: "Browse routes require at least one entry retained by publishing gates; empty and draft-only directories do not emit public routes." };
  return validated;
}
function save(source: DirectorySource, entries: DataRecord[], config: BlogConfig, flags: Flags, action: string, out: Envelope): void {
  const validated = validateDirectoryRows(config, source.directory.family, entries);
  const serialized = jsonText(validated);
  if (Buffer.byteLength(serialized) > DIRECTORY_DATASET_BYTES) throw new UsageError("Directory dataset exceeds 50 MiB.");
  if (!hasFlag(flags, "dry-run")) atomicReplaceFile(source.source, serialized, source.original);
  out.data = { action, directory: source.directory, source: source.source, entries: validated, count: validated.length, dryRun: hasFlag(flags, "dry-run"), rebuildRequired: !hasFlag(flags, "dry-run") };
}

function mergeImport(root: string, family: string, flags: Flags, out: Envelope, json: boolean): Envelope {
  if (hasFlag(flags, "replace")) throw new UsageError("Merge imports do not use --replace; choose --on-conflict explicitly.");
  const apply = flags.values.has("apply-plan");
  if (apply && ["from", "on-conflict", "plan-out"].some(key => flags.values.has(key))) throw new UsageError("--apply-plan cannot be combined with --from, --on-conflict, or --plan-out.");
  const configPath = join(root, "blog.config.json"), configSource = input(configPath), config = validateConfig(configSource);
  const source = loadDirectory(root, config, family);
  let result;
  if (apply) result = verifyDirectoryImportPlan(config, source, configSource, input(requireFlag(flags, "apply-plan", "directory import"), DIRECTORY_IMPORT_PLAN_BYTES));
  else {
    const file = requireFlag(flags, "from", "directory import"), contents = input(file, DIRECTORY_DATASET_BYTES);
    let raw: unknown; try { raw = JSON.parse(contents); } catch { throw new UsageError("Merge import input must be valid JSON."); }
    if (!Array.isArray(raw)) throw new UsageError("Merge import needs a JSON array of full or partial items, each with a slug.");
    result = planDirectoryImport(config, source, configSource, parseDirectoryJson(contents, file), flag(flags, "on-conflict", "error") as DirectoryConflictPolicy);
  }
  const { plan, entries } = result, planOut = flags.values.has("plan-out") ? safeOutputFile(resolve(requireFlag(flags, "plan-out", "directory import"))) : "";
  const dryRun = hasFlag(flags, "dry-run") || planOut !== "";
  if (planOut) {
    if (existsSync(planOut)) throw new UsageError("Plan destination must be a new file; existing files are not overwritten.");
    const serialized = jsonText(plan);
    if (Buffer.byteLength(serialized) > DIRECTORY_IMPORT_PLAN_BYTES) throw new UsageError("Import plan exceeds 128 MiB; review the import in smaller batches.");
    atomicReplaceFile(planOut, serialized, undefined);
  }
  const changed = plan.counts.creates + plan.counts.updates > 0, applied = !dryRun && !plan.blocked && changed;
  if (applied) {
    if (input(configPath) !== configSource) throw new UsageError("Site configuration changed during import; generate and review a new plan.");
    atomicReplaceFile(source.source, jsonText(entries), source.original);
  }
  out.ok = !plan.blocked; out.warnings = plan.warnings;
  if (plan.blocked) out.errors = plan.items.filter(item => item.action === "conflict").map(item => ({ code: "DIRECTORY_IMPORT_CONFLICT", path: `${family}/${item.slug}`, message: item.conflicts.map(conflict => conflict.message).join(" ") }));
  out.data = { action: "import", mode: "merge", directory: source.directory, source: source.source, plan, dryRun, applied, rebuildRequired: applied, ...(planOut ? { planOut } : {}) };
  say(json, `${plan.blocked ? "Blocked" : dryRun ? "Planned" : applied ? "Applied" : "No changes"}: ${plan.counts.creates} creates, ${plan.counts.updates} updates, ${plan.counts.unchanged} unchanged, ${plan.counts.skipped} skipped, ${plan.counts.conflicts} conflicts.`);
  if (planOut) say(json, `Review ${planOut}, then use directory import ${family} --apply-plan <file>.`);
  return out;
}

export function runDirectory(positional: string[], flags: Flags, json: boolean): Envelope {
  const action = positional[0] ?? "list", root = resolve(resolveRoot(flags)), out = envelope("directory");
  const scalar = action === "init" ? ["title", "description", "categories", "page-size", "item-label", "items-label", "search", "alphabetical"] : action === "import" ? ["from", "mode", "on-conflict", "plan-out", "apply-plan"] : action === "put" ? ["from"] : action === "export" ? ["out"] : action === "audit" ? ["stale-days"] : [];
  const toggle = ["init", "put", "remove", "import", "export"].includes(action) ? ["dry-run", ...(action === "put" || action === "import" ? ["replace"] : [])] : [];
  commandFlags(flags, `directory ${action}`, scalar, toggle);
  if (!["init", "list", "get", "put", "remove", "import", "export", "audit", "routes"].includes(action)) throw new UsageError("directory supports init, list, get, put, remove, import, export, audit, and routes.");
  usage(action, positional, action === "list" ? 0 : action === "remove" ? 3 : 2, action === "get" || action === "put" ? 3 : action === "list" ? 2 : action === "remove" ? 3 : 2);
  if (action === "init") {
    const directory = initialize(root, familyName(positional[1]), flags, out);
    say(json, `${hasFlag(flags, "dry-run") ? "Would create" : "Created"} directory ${directory.family}. Add publishable items with directory put and rebuild; empty and draft-only directories have no public browse routes.`);
    return out;
  }
  if (action === "import") {
    const mode = flag(flags, "mode", flags.values.has("apply-plan") ? "merge" : "replace");
    if (mode !== "merge" && mode !== "replace") throw new UsageError("--mode must be merge or replace.");
    if (mode === "merge") return mergeImport(root, familyName(positional[1]), flags, out, json);
    if (["on-conflict", "plan-out", "apply-plan"].some(key => flags.values.has(key))) throw new UsageError("--on-conflict, --plan-out, and --apply-plan require merge mode.");
  }
  const config = loadConfig(root);
  if (action === "list") {
    const selected = positional[1] ? [directoryConfig(config, familyName(positional[1]))] : config.directories ?? [];
    out.data = { directories: selected.map(directory => {
      const source = loadDirectory(root, config, directory.family);
      return { ...directory, source: source.source, entries: source.entries.length, published: source.entries.filter(entry => entry.draft !== "true" && entry.noindex !== "true").length };
    }) };
    say(json, JSON.stringify(out.data.directories, null, 2)); return out;
  }
  const family = familyName(positional[1]);
  if (action === "routes") {
    const site = loadSite(root), directory = directoryConfig(site.config, family), rendered = renderAll(site, extraPaths(site));
    const routes = directoryRoutePlan(site.config, directory, rendered.kept.rows).filter(route => rendered.pages.has(route.path));
    out.data = { family, routes, served: routes.length, indexable: routes.filter(route => route.index).length, noindex: routes.filter(route => !route.index).length, localPlan: true };
    out.errors.push(...rendered.report.errors); out.ok = out.errors.length === 0;
    say(json, `${family}: ${routes.length} served browse routes · ${out.data.indexable} indexable · ${out.data.noindex} noindex. Local plan; not proof of indexing.`);
    for (const route of routes) {
      say(json, `${route.index ? "index" : "noindex"} ${route.path} · ${route.count} listings · ${route.reason}`);
      for (const finding of route.findings) say(json, `  Review: ${finding.message}${finding.relatedPath ? ` ${finding.relatedPath}` : ""}`);
    }
    return out;
  }
  const source: DirectorySource = action === "import" ? { ...directorySource(root, config, family), entries: [] } : loadDirectory(root, config, family);
  if (action === "audit") {
    const staleDays = Number(flag(flags, "stale-days", "90"));
    if (!Number.isInteger(staleDays) || staleDays < 1 || staleDays > 3650) throw new UsageError("--stale-days must be an integer from 1 to 3650.");
    out.data = { directory: source.directory, source: source.source, staleDays, ...auditDirectory(source.entries, staleDays) };
    say(json, JSON.stringify(out.data, null, 2)); return out;
  }
  if (action === "get") {
    const entry = positional[2] ? source.entries.find(item => item.slug === positional[2]) : undefined;
    if (positional[2] && !entry) throw new UsageError(`Directory item ${positional[2]} does not exist.`);
    out.data = { directory: source.directory, source: source.source, ...(entry ? { entry } : { entries: source.entries }) };
    say(json, JSON.stringify(out.data, null, 2)); return out;
  }
  if (action === "export") {
    const output = safeOutputFile(resolve(requireFlag(flags, "out", "directory export")));
    if (existsSync(output)) throw new UsageError("Export destination must be a new file; existing files are not overwritten.");
    if (!hasFlag(flags, "dry-run")) atomicReplaceFile(output, jsonText(source.entries), undefined);
    out.data = { action, directory: source.directory, source: source.source, out: output, count: source.entries.length, dryRun: hasFlag(flags, "dry-run") };
  } else if (action === "remove") {
    const entry = source.entries.find(item => item.slug === positional[2]);
    if (!entry) throw new UsageError(`Directory item ${positional[2]} does not exist.`);
    save(source, source.entries.filter(item => item !== entry), config, flags, action, out);
  } else {
    const file = requireFlag(flags, "from", `directory ${action}`), contents = input(file, action === "import" ? DIRECTORY_DATASET_BYTES : 2 * 1024 * 1024), raw: unknown = JSON.parse(contents);
    if (action === "put" && (raw === null || typeof raw !== "object" || Array.isArray(raw))) throw new UsageError("directory put needs one item object; use directory import for a full array.");
    if (action === "import" && !Array.isArray(raw)) throw new UsageError("directory import needs a full JSON array of items.");
    const entries = parseDirectoryJson(contents, file);
    if (action === "import") {
      if (source.original !== undefined && !hasFlag(flags, "replace")) throw new UsageError("Directory dataset already exists; use --replace to replace the full collection.");
      save(source, entries, config, flags, action, out);
    } else {
      const entry = entries[0]!;
      if (positional[2] && entry.slug !== positional[2]) throw new UsageError("The requested item slug must match the input object's slug.");
      const at = source.entries.findIndex(item => item.slug === entry.slug);
      if (at !== -1 && !hasFlag(flags, "replace")) throw new UsageError("Directory item already exists; use --replace to replace the complete item.");
      const updated = [...source.entries];
      if (at === -1) updated.push(entry); else updated[at] = entry;
      save(source, updated, config, flags, action, out);
    }
  }
  say(json, `${hasFlag(flags, "dry-run") ? "Validated dry run" : "Completed"}: directory ${action} ${source.directory.family}.`);
  return out;
}
