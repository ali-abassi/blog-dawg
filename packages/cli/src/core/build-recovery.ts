import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { safeOutputFile, writeConfigText } from "./files.js";
import { outputPathInMount, preflightBuildOutput, readManifest, type Manifest, BUILD_MANIFEST, LEGACY_BUILD_MANIFEST } from "./build-output.js";

export interface RecoveryEntry {
  path: string;
  before: string | null;
  after: string | null;
}

export interface RecoveryAction {
  path: string;
  action: "write" | "delete";
  expected: string | null;
  result: string | null;
}

export function planBuildRecovery(entries: RecoveryEntry[], actual: Map<string, string | null>, basePath: string): RecoveryAction[] {
  const prefix = basePath.replace(/^\//, "").replace(/\/$/, "");
  const seen = new Set<string>(), actions: RecoveryAction[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry.path !== "string" || !entry.path || entry.path.startsWith("/") || /[\\?#%\u0000-\u0020]/.test(entry.path) || entry.path.split("/").some(part => !part || part === "." || part === "..") || !outputPathInMount(entry.path, basePath) || [BUILD_MANIFEST, LEGACY_BUILD_MANIFEST].some(name => entry.path === [prefix, name].filter(Boolean).join("/")) || seen.has(entry.path)) throw new Error("Invalid recovery path.");
    seen.add(entry.path);
    for (const digest of [entry.before, entry.after]) if (digest !== null && (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest))) throw new Error(`Invalid recovery digest: ${entry.path}`);
    if (entry.before === null && entry.after === null) throw new Error(`Invalid empty recovery entry: ${entry.path}`);
    if (!actual.has(entry.path)) throw new Error(`Missing recovery observation: ${entry.path}`);
    const observed = actual.get(entry.path);
    if (observed === entry.after) continue;
    if (observed !== entry.before) throw new Error(`Recovery stopped: output changed after the interrupted build: ${entry.path}.`);
    actions.push({ path: entry.path, action: entry.after === null ? "delete" : "write", expected: entry.before, result: entry.after });
  }
  return actions;
}

function recoveryFile(root: string, path: string): string {
  const absolute = resolve(root, path);
  if (!absolute.startsWith(`${resolve(root)}${sep}`)) throw new Error("Recovery path escapes its root.");
  return absolute;
}

function hashFile(path: string): string | null {
  safeOutputFile(path);
  return existsSync(path) ? createHash("sha256").update(readFileSync(path)).digest("hex") : null;
}

export function applyBuildRecovery(entries: RecoveryEntry[], output: string, stage: string, basePath: string): void {
  const destination = resolve(output), source = resolve(stage);
  if (destination === source || destination.startsWith(`${source}${sep}`) || source.startsWith(`${destination}${sep}`)) throw new Error("Recovery output and stage must be separate directories.");
  planBuildRecovery(entries, new Map(entries.map(entry => [entry.path, entry.before])), basePath);
  const actual = new Map(entries.map(entry => [entry.path, hashFile(recoveryFile(output, entry.path))]));
  const actions = planBuildRecovery(entries, actual, basePath);
  for (const action of actions) {
    if (action.action === "write" && hashFile(recoveryFile(stage, action.path)) !== action.result) throw new Error(`Recovery stopped: staged output is missing or changed: ${action.path}.`);
  }
  for (const action of actions) {
    const target = recoveryFile(output, action.path);
    if (hashFile(target) !== action.expected) throw new Error(`Recovery stopped: output changed during recovery: ${action.path}.`);
    if (action.action === "delete") { unlinkSync(target); continue; }
    const source = recoveryFile(stage, action.path);
    mkdirSync(dirname(target), { recursive: true });
    if (hashFile(source) !== action.result) throw new Error(`Recovery stopped: staged output changed during recovery: ${action.path}.`);
    if (hashFile(recoveryFile(output, action.path)) !== action.expected) throw new Error(`Recovery stopped: output changed during recovery: ${action.path}.`);
    renameSync(source, target);
  }
}


export interface BuildJournal {
  version: 1;
  basePath: string;
  previous: Manifest | null;
  next: Manifest;
  entries: RecoveryEntry[];
}

export function createBuildJournal(source: string, output: string, stage: string, basePath: string): BuildJournal {
  const previous = readManifest(output, basePath) ?? null, next = readManifest(stage, basePath, false);
  if (!next) throw new Error("Staged build has no ownership manifest.");
  preflightBuildOutput(source, output, basePath, next.files.map(file => recoveryFile(output, file.path)));
  const before = new Map(previous?.files.map(file => [file.path, file.sha256]) ?? []);
  const after = new Map(next.files.map(file => [file.path, file.sha256]));
  const entries: RecoveryEntry[] = [];
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    const prior = before.has(path) && existsSync(recoveryFile(output, path)) ? before.get(path)! : null;
    const future = after.get(path) ?? null;
    if (prior !== null || future !== null) entries.push({ path, before: prior, after: future });
  }
  planBuildRecovery(entries, new Map(entries.map(entry => [entry.path, entry.before])), basePath);
  return { version: 1, basePath, previous, next, entries };
}

export function validateBuildJournal(journal: BuildJournal, output: string, stage: string, basePath: string): void {
  if (!journal || journal.version !== 1 || journal.basePath !== basePath || !journal.next || !Array.isArray(journal.entries)) throw new Error("Invalid build recovery journal.");
  const staged = readManifest(stage, basePath, false);
  if (!staged || JSON.stringify(staged) !== JSON.stringify(journal.next)) throw new Error("Recovery stopped: staged manifest changed.");
  const current = readManifest(output, basePath) ?? null;
  if (JSON.stringify(current) !== JSON.stringify(journal.previous) && JSON.stringify(current) !== JSON.stringify(journal.next)) throw new Error("Recovery stopped: output manifest changed.");
  const old = new Map(journal.previous?.files.map(file => [file.path, file.sha256]) ?? []), next = new Map(staged.files.map(file => [file.path, file.sha256]));
  const paths = new Set(journal.entries.map(entry => entry.path));
  for (const entry of journal.entries) {
    if (entry.before !== null && old.get(entry.path) !== entry.before || entry.after !== (next.get(entry.path) ?? null)) throw new Error(`Invalid recovery journal entry: ${entry.path}.`);
  }
  for (const path of next.keys()) if (!paths.has(path)) throw new Error(`Recovery journal omits staged output: ${path}.`);
  for (const [path, digest] of old) if (!paths.has(path) && hashFile(recoveryFile(output, path)) !== null) throw new Error(`Recovery journal omits existing output: ${path} (${digest}).`);
  planBuildRecovery(journal.entries, new Map(journal.entries.map(entry => [entry.path, entry.before])), basePath);
  if (JSON.stringify(current) === JSON.stringify(journal.next) && JSON.stringify(journal.previous) !== JSON.stringify(journal.next)) {
    const actual = new Map(journal.entries.map(entry => [entry.path, hashFile(recoveryFile(output, entry.path))]));
    if (planBuildRecovery(journal.entries, actual, basePath).length) throw new Error("Recovery stopped: installed manifest has incomplete output.");
  }
}

export function completeBuildJournal(journal: BuildJournal, output: string, stage: string, basePath: string): void {
  validateBuildJournal(journal, output, stage, basePath);
  applyBuildRecovery(journal.entries, output, stage, basePath);
  const final = new Map(journal.entries.map(entry => [entry.path, hashFile(recoveryFile(output, entry.path))]));
  if (planBuildRecovery(journal.entries, final, basePath).length) throw new Error("Recovery stopped: output changed during promotion.");
  const current = readManifest(output, basePath) ?? null;
  if (JSON.stringify(current) !== JSON.stringify(journal.previous) && JSON.stringify(current) !== JSON.stringify(journal.next)) throw new Error("Recovery stopped: output manifest changed during promotion.");
  const path = recoveryFile(output, [basePath.replace(/^\//, ""), BUILD_MANIFEST].filter(Boolean).join("/"));
  const contents = JSON.stringify(journal.next), temporary = recoveryFile(stage, `.blogdawg-manifest-${randomUUID()}`);
  try {
    writeConfigText(temporary, contents, 16 * 1024 * 1024);
    mkdirSync(dirname(path), { recursive: true });
    const latest = readManifest(output, basePath) ?? null;
    if (JSON.stringify(latest) !== JSON.stringify(current)) throw new Error("Recovery stopped: output manifest changed during promotion.");
    safeOutputFile(path);
    renameSync(temporary, path);
    const legacy = recoveryFile(output, [basePath.replace(/^\//, ""), LEGACY_BUILD_MANIFEST].filter(Boolean).join("/"));
    if (existsSync(legacy)) rmSync(legacy, { force: true });
  } finally { rmSync(temporary, { force: true }); }
}
