import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadConfig } from "../core/config.js";
import { readConfigText, safeOutputFile } from "../core/files.js";
import { checkRedirectOutput, loadRedirects, validateRedirects, type RedirectRule } from "../core/redirects.js";
import { atomicReplaceFile } from "./config.js";
import { commandFlags } from "./io.js";
import { envelope, flag, hasFlag, requireFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

function readJson(file: string): unknown {
  const text = readConfigText(resolve(file));
  if (text === undefined) throw new UsageError(`Input file does not exist: ${file}`);
  try { return JSON.parse(text); } catch { throw new UsageError("Redirect input must contain valid JSON."); }
}
const serialize = (rules: RedirectRule[]): string => `${JSON.stringify(rules, null, 2)}\n`;

export function runRedirects(positional: string[], flags: Flags, json: boolean): Envelope {
  const action = positional[0] ?? "list", mutating = ["put", "remove", "import", "export"].includes(action);
  const values = action === "put" ? ["target", "status", "out"] : action === "import" ? ["from", "out"] : ["check", "export"].includes(action) ? ["out"] : [];
  commandFlags(flags, `redirects ${action}`, values, mutating ? ["dry-run", ...(["put", "import"].includes(action) ? ["replace"] : [])] : []);
  if (!["list", "get", "put", "remove", "import", "export", "check"].includes(action)) throw new UsageError("redirects supports list, get, put, remove, import, export and check.");
  const length = ["get", "put", "remove"].includes(action) ? 2 : 1;
  if (positional.length !== length && !(action === "list" && !positional.length)) throw new UsageError(`Invalid arguments for redirects ${action}.`);
  const root = resolve(resolveRoot(flags)), config = loadConfig(root), source = join(root, "redirects.json"), original = readConfigText(source), out = envelope("redirects"), dryRun = hasFlag(flags, "dry-run");
  let rules = action === "import" ? [] : loadRedirects(root);
  if (action === "get") {
    const rule = rules.find(rule => rule.source === positional[1]);
    if (!rule) throw new UsageError("Redirect source does not exist.");
    out.data = { source, rule }; say(json, JSON.stringify(rule, null, 2)); return out;
  }
  if (action === "put") {
    const rule = validateRedirects([{ source: positional[1], target: requireFlag(flags, "target", "redirects put"), status: Number(flag(flags, "status", "301")) }])[0]!;
    if (rules.some(existing => existing.source === rule.source) && !hasFlag(flags, "replace")) throw new UsageError("Redirect source exists; use --replace to replace it.");
    rules = validateRedirects([...rules.filter(existing => existing.source !== rule.source), rule]);
  } else if (action === "remove") {
    if (!rules.some(rule => rule.source === positional[1])) throw new UsageError("Redirect source does not exist.");
    rules = rules.filter(rule => rule.source !== positional[1]);
  } else if (action === "import") {
    if (original !== undefined && !hasFlag(flags, "replace")) throw new UsageError("redirects.json exists; use --replace to replace the map.");
    rules = validateRedirects(readJson(requireFlag(flags, "from", "redirects import")));
  }
  const output = flag(flags, "out");
  if (action === "check" && !output) throw new UsageError("redirects check requires --out <built-site> to verify targets and collisions.");
  if (output && action !== "export") checkRedirectOutput(rules, resolve(output), config.trailingSlash);
  if (action === "export") {
    const file = safeOutputFile(resolve(requireFlag(flags, "out", "redirects export")));
    if (existsSync(file)) throw new UsageError("Redirect export must use a new file.");
    if (!dryRun) atomicReplaceFile(file, serialize(rules), undefined);
  } else if (mutating && !dryRun) atomicReplaceFile(source, serialize(rules), original);
  out.data = { action, source, rules, count: rules.length, dryRun, targetsChecked: Boolean(output) && action !== "export", ...(output ? { out: resolve(output) } : {}) };
  if (mutating && !output) out.warnings.push("Targets and output collisions are checked during build, redirects check --out, and cloudflare init; rebuild before publishing changes.");
  say(json, JSON.stringify(out.data, null, 2));
  return out;
}
