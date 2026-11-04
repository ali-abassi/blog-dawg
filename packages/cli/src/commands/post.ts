import { existsSync, lstatSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { loadConfig } from "../core/config.js";
import { parsePost } from "../core/content.js";
import { required, splitMatter } from "../core/frontmatter.js";
import { safeGrowthUrl } from "../core/growth.js";
import { renderBody } from "../core/markdown.js";
import { atomicReplaceFile } from "./config.js";
import { envelope, hasFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";
import { commandFlags, readUtf8File } from "./io.js";

type Kind = "post" | "page";
const POST_FIELDS = [
  ["title", "title"], ["description", "description"], ["author", "author"], ["authors", "authors"], ["hubs", "hubs"],
  ["date", "date"], ["updated", "updated"], ["draft", "draft"], ["noindex", "noindex"], ["featured", "featured"], ["popular", "popular"],
  ["cluster", "cluster"], ["template", "template"], ["tags", "tags"], ["canonicalUrl", "canonical-url"], ["cover", "cover"],
  ["coverAlt", "cover-alt"], ["coverKind", "cover-kind"], ["howMade", "how-made"],
] as const;
const PAGE_FIELDS = [["title", "title"], ["description", "description"], ["draft", "draft"]] as const;
const BOOLEAN = new Set(["draft", "noindex", "featured", "popular"]);
function calendarDate(value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new UsageError("Dates must be real YYYY-MM-DD calendar dates.");
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new UsageError("Dates must be real YYYY-MM-DD calendar dates.");
}
function documentFile(root: string, slug: string, kind: Kind): string {
  if (!/^[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?$/.test(slug)) throw new UsageError("Document slug must be lowercase words joined by hyphens.");
  const directory = resolve(root, "content", `${kind}s`), file = join(directory, `${slug}.md`);
  if (!existsSync(file) || !lstatSync(file).isFile() || lstatSync(file).isSymbolicLink()) throw new UsageError("Document does not exist as a regular Markdown file.");
  const realRoot = realpathSync(root), realDirectory = realpathSync(directory), realFile = realpathSync(file);
  if (!realDirectory.startsWith(`${realRoot}${sep}`) || !realFile.startsWith(`${realDirectory}${sep}`)) throw new UsageError("Document path must stay inside this blog's content directory.");
  if (lstatSync(file).size > 2 * 1024 * 1024) throw new UsageError("Document input exceeds 2 MiB.");
  return file;
}
function replacementBody(flags: Flags): string | undefined {
  const file = flags.values.get("body-file");
  if (file === undefined) return undefined;
  if (!existsSync(file) || !lstatSync(file).isFile() || lstatSync(file).isSymbolicLink()) throw new UsageError("--body-file must be a regular local UTF-8 Markdown file.");
  if (lstatSync(file).size > 2 * 1024 * 1024) throw new UsageError("--body-file exceeds 2 MiB.");
  const body = readUtf8File(file);
  if (body.includes("\0") || !body.trim()) throw new UsageError("--body-file must contain nonempty Markdown without NUL bytes.");
  return body.replace(/\r\n?/g, "\n");
}
function metadataValue(key: string, name: string, flags: Flags): string | undefined {
  const value = flags.values.get(name);
  if (BOOLEAN.has(key)) {
    if (value !== undefined && value !== "true" && value !== "false") throw new UsageError(`--${name} takes true or false.`);
    return value ?? (hasFlag(flags, name) ? "true" : undefined);
  }
  if (hasFlag(flags, name)) throw new UsageError(`--${name} needs a value.`);
  if (value !== undefined && /[\r\n\u0000]/.test(value)) throw new UsageError("Front matter values must fit on one line.");
  if (["title", "description", "date", "updated", "template"].includes(key) && value !== undefined && !value.trim()) throw new UsageError(`--${name} cannot be empty.`);
  return value?.trim();
}
function runDocument(kind: Kind, positional: string[], flags: Flags, json: boolean): Envelope {
  const action = positional[0] ?? "", slug = positional[1] ?? "", root = resolve(resolveRoot(flags)), editable = kind === "post" ? POST_FIELDS : PAGE_FIELDS;
  if (action !== "update" && action !== "get") throw new UsageError(`${kind} supports get <slug> or update <slug> [metadata flags] [--body-file file.md].`);
  if (positional.length > 2) throw new UsageError(`${kind} ${action} takes one document slug.`);
  if (action === "get") commandFlags(flags, `${kind} get`);
  const allowed = new Set<string>(["root", "json", "dry-run", "body-file", ...editable.map((entry) => entry[1])]);
  for (const name of [...flags.values.keys(), ...flags.bools]) if (!allowed.has(name)) throw new UsageError(`Unsupported ${kind} flag --${name}.`);
  if (hasFlag(flags, "body-file")) throw new UsageError("--body-file needs a local file path.");
  const file = documentFile(root, slug, kind), where = `content/${kind}s/${slug}.md`, original = readUtf8File(file), matter = splitMatter(original, where), out = envelope(kind);
  if (action === "get") {
    const metadata = [...matter.fields].map(([key, value]) => ({ key, value }));
    out.data = { slug, file: where, metadata, body: matter.body, source: original };
    say(json, original);
    return out;
  }
  const config = loadConfig(root), changed: string[] = [];
  const wasDraft = matter.fields.get("draft") === "true";
  if (flags.values.has("author") && flags.values.has("authors")) throw new UsageError("Choose --author or --authors, not both.");
  for (const [key, name] of editable) {
    const value = metadataValue(key, name, flags);
    if (value === undefined) continue;
    if (key === "date" || key === "updated") calendarDate(value);
    if (key === "author" || key === "authors") {
      const ids = value.split(",").map((part) => part.trim()).filter(Boolean);
      if (ids.some((id) => !config.authors.some((author) => author.id === id))) throw new UsageError("Every author must exist in the site's authors configuration.");
      matter.fields.delete(key === "author" ? "authors" : "author");
    }
    if (key === "hubs") {
      const keys = value.split(",").map((part) => part.trim()).filter(Boolean);
      if (keys.some((hub) => !config.hubs.some((topic) => topic.key === hub))) throw new UsageError("Every --hubs entry must exist in the site's hubs configuration.");
    }
    if ((key === "cover" || key === "canonicalUrl") && value) safeGrowthUrl(value, `--${name}`);
    if (key === "coverKind" && value && value !== "text" && value !== "image") throw new UsageError("--cover-kind is text or image.");
    matter.fields.set(key, value); changed.push(key);
  }
  const body = replacementBody(flags) ?? matter.body;
  if (flags.values.has("body-file")) changed.push("body");
  if (!changed.length) throw new UsageError(`${kind} update needs a metadata flag or --body-file.`);
  const candidate = `---\n${[...matter.fields].map(([key, value]) => `${key}: ${value}`).join("\n")}\n---\n${body}`;
  if (kind === "post") {
    const post = parsePost(slug, candidate, where, matter.fields.get("updated") ?? matter.fields.get("date") ?? "", "");
    calendarDate(post.date); calendarDate(post.updated);
    if (post.updated < post.date) throw new UsageError("updated cannot be earlier than the original publication date.");
    out.data = { date: post.date, updated: post.updated };
    if (wasDraft && !post.draft && !changed.includes("date")) out.warnings.push(`Publishing with the existing date ${post.date}. Review it and set --date explicitly if this is not the intended publication date.`);
    if (!changed.includes("updated") && (changed.includes("body") || changed.includes("title") || changed.includes("description"))) out.warnings.push("The updated date was preserved. Set --updated explicitly only when the substantive change warrants it; blogdawg check evaluates freshness.");
  } else {
    required(matter.fields, "title", where); required(matter.fields, "description", where); renderBody(body, where, "");
  }
  const dryRun = hasFlag(flags, "dry-run");
  if (!dryRun) atomicReplaceFile(file, candidate, original);
  out.data = { ...out.data, slug, file: where, changed, dryRun, rebuildRequired: !dryRun };
  say(json, `${dryRun ? "Validated dry run for" : "Updated"} ${where} (${changed.join(", ")}).${kind === "post" ? " Dates change only with explicit flags." : ""}`);
  for (const warning of out.warnings) say(json, warning);
  return out;
}
export function runPost(positional: string[], flags: Flags, json: boolean): Envelope { return runDocument("post", positional, flags, json); }
export function runPage(positional: string[], flags: Flags, json: boolean): Envelope { return runDocument("page", positional, flags, json); }
