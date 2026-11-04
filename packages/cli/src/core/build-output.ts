import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { ancestorIdentities, directoryIdentity, readConfigText, safeOutputFile, writeConfigText } from "./files.js";

export const BUILD_MANIFEST = "blogdawg-build-manifest.json";
// Builds made before the rename wrote this name; it is read once, then replaced.
export const LEGACY_BUILD_MANIFEST = "blogkit-build-manifest.json";
const MANIFEST_BYTES = 16 * 1024 * 1024;
export interface Manifest { version: 1; basePath: string; files: { path: string; sha256: string }[] }
function digest(file: string): string { return createHash("sha256").update(readFileSync(file)).digest("hex"); }
export function outputPathInMount(path: string, basePath: string): boolean {
  const prefix = basePath.replace(/^\//, "").replace(/\/$/, "");
  return !prefix || path.startsWith(`${prefix}/`) || path === `${prefix}.html`;
}
function managedPath(output: string, path: string): string {
  if (!path || path.startsWith("/") || /[\\?#%\u0000-\u0020]/.test(path) || path.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Invalid build manifest output path.");
  const file = resolve(output, path);
  if (!file.startsWith(`${resolve(output)}${sep}`)) throw new Error("Build manifest path escapes output.");
  return file;
}
function managedFile(output: string, path: string): string { return safeOutputFile(managedPath(output, path)); }
function manifestFile(output: string, basePath: string, name = BUILD_MANIFEST): string { return safeOutputFile(join(output, basePath, name)); }
export function readManifest(output: string, basePath: string, checkFiles = true): Manifest | undefined {
  const contents = readConfigText(manifestFile(output, basePath), MANIFEST_BYTES) ?? readConfigText(manifestFile(output, basePath, LEGACY_BUILD_MANIFEST), MANIFEST_BYTES);
  if (contents === undefined) return undefined;
  let value: unknown; try { value = JSON.parse(contents); } catch { throw new Error("Invalid build manifest JSON. Restore the manifest or use a fresh output directory."); }
  if (!value || typeof value !== "object") throw new Error("Invalid build manifest.");
  const saved = value as Manifest;
  if (saved.version !== 1 || saved.basePath !== basePath || !Array.isArray(saved.files)) throw new Error("Invalid build manifest version or mount.");
  const seen = new Set<string>();
  for (const entry of saved.files) {
    if (!entry || typeof entry.path !== "string" || typeof entry.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(entry.sha256) || seen.has(entry.path)) throw new Error("Invalid build manifest entry.");
    const prefix = basePath.replace(/^\//, "").replace(/\/$/, "");
    if (!outputPathInMount(entry.path, basePath) || [BUILD_MANIFEST, LEGACY_BUILD_MANIFEST].some(name => entry.path === [prefix, name].filter(Boolean).join("/"))) throw new Error("Build manifest entry is outside its mount or claims the manifest itself.");
    if (checkFiles) managedFile(output, entry.path); else managedPath(output, entry.path);
    seen.add(entry.path);
  }
  return saved;
}
export function preflightBuildLocation(source: string, output: string): void {
  const out = resolve(output), realSource = resolve(source);
  let existing = out; while (!existsSync(existing)) { const parent = dirname(existing); if (parent === existing) break; existing = parent; }
  if (!statSync(existing).isDirectory()) throw new Error("Build output ancestor must be a directory.");
  const ancestors = ancestorIdentities(existing);
  if (ancestors.has(directoryIdentity(realSource))) {
    if (directoryIdentity(existing) === directoryIdentity(realSource) && existing === out) throw new Error("Build output must not overwrite the source root.");
    for (const folder of ["content", "authors", "templates", "static", ".git", ".blogdawg", ".blogkit"]) {
      const path = join(realSource, folder); if (existsSync(path) && ancestors.has(directoryIdentity(path))) throw new Error(`Build output must not overwrite authored ${folder} inputs.`);
    }
  }
  if (existsSync(out) && ancestorIdentities(realSource).has(directoryIdentity(out))) throw new Error("Build output must not overwrite source ancestry.");
  const inspected = new Set<string>(); let traversed = 0;
  function publicDirectory(path: string, active: Set<string>): void {
    if (++traversed > 25000 || active.size > 128) throw new Error("Cannot establish output safety: static traversal exceeds bounds.");
    if (!statSync(path).isDirectory()) return;
    const identity = directoryIdentity(path);
    if (ancestors.has(identity)) throw new Error("Build output is reachable through authored static directory aliases.");
    if (active.has(identity)) throw new Error("Static assets contain a directory alias cycle.");
    if (inspected.has(identity)) return;
    inspected.add(identity); const next = new Set(active); next.add(identity);
    for (const name of readdirSync(path)) publicDirectory(join(path, name), next);
  }
  const assets = join(realSource, "static"); if (existsSync(assets)) publicDirectory(assets, new Set());
}
export function preflightBuildOutput(source: string, output: string, basePath: string, targets: string[]): void {
  preflightBuildLocation(source, output);
  const out = resolve(output);
  const manifest = readManifest(out, basePath), base = join(out, basePath);
  if (!manifest && existsSync(join(base, "blog.css")) && ["feed.xml", "sitemap.xml", "atom.xml"].some(file => existsSync(join(base, file)))) throw new Error("Existing Blog Dawg output has no ownership manifest. Build once into a fresh output directory before reusing it; existing files were preserved.");
  const owned = new Set(manifest?.files.map(entry => entry.path) ?? []);
  for (const entry of manifest?.files ?? []) {
    const file = managedFile(out, entry.path);
    if (existsSync(file) && digest(file) !== entry.sha256) throw new Error(`Previously generated output was modified: ${entry.path}. Preserve or move the changed file before rebuilding.`);
  }
  const planned = [...new Set(targets)].map(file => ({ path: relative(out, resolve(file)).split(sep).join("/"), sha256: "0".repeat(64) }));
  if (Buffer.byteLength(JSON.stringify({ version: 1, basePath, files: planned })) > MANIFEST_BYTES) throw new Error("Build output manifest would exceed 16 MiB. Split this publication before building.");
  const identities = new Set<string>();
  for (const target of new Set(targets)) {
    const file = safeOutputFile(target), path = relative(out, file).split(sep).join("/");
    managedPath(out, path);
    if (existsSync(file) && !owned.has(path)) throw new Error(`Build would overwrite an unrelated file: ${path}. Choose a fresh output directory or move the file.`);
    if (existsSync(file)) { const stat = statSync(file, { bigint: true }), identity = `${stat.dev}:${stat.ino}`; if (identities.has(identity)) throw new Error(`Build output aliases another generated file: ${path}`); identities.add(identity); }
  }
}
export function finishBuildOutput(output: string, basePath: string, written: string[]): void {
  const out = resolve(output), previous = readManifest(out, basePath), unique = [...new Set(written.map(file => relative(out, resolve(file)).split(sep).join("/")))];
  const files = unique.map(path => { const file = managedFile(out, path); if (!lstatSync(file).isFile()) throw new Error("Generated output is not a regular file."); return { path, sha256: digest(file) }; });
  const serialized = JSON.stringify({ version: 1, basePath, files } satisfies Manifest);
  if (Buffer.byteLength(serialized) > MANIFEST_BYTES) throw new Error("Build output manifest exceeds 16 MiB.");
  const current = new Set(unique);
  for (const entry of previous?.files ?? []) {
    if (current.has(entry.path)) continue;
    const file = managedFile(out, entry.path);
    if (existsSync(file)) { if (digest(file) !== entry.sha256) throw new Error(`Previously generated output changed: ${entry.path}`); unlinkSync(file); }
  }
  writeConfigText(manifestFile(out, basePath), serialized, MANIFEST_BYTES);
  const legacy = manifestFile(out, basePath, LEGACY_BUILD_MANIFEST);
  if (existsSync(legacy)) unlinkSync(legacy);
}
