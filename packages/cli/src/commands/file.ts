import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import { loadConfig } from "../core/config.js";
import { required, splitMatter } from "../core/frontmatter.js";
import { renderBody } from "../core/markdown.js";
import { renderTemplate } from "../core/template.js";
import { envelope, hasFlag, requireFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

import { commandFlags, outputSafety } from "./io.js";

type Surface = "author" | "page" | "asset" | "template";
interface Entry { surface: Surface; id: string; file: string }
const SURFACES: Surface[] = ["author", "page", "asset", "template"];
const SHELLS = ["directory.html", "directory-entry.html", "site.html", "home.html", "post.html", "hub.html", "author.html", "tag.html", "family.html", "row.html", "page.html", "404.html"];
const FAMILIES = ["family-directory.html", "family-examples.html", "family-comparison.html", "family-alternatives.html", "family-howto.html", "family-glossary.html"];
const ASSET_EXTENSIONS = new Set([".svg", ".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif", ".ico", ".pdf", ".txt", ".md", ".csv", ".json", ".xml", ".css", ".woff", ".woff2", ".ttf", ".otf", ".mp3", ".mp4", ".webm", ".ogg", ".wav"]);
const TEXT_ASSETS = new Set([".svg", ".txt", ".md", ".csv", ".json", ".xml", ".css"]);
const ASSET_LIMIT = 20 * 1024 * 1024, TEXT_LIMIT = 2 * 1024 * 1024;
function surface(value: string): Surface {
  if (!SURFACES.includes(value as Surface)) throw new UsageError("file surface is author, page, asset, or template.");
  return value as Surface;
}
function safeRelative(value: string): string {
  if (!value || value.length > 1000 || !/^(?:[a-zA-Z0-9][a-zA-Z0-9._-]*\/)*[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value) || value.split("/").some((part) => part === "." || part === "..")) throw new UsageError("Use a safe relative file path without hidden names, traversal, URL encoding, backslashes or absolute paths.");
  return value;
}
function slug(value: string): void {
  if (!/^[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?$/.test(value)) throw new UsageError("Author/page id must be a lowercase hyphenated slug.");
}
function templates(root: string): string[] {
  const config = loadConfig(root);
  const custom = config.families.map((family) => safeRelative(family.template));
  if (custom.some((file) => extname(file).toLowerCase() !== ".html")) throw new UsageError("Custom family template references must be relative .html files.");
  return [...new Set([...SHELLS, ...FAMILIES, ...custom])];
}
function entry(root: string, kind: Surface, id: string): Entry {
  if (kind === "author") {
    slug(id);
    if (!loadConfig(root).authors.some((author) => author.id === id)) throw new UsageError("Author id must be configured in site authors before importing a biography.");
    return { surface: kind, id, file: `authors/${id}.md` };
  }
  if (kind === "page") { slug(id); return { surface: kind, id, file: `content/pages/${id}.md` }; }
  if (kind === "asset") {
    safeRelative(id);
    if (!ASSET_EXTENSIONS.has(extname(id).toLowerCase())) throw new UsageError("Unsupported asset extension. Use images, fonts, media, CSS or document/resource formats; executable HTML/JavaScript files are not static asset inputs.");
    return { surface: kind, id, file: `static/${id}` };
  }
  safeRelative(id);
  if (!templates(root).includes(id)) throw new UsageError("Template must be a supported shell/built-in family override or a configured custom family's .html file.");
  return { surface: kind, id, file: `templates/${id}` };
}

function contained(root: string, rel: string, directoryOnly = false): string {
  const base = realpathSync(root), parts = safeRelative(rel).split("/"), path = resolve(base, rel);
  if (!path.startsWith(`${base}${sep}`)) throw new UsageError("File must stay inside its permitted blog surface.");
  let parent = base;
  for (let index = 0; index < parts.length; index += 1) {
    parent = join(parent, parts[index]!);

    let stat;
    try { stat = lstatSync(parent); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    if (stat.isSymbolicLink()) throw new UsageError("Symlinks are not allowed inside an imported/exported authoring surface.");
    if (index < parts.length - 1 && !stat.isDirectory()) throw new UsageError("A destination parent is not a directory.");
    if (index === parts.length - 1 && !(directoryOnly ? stat.isDirectory() : stat.isFile())) throw new UsageError(directoryOnly ? "Authoring surface must be a directory." : "Authoring destinations must be regular files.");
  }
  return path;
}
function source(path: string, limit: number): Buffer {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new UsageError("Source must be a regular local file, not a symlink.");
  if (stat.size > limit) throw new UsageError(`Source exceeds ${limit === ASSET_LIMIT ? "20" : "2"} MiB.`);
  const bytes = readFileSync(path);
  if (bytes.length > limit) throw new UsageError("Source changed or exceeded its size limit during reading.");
  return bytes;
}
function utf8(bytes: Buffer): string {
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { throw new UsageError("Text source must be valid UTF-8."); }
  if (text.includes("\0")) throw new UsageError("Text source must not contain NUL bytes.");
  return text.replace(/\r\n?/g, "\n");
}
function validated(entry: Entry, bytes: Buffer): Buffer {
  if (entry.surface === "asset") {
    if (TEXT_ASSETS.has(extname(entry.id).toLowerCase())) return Buffer.from(utf8(bytes));
    return bytes;
  }
  let text = utf8(bytes);
  if (!text.trim()) throw new UsageError("Authored documents/templates must not be empty.");
  if (entry.surface === "author") {
    if (!text.startsWith("---\n")) text = `---\n\n---\n${text}`;
    const matter = splitMatter(text, entry.file); renderBody(matter.body, entry.file, "");
  } else if (entry.surface === "page") {
    const matter = splitMatter(text, entry.file);
    required(matter.fields, "title", entry.file); required(matter.fields, "description", entry.file);
    const draft = matter.fields.get("draft");
    if (draft !== undefined && draft !== "true" && draft !== "false") throw new UsageError("Page draft must be true or false.");
    renderBody(matter.body, entry.file, "");
  } else {
    if (SHELLS.includes(entry.id) && (!/\{\{\{\s*head\s*\}\}\}/.test(text) || !/\{\{\{\s*main\s*\}\}\}/.test(text))) throw new UsageError("Shell overrides need raw {{{head}}} and {{{main}}} placeholders to preserve page metadata and content.");
    renderTemplate(text, { head: "", header: "", main: "", footer: "", lang: "en", siteName: "", analytics: "", mainClass: "" });
  }
  return Buffer.from(text);
}
function current(path: string): Buffer | undefined {
  if (!existsSync(path)) return undefined;
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new UsageError("Destination must be a regular file, not a symlink.");
  if (stat.size > ASSET_LIMIT) throw new UsageError("Existing destination exceeds 20 MiB; it will not be overwritten.");
  return readFileSync(path);
}
function atomicWrite(path: string, bytes: Buffer, before: Buffer | undefined, ensure: () => void): void {
  ensure(); mkdirSync(dirname(path), { recursive: true, mode: 0o700 }); ensure();
  const temp = join(dirname(path), `.blogdawg-file-${randomUUID()}.tmp`);
  let descriptor: number | undefined;
  try {
    descriptor = openSync(temp, "wx", 0o600); writeFileSync(descriptor, bytes); fsyncSync(descriptor); closeSync(descriptor); descriptor = undefined;
    ensure();
    const latest = current(path);
    if (latest === undefined ? before !== undefined : before === undefined || !latest.equals(before)) throw new UsageError("Destination changed during this command; retry against the current file.");
    renameSync(temp, path);
  } finally { if (descriptor !== undefined) closeSync(descriptor); rmSync(temp, { force: true }); }
}
function existing(root: string, kind: Surface): Entry[] {
  if (kind === "author") return loadConfig(root).authors.map((author) => entry(root, kind, author.id));
  if (kind === "template") return templates(root).map((name) => entry(root, kind, name));
  const base = kind === "page" ? "content/pages" : "static", out: Entry[] = [], dir = join(realpathSync(root), base);
  if (!existsSync(dir)) return [];
  contained(root, base, true);
  function walk(directory: string, prefix: string): void {
    for (const name of readdirSync(directory)) {
      const full = join(directory, name), stat = lstatSync(full), rel = prefix ? `${prefix}/${name}` : name;
      if (stat.isSymbolicLink()) throw new UsageError("Refusing to list symlinked authoring files.");
      if (stat.isDirectory()) { if (kind === "asset") { try { safeRelative(rel); walk(full, rel); } catch (error) { if (!(error instanceof UsageError)) throw error; } } continue; }
      if (!stat.isFile()) continue;
      if (kind === "page" && /^[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?\.md$/.test(name)) out.push(entry(root, kind, name.slice(0, -3)));
      if (kind === "asset" && ASSET_EXTENSIONS.has(extname(name).toLowerCase())) { try { out.push(entry(root, kind, rel)); } catch {  } }
    }
  }
  walk(dir, ""); return out;
}
export function runFile(positional: string[], flags: Flags, json: boolean): Envelope {
  const action = positional[0] ?? "list", root = resolve(resolveRoot(flags)), out = envelope("file"), dryRun = hasFlag(flags, "dry-run");
  commandFlags(flags, `file ${action}`, action === "import" ? ["from"] : action === "export" ? ["out"] : [], action === "import" || action === "export" ? ["dry-run", "replace"] : []);
  if (positional.length > (action === "list" ? 2 : 3)) throw new UsageError(`Too many positional arguments for file ${action}.`);
  if (action === "list") {
    const kinds = positional[1] ? [surface(positional[1])] : SURFACES;
    const rows = kinds.flatMap((kind) => existing(root, kind)).map((item) => {
      const path = contained(root, item.file), present = existsSync(path);
      return { surface: item.surface, id: item.id, file: item.file, exists: present, bytes: present ? lstatSync(path).size : 0 };
    });
    out.data = { count: rows.length, files: rows };
    for (const row of rows) say(json, `${row.exists ? "present" : "missing"} ${row.surface} ${row.id} (${row.file}, ${row.bytes} bytes)`);
    return out;
  }
  if (!["get", "import", "export"].includes(action)) throw new UsageError("file supports list, get, import, or export.");
  const kind = surface(positional[1] ?? ""), item = entry(root, kind, positional[2] ?? ""), internal = contained(root, item.file);
  if (action === "get") {
    const bytes = source(internal, kind === "asset" ? ASSET_LIMIT : TEXT_LIMIT);
    const encoding = kind !== "asset" || TEXT_ASSETS.has(extname(item.id).toLowerCase()) ? "utf8" : "base64";
    const content = encoding === "utf8" ? utf8(bytes) : bytes.toString("base64");
    out.data = { surface: kind, id: item.id, file: item.file, bytes: bytes.length, encoding, content };
    say(json, content);
    return out;
  }
  const sourceFile = action === "import" ? resolve(requireFlag(flags, "from", "file import")) : internal;
  const bytes = source(sourceFile, kind === "asset" ? ASSET_LIMIT : TEXT_LIMIT), checked = validated(item, bytes), candidate = action === "import" ? checked : bytes;
  const output = action === "import" ? internal : resolve(requireFlag(flags, "out", "file export"));
  if (action === "export" && output === internal) throw new UsageError("Export destination must differ from the source file.");
  const ensure = action === "import" ? (): void => { contained(root, item.file); } : (): void => { outputSafety(output); };
  ensure();
  const before = current(output);
  if (before !== undefined && !hasFlag(flags, "replace")) throw new UsageError("Destination already exists. Pass --replace to explicitly replace it.");
  if (!dryRun) atomicWrite(output, candidate, before, ensure);
  out.data = { action, surface: kind, id: item.id, file: item.file, bytes: candidate.length, dryRun, out: action === "export" ? output : item.file, rebuildRequired: action === "import" && !dryRun };
  say(json, `${dryRun ? "Validated dry run for" : action === "import" ? "Imported" : "Exported"} ${item.surface} ${item.id} (${candidate.length} bytes).${action === "import" ? " Rebuild and check to publish changes." : " File contents were not printed."}`);
  return out;
}
