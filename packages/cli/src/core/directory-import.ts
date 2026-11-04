import { createHash } from "node:crypto";
import { DIRECTORY_DATASET_BYTES, parseDirectoryJson, validateDirectoryRows, type DirectorySource } from "./directory-data.js";
import type { BlogConfig, DataRecord, DataValue } from "./types.js";

export const DIRECTORY_IMPORT_PLAN_BYTES = 128 * 1024 * 1024;

export type DirectoryConflictPolicy = "error" | "skip" | "update";
export interface DirectoryFieldChange { field: string; before: DataValue | null; after: DataValue | null }
export interface DirectoryImportConflict { code: "field" | "website"; field: string; message: string; otherSlugs: string[] }
export interface DirectoryImportItem {
  slug: string;
  operation: "create" | "update" | "unchanged";
  action: "create" | "update" | "unchanged" | "skip" | "conflict";
  changes: DirectoryFieldChange[];
  conflicts: DirectoryImportConflict[];
}
export interface DirectoryImportPlan {
  version: 1;
  mode: "merge";
  family: string;
  onConflict: DirectoryConflictPolicy;
  baseDigest: string | null;
  configDigest: string;
  input: DataRecord[];
  items: DirectoryImportItem[];
  counts: { creates: number; updates: number; unchanged: number; skipped: number; conflicts: number };
  blocked: boolean;
  warnings: string[];
  resultDigest: string;
}
export interface PlannedDirectoryImport { plan: DirectoryImportPlan; entries: DataRecord[] }

export function directoryImportDigest(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function text(row: DataRecord, key: string): string { return typeof row[key] === "string" ? row[key] as string : ""; }
function slug(row: DataRecord): string {
  const value = text(row, "slug");
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value) || value.length > 120) throw new Error("Every merge input needs a stable descriptive slug.");
  return value;
}
function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
function nonempty(value: DataValue | undefined): boolean { return value !== undefined && (typeof value === "string" ? value !== "" : Array.isArray(value) ? value.length > 0 : Object.keys(value).length > 0); }
function changes(before: DataRecord | undefined, after: DataRecord): DirectoryFieldChange[] {
  return [...new Set([...Object.keys(before ?? {}), ...Object.keys(after)])].sort().flatMap(field => {
    const previous = before?.[field], next = after[field];
    return stable(previous) === stable(next) ? [] : [{ field, before: previous ?? null, after: next ?? null }];
  });
}
function website(row: DataRecord): string {
  const value = text(row, "website");
  if (!value) return "";
  const url = new URL(value);
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, ""); url.hash = "";
  for (const name of [...url.searchParams.keys()]) if (/^utm_/i.test(name) || /^(?:fbclid|gclid|msclkid)$/i.test(name)) url.searchParams.delete(name);
  url.searchParams.sort();
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}${url.search}`;
}
function duplicates(entries: DataRecord[]): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const entry of entries) {
    const key = website(entry);
    if (key) groups.set(key, [...groups.get(key) ?? [], slug(entry)]);
  }
  return new Map([...groups].filter(([, values]) => values.length > 1).sort(([a], [b]) => compare(a, b)).map(([key, values]) => [key, values.sort(compare)]));
}
function selectedRows(base: DataRecord[], candidates: Map<string, DataRecord>, skipped: Set<string>): DataRecord[] {
  const existing = new Set(base.map(slug));
  return [...base.map(row => skipped.has(slug(row)) ? row : candidates.get(slug(row)) ?? row), ...[...candidates].filter(([key]) => !existing.has(key) && !skipped.has(key)).map(([, row]) => row)];
}

export function planDirectoryImport(config: BlogConfig, source: DirectorySource, configSource: string, incoming: DataRecord[], onConflict: DirectoryConflictPolicy): PlannedDirectoryImport {
  if (!["error", "skip", "update"].includes(onConflict)) throw new Error("--on-conflict must be error, skip, or update.");
  const input = parseDirectoryJson(JSON.stringify(incoming), "merge input").sort((a, b) => compare(slug(a), slug(b)));
  if (new Set(input.map(slug)).size !== input.length) throw new Error("Merge input contains duplicate slugs; provide each identity once.");
  const base = new Map(source.entries.map(row => [slug(row), row])), candidates = new Map<string, DataRecord>();
  for (const row of input) candidates.set(slug(row), { ...base.get(slug(row)), ...row });
  const proposed = validateDirectoryRows(config, source.directory.family, selectedRows(source.entries, candidates, new Set()));
  const normalized = new Map(proposed.map(row => [slug(row), row]));
  for (const key of candidates.keys()) candidates.set(key, normalized.get(key)!);
  const items: DirectoryImportItem[] = input.map(row => {
    const key = slug(row), before = base.get(key), diff = changes(before, candidates.get(key)!);
    const conflicts: DirectoryImportConflict[] = diff.filter(change => before && Object.hasOwn(row, change.field) && nonempty(before[change.field])).map(change => ({ code: "field", field: change.field, message: `Supplied ${change.field} changes an existing value.`, otherSlugs: [] }));
    const operation = before ? diff.length ? "update" : "unchanged" : "create";
    return { slug: key, operation, action: operation, changes: diff, conflicts };
  });
  const skipped = new Set(onConflict === "skip" ? items.filter(item => item.conflicts.length).map(item => item.slug) : []);
  for (;;) {
    const collisions = duplicates(selectedRows(source.entries, candidates, skipped));
    const priorSize = skipped.size;
    for (const [key, identities] of collisions) for (const item of items) {
      if (skipped.has(item.slug) || !identities.includes(item.slug) || website(base.get(item.slug) ?? {}) === key) continue;
      const otherSlugs = identities.filter(identity => identity !== item.slug);
      if (!item.conflicts.some(conflict => conflict.code === "website")) item.conflicts.push({ code: "website", field: "website", message: `Normalized website is shared with ${otherSlugs.join(", ")}; slugs remain separate identities.`, otherSlugs });
      if (onConflict === "skip") skipped.add(item.slug);
    }
    if (onConflict !== "skip" || skipped.size === priorSize) break;
  }
  for (const item of items) if (item.conflicts.length) item.action = onConflict === "error" ? "conflict" : onConflict === "skip" ? "skip" : item.operation;
  const entries = validateDirectoryRows(config, source.directory.family, selectedRows(source.entries, candidates, skipped));
  if (Buffer.byteLength(`${JSON.stringify(entries, null, 2)}\n`) > DIRECTORY_DATASET_BYTES) throw new Error("Merged dataset exceeds 50 MiB; reduce the collection before importing.");
  const warnings = [...duplicates(entries)].map(([key, identities]) => `Shared website ${key}: ${identities.join(", ")}. No records were combined.`);
  const counts = { creates: items.filter(item => item.action === "create").length, updates: items.filter(item => item.action === "update").length, unchanged: items.filter(item => item.action === "unchanged").length, skipped: items.filter(item => item.action === "skip").length, conflicts: items.filter(item => item.conflicts.length).length };
  const plan: DirectoryImportPlan = { version: 1, mode: "merge", family: source.directory.family, onConflict, baseDigest: source.original === undefined ? null : directoryImportDigest(source.original), configDigest: directoryImportDigest(configSource), input, items, counts, blocked: onConflict === "error" && counts.conflicts > 0, warnings, resultDigest: directoryImportDigest(stable(entries)) };
  if (Buffer.byteLength(JSON.stringify(plan)) > DIRECTORY_IMPORT_PLAN_BYTES) throw new Error("Import plan exceeds 128 MiB; review the import in smaller batches.");
  return { plan, entries };
}

export function verifyDirectoryImportPlan(config: BlogConfig, source: DirectorySource, configSource: string, contents: string): PlannedDirectoryImport {
  let value: unknown;
  try { value = JSON.parse(contents); } catch { throw new Error("Import plan must be valid JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Import plan must be an object.");
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1 || raw.mode !== "merge" || raw.family !== source.directory.family || !["error", "skip", "update"].includes(String(raw.onConflict)) || !Array.isArray(raw.input)) throw new Error("Unsupported or mismatched directory import plan.");
  const digest = source.original === undefined ? null : directoryImportDigest(source.original);
  if (raw.baseDigest !== digest || raw.configDigest !== directoryImportDigest(configSource)) throw new Error("Import plan is stale: the dataset or site configuration changed. Generate and review a new plan.");
  const result = planDirectoryImport(config, source, configSource, parseDirectoryJson(JSON.stringify(raw.input), "import plan input"), raw.onConflict as DirectoryConflictPolicy);
  if (stable(raw) !== stable(result.plan)) throw new Error("Import plan content was altered or is malformed. Generate and review a new plan.");
  return result;
}
