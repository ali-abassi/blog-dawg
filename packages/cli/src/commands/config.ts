import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { loadConfig } from "../core/config.js";
import { validateGrowth } from "../core/growth.js";
import { validateImages } from "../core/images.js";
import { envelope, hasFlag, requireFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";
import { outputSafety, readUtf8File } from "./io.js";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };
type ConfigFile = "blog.config.json" | "growth.json" | "images.json";
const FILES: ConfigFile[] = ["blog.config.json", "growth.json", "images.json"];
const MAX_BYTES = 2 * 1024 * 1024;
const BLOCKED = new Set(["__proto__", "constructor", "prototype"]);
const SENSITIVE = /api[-_]?key|secret|password|credential|authorization|private[-_]?key|token/i;

function selected(value = "site"): ConfigFile {
  if (value === "site" || value === "blog.config.json") return "blog.config.json";
  if (value === "growth" || value === "growth.json") return "growth.json";
  if (value === "images" || value === "images.json") return "images.json";
  throw new UsageError("Config target must be site, growth, or images (allowlisted filenames also work).");
}
function assertJson(value: unknown, depth = 0): asserts value is Json {
  if (depth > 64) throw new UsageError("JSON nesting exceeds 64 levels.");
  if (typeof value === "number" && !Number.isFinite(value)) throw new UsageError("JSON numbers must be finite.");
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number") return;
  if (Array.isArray(value)) { for (const item of value) assertJson(item, depth + 1); return; }
  if (typeof value !== "object") throw new UsageError("Configuration values must be JSON.");
  for (const [key, item] of Object.entries(value)) {
    if (BLOCKED.has(key)) throw new UsageError("Prototype-related property names are not allowed.");
    assertJson(item, depth + 1);
  }
}
function parseJson(text: string): Json {
  if (Buffer.byteLength(text) > MAX_BYTES) throw new UsageError("Configuration input exceeds 2 MiB.");
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new UsageError("Input must be valid JSON. Quote string values, for example '\"My blog\"'."); }
  assertJson(value);
  return value;
}
function object(value: Json): value is JsonObject { return value !== null && typeof value === "object" && !Array.isArray(value); }
function ensureFile(path: string): void {
  if (existsSync(path) && (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink())) throw new UsageError("Configuration/content files must be regular files, not symlinks.");
}
function readText(path: string): string {
  return readUtf8File(path, MAX_BYTES);
}
function defaultConfig(file: ConfigFile): JsonObject {
  if (file === "growth.json") return { version: 1, campaigns: [], placements: [], optins: [] };
  if (file === "images.json") return { version: 1, images: [] };
  throw new UsageError("blog.config.json is missing. Initialize a blog or import its site configuration.");
}
function readConfig(root: string, file: ConfigFile): { value: Json; original: string | undefined } {
  const path = join(root, file);
  if (!existsSync(path)) return { value: defaultConfig(file), original: undefined };
  const original = readText(path);
  return { value: parseJson(original), original };
}
function segments(path: string): string[] {
  const normalized = path.replace(/\[(0|[1-9]\d*)\]/g, ".$1");
  const parts = normalized.split(".");
  if (!normalized || parts.length > 32 || parts.some((part) => !/^[a-zA-Z0-9_-]+$/.test(part) || BLOCKED.has(part))) throw new UsageError("Use a safe dotted property path, optionally with numeric array indexes; prototype properties are forbidden.");
  return parts;
}
function index(key: string, length: number, append = false): number {
  if (!/^(0|[1-9]\d*)$/.test(key)) throw new UsageError("Array paths need a nonnegative integer index.");
  const value = Number(key);
  if (!Number.isSafeInteger(value) || value >= length + (append ? 1 : 0)) throw new UsageError("Array index is out of range; append only at the current array length.");
  return value;
}
function child(value: Json, key: string): Json | undefined {
  if (Array.isArray(value)) return value[index(key, value.length)];
  if (!object(value)) throw new UsageError("A property path cannot traverse a scalar value.");
  return Object.hasOwn(value, key) ? value[key] : undefined;
}
function get(value: Json, parts: string[]): Json {
  let current = value;
  for (const part of parts) {
    const next = child(current, part);
    if (next === undefined) throw new UsageError("Configuration property does not exist.");
    current = next;
  }
  return current;
}
function edit(value: Json, parts: string[], replacement: Json | undefined): void {
  let current = value;
  for (let position = 0; position < parts.length - 1; position += 1) {
    const part = parts[position]!, nextPart = parts[position + 1]!;
    let next = Array.isArray(current) ? current[index(part, current.length, true)] : child(current, part);
    if (next === undefined) {
      if (replacement === undefined) throw new UsageError("Configuration property does not exist.");
      next = /^\d+$/.test(nextPart) ? [] : {};
      if (Array.isArray(current)) current[index(part, current.length, true)] = next;
      else if (object(current)) current[part] = next;
      else throw new UsageError("A property path cannot traverse a scalar value.");
    }
    current = next;
  }
  const last = parts[parts.length - 1]!;
  if (Array.isArray(current)) {
    const at = index(last, current.length, replacement !== undefined);
    if (replacement === undefined) current.splice(at, 1); else current[at] = replacement;
  } else if (object(current)) {
    if (replacement === undefined) {
      if (!Object.hasOwn(current, last)) throw new UsageError("Configuration property does not exist.");
      delete current[last];
    } else current[last] = replacement;
  } else throw new UsageError("A property path cannot traverse a scalar value.");
}
function validate(file: ConfigFile, value: Json): void {
  if (!object(value)) throw new UsageError("A configuration file must be a JSON object.");
  if (file === "growth.json") { validateGrowth(value); return; }
  if (file === "images.json") { validateImages(value); return; }

  const scratch = mkdtempSync(join(tmpdir(), "blogdawg-config-"));
  try { writeFileSync(join(scratch, file), JSON.stringify(value), { mode: 0o600 }); loadConfig(scratch); }
  finally { rmSync(scratch, { recursive: true, force: true }); }
}
export function atomicReplaceFile(path: string, contents: string, original: string | undefined): void {
  outputSafety(path);
  ensureFile(path);
  mkdirSync(dirname(path), { recursive: true });
  outputSafety(path);
  const temp = join(dirname(path), `.blogdawg-${randomUUID()}.tmp`);
  let descriptor: number | undefined;
  try {
    descriptor = openSync(temp, "wx", 0o600);
    writeFileSync(descriptor, contents); fsyncSync(descriptor); closeSync(descriptor); descriptor = undefined;
    outputSafety(path);
    ensureFile(path);
    const latest = existsSync(path) ? readFileSync(path, "utf8") : undefined;
    if (latest !== original) throw new UsageError("File changed during this command; retry against the current version.");
    renameSync(temp, path);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    rmSync(temp, { force: true });
  }
}
function redactedString(text: string): string {
  if (/(?:api[-_]?key|secret|password|access[-_]?token)\s*[=:]/i.test(text)) return "[redacted: credential-like content]";
  return text.replace(/got "[^\"]*"/g, "got [value hidden]").replace(/(?:sk-(?:proj-)?[a-zA-Z0-9_-]{12,}|Bearer\s+[a-zA-Z0-9_.-]+)/g, "[redacted]").replace(/https?:\/\/[^\s"'<>]+|\/[a-zA-Z0-9/_-]+\?[^\s"'<>]+/g, (raw) => {
    try {
      const relative = raw.startsWith("/"), url = new URL(raw, "https://blogdawg.invalid");
      if (!url.username && !url.password && !url.search && !url.hash) return raw;
      url.username = ""; url.password = "";
      for (const key of [...url.searchParams.keys()]) url.searchParams.set(key, "[redacted]");
      if (url.hash) url.hash = "[redacted]";
      return relative ? `${url.pathname}${url.search}${url.hash}` : url.toString();
    } catch { return "[redacted URL]"; }
  });
}
function redact(value: Json, key = ""): Json {
  if (SENSITIVE.test(key)) return "[redacted]";
  if (typeof value === "string") return redactedString(value);
  if (Array.isArray(value)) return value.map((item) => redact(item));
  if (object(value)) return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redact(item, name)]));
  return value;
}
function valueFrom(positional: string[], flags: Flags): Json {
  const supplied = [flags.values.has("value"), flags.values.has("value-file"), positional[3] !== undefined].filter(Boolean).length;
  if (supplied !== 1) throw new UsageError("config set needs one JSON value: positional, --value, or --value-file.");
  return parseJson(flags.values.has("value-file") ? readText(requireFlag(flags, "value-file", "config set")) : flags.values.get("value") ?? positional[3]!);
}
function safeValidation(file: ConfigFile, candidate: Json): void {
  try { validate(file, candidate); }
  catch (error) { throw new UsageError(redactedString(error instanceof Error ? error.message : "Configuration validation failed.")); }
}
export function runConfig(positional: string[], flags: Flags, json: boolean): Envelope {
  const action = positional[0] ?? "get", root = resolve(resolveRoot(flags)), target = positional[1] ?? "site", out = envelope("config");
  const permitted = new Set(["root", "json", ...(["set", "unset", "import", "export"].includes(action) ? ["dry-run"] : []), ...(action === "set" ? ["value", "value-file"] : action === "import" ? ["file"] : action === "export" ? ["out"] : [])]);
  for (const name of [...flags.values.keys(), ...flags.bools]) if (!permitted.has(name)) throw new UsageError(`Unsupported config ${action} flag --${name}.`);
  const maximum = action === "set" ? 4 : action === "get" || action === "unset" ? 3 : 2;
  if (positional.length > maximum) throw new UsageError(`Too many positional arguments for config ${action}.`);
  if (action === "validate") {
    const files = target === "all" ? FILES : [selected(target)];
    for (const file of files) {
      try { const { value } = readConfig(root, file); safeValidation(file, value); }
      catch (error) { out.errors.push({ code: "CONFIG", path: file, message: redactedString(error instanceof Error ? error.message : "Invalid configuration.") }); }
    }
    out.ok = out.errors.length === 0; out.data = { files, valid: out.ok };
    for (const issue of out.errors) say(json, `${issue.path}: ${issue.message}`);
    if (out.ok) say(json, `Valid configuration: ${files.join(", ")}.`);
    return out;
  }
  const file = selected(target), path = join(root, file), dryRun = hasFlag(flags, "dry-run");
  if (action === "import") {
    const candidate = parseJson(readText(requireFlag(flags, "file", "config import")));
    const original = existsSync(path) ? readText(path) : undefined;
    safeValidation(file, candidate);
    if (!dryRun) atomicReplaceFile(path, `${JSON.stringify(candidate, null, 2)}\n`, original);
  } else {
    const { value, original } = readConfig(root, file);
    if (action === "get") {
      const property = positional[2] ?? "", result = property ? get(value, segments(property)) : value;

      const visible = redact(result, property);
      out.data = { file, path: property, value: visible, redacted: true }; say(json, JSON.stringify(visible, null, 2)); return out;
    }
    if (action === "export") {
      safeValidation(file, value);
      const output = resolve(requireFlag(flags, "out", "config export"));
      if (output === path || existsSync(output)) throw new UsageError("Export destination must be a new file; existing files are not overwritten.");
      if (!dryRun) atomicReplaceFile(output, `${JSON.stringify(value, null, 2)}\n`, undefined);
      out.data = { file, out: output, dryRun }; say(json, `${dryRun ? "Would export" : "Exported"} ${file} to ${output}. Contents were not printed.`); return out;
    }
    if (action !== "set" && action !== "unset") throw new UsageError("config supports get, set, unset, import, export, validate.");
    const property = positional[2];
    if (!property) throw new UsageError(`config ${action} needs a property path.`);
    edit(value, segments(property), action === "set" ? valueFrom(positional, flags) : undefined);
    safeValidation(file, value);
    if (!dryRun) atomicReplaceFile(path, `${JSON.stringify(value, null, 2)}\n`, original);
  }
  out.data = { action, file, dryRun, rebuildRequired: !dryRun };
  say(json, `${dryRun ? "Validated dry run for" : "Saved"} ${file}. ${dryRun ? "No file changed." : "Rebuild to publish changes."}`);
  return out;
}
