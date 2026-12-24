import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseCsv } from "./components.js";
import { checkSlug, isoDate, listOf, required, splitMatter } from "./frontmatter.js";
import { extractFaq, renderBody } from "./markdown.js";
import { countWords } from "./util.js";
import type { AuthorPage, BlogConfig, DataRecord, DataValue, Post, StaticPage } from "./types.js";

const WORDS_PER_MINUTE = 230;

export function listMarkdown(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .map((name) => name.slice(0, -3))
    .sort();
}

/** Whether git could know anything about this folder. Outside a repository, asking it is a wasted process. */
function underGit(dir: string): boolean {
  if (process.env["GIT_DIR"]) return true;
  for (let at = resolve(dir); ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return true;
    if (at === dirname(at)) return false;
  }
}

export function fileMtime(path: string): string {
  const absolute = resolve(path);
  try {
    const logged = !underGit(dirname(absolute)) ? "" : execFileSync("git", ["log", "-1", "--format=%cs", "--", absolute], {
      cwd: dirname(absolute), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(logged)) return logged;
  } catch {

  }
  return statSync(absolute).mtime.toISOString().slice(0, 10);
}

/** When each article was last edited after it first appeared in git, by slug, from one `git log`.
 *  Adding a file is not an edit: a copied folder, a squashed release or a shallow CI clone adds
 *  every article at once, whatever its real dates. */
export function revisionDates(dir: string): Map<string, string> {
  const dates = new Map<string, string>();
  if (!underGit(dir)) return dates;
  let log = "";
  try {
    log = execFileSync("git", ["log", "--diff-filter=M", "--format=@%cs", "--name-only", "--relative", "--", "."], {
      cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 256 * 1024 * 1024,
    });
  } catch {
    return dates;
  }
  let date = "";
  for (const line of log.split("\n")) {
    if (line.startsWith("@")) date = line.slice(1);
    else if (line.endsWith(".md") && !dates.has(line.slice(0, -3))) dates.set(line.slice(0, -3), date);
  }
  return dates;
}

function hubRefs(fields: Map<string, string>, where: string): string[] {
  const hubs = listOf(fields, "hubs");
  for (const hub of hubs) {
    if (!/^[a-z0-9-]+\/[a-z0-9-]+$/.test(hub)) throw new Error(`${where}: hubs are "kind/<id>", got "${hub}".`);
  }
  return hubs;
}

function field(fields: Map<string, string>, key: string, fallback: string): string {
  return fields.get(key) ?? fallback;
}

function postNoindex(fields: Map<string, string>): boolean {
  return fields.get("noindex") === "true" || fields.get("draft") === "true";
}

function postAuthors(fields: Map<string, string>): string[] {
  return listOf(fields, "author").concat(listOf(fields, "authors")).filter((id, order, all) => all.indexOf(id) === order);
}

export function parsePost(slug: string, source: string, where: string, mtime: string, ctaHtml: string): Post {
  checkSlug(slug, where);
  const { fields, body } = splitMatter(source, where);
  const date = isoDate(required(fields, "date", where), where);
  const updated = field(fields, "updated", date);
  isoDate(updated, where);
  const html = renderBody(body, where, ctaHtml);
  const words = countWords(html);
  return {
    slug,
    title: required(fields, "title", where),
    description: required(fields, "description", where),
    date,
    updated,
    html,
    source: body,
    words,
    minutes: Math.max(1, Math.round(words / WORDS_PER_MINUTE)),
    cluster: field(fields, "cluster", "guides"),
    hubs: hubRefs(fields, where),
    template: field(fields, "template", "essay"),
    tags: listOf(fields, "tags"),
    authors: postAuthors(fields),
    faq: extractFaq(html),
    draft: fields.get("draft") === "true",
    noindex: postNoindex(fields),
    featured: fields.get("featured") === "true",
    popular: fields.get("popular") === "true",
    canonicalUrl: field(fields, "canonicalUrl", ""),
    cover: field(fields, "cover", ""),
    coverAlt: field(fields, "coverAlt", ""),
    textCover: fields.get("coverKind") === "text",
    howMade: field(fields, "howMade", ""),
    mtime,
  };
}

export function loadPosts(root: string, ctaHtml: string): Post[] {
  const dir = join(root, "content", "posts");
  const slugs = listMarkdown(dir);
  const revised = slugs.length ? revisionDates(dir) : new Map<string, string>();
  return slugs.map((slug) => {
    const path = join(dir, `${slug}.md`);
    return parsePost(slug, readFileSync(path, "utf8"), `content/posts/${slug}.md`, revised.get(slug) ?? "", ctaHtml);
  });
}

export function loadAuthorPages(root: string, config: BlogConfig, posts: Post[], ctaHtml: string): AuthorPage[] {
  return config.authors.map((author) => {
    const path = join(root, "authors", `${author.id}.md`);
    let html = "";
    if (existsSync(path)) {
      const { body } = splitMatter(readFileSync(path, "utf8"), `authors/${author.id}.md`);
      html = renderBody(body, `authors/${author.id}.md`, ctaHtml);
    }
    const mine = posts.filter((post) => post.authors.includes(author.id) || (post.authors.length === 0 && author.id === defaultAuthorId(config)));
    return { ...author, html, posts: mine };
  });
}

export function defaultAuthorId(config: BlogConfig): string {
  return config.authors.length === 1 ? (config.authors[0]?.id ?? "") : "";
}

export function loadStaticPages(root: string, ctaHtml: string): StaticPage[] {
  const dir = join(root, "content", "pages");
  return listMarkdown(dir).flatMap((slug) => {
    checkSlug(slug, `content/pages/${slug}.md`);
    const { fields, body } = splitMatter(readFileSync(join(dir, `${slug}.md`), "utf8"), `content/pages/${slug}.md`);
    if (fields.get("draft") === "true") return [];
    const html = renderBody(body, `content/pages/${slug}.md`, ctaHtml);
    return [{
      slug,
      title: required(fields, "title", `content/pages/${slug}.md`),
      description: required(fields, "description", `content/pages/${slug}.md`),
      html,
      words: countWords(html),
    }];
  });
}

type JsonIn = string | number | boolean | null | JsonIn[] | { [key: string]: JsonIn | undefined };

function dataScalar(value: JsonIn, where: string): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  throw new Error(`${where}: dataset values are strings, numbers, or one-level lists.`);
}

function rowEntries(value: JsonIn, where: string): [string, JsonIn | undefined][] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${where}: dataset rows are objects.`);
  }
  const entries = Object.entries(value);
  for (const [key] of entries) if (["__proto__", "constructor", "prototype"].includes(key)) throw new Error(`${where}: unsafe dataset field ${key}.`);
  return entries;
}

function dataRecord(value: JsonIn, where: string): DataRecord {
  const out: DataRecord = {};
  for (const [key, entry] of rowEntries(value, where)) {
    if (entry === undefined || entry === null) continue;
    out[key] = dataField(entry, where);
  }
  return out;
}

function dataField(value: JsonIn, where: string): DataValue {
  if (Array.isArray(value)) return dataItems(value, where);
  if (typeof value === "object" && value !== null) return [shallowRecord(value, where)];
  return dataScalar(value, where);
}

function shallowRecord(value: { [key: string]: JsonIn | undefined }, where: string): DataRecord {
  const out: DataRecord = {};
  for (const [key, entry] of rowEntries(value, where)) {
    if (entry === undefined || entry === null) continue;
    out[key] = Array.isArray(entry) ? entry.map((item) => dataScalar(item, where)) : dataScalar(entry, where);
  }
  return out;
}

function dataItems(value: JsonIn[], where: string): string[] | DataRecord[] {
  if (value.every((entry) => typeof entry !== "object" || entry === null)) {
    return value.filter((entry) => entry !== null).map((entry) => dataScalar(entry as string | number | boolean, where));
  }
  if (!value.every(entry => typeof entry === "object" && entry !== null && !Array.isArray(entry))) throw new Error(`${where}: dataset lists must contain only records or only scalar values.`);
  return value.map(entry => shallowRecord(entry as { [key: string]: JsonIn | undefined }, where));
}

export function loadDataset(path: string): DataRecord[] {
  const where = path;
  if (path.endsWith(".csv")) return loadCsvDataset(path);
  return parseDatasetJson(readFileSync(path, "utf8"), where);
}

export function parseDatasetJson(text: string, where: string): DataRecord[] {
  const parsed: JsonIn = JSON.parse(text);
  if (Array.isArray(parsed)) return parsed.map((row) => dataRecord(row, where));
  return [dataRecord(parsed, where)];
}

function loadCsvDataset(path: string): DataRecord[] {
  const rows = parseCsv(readFileSync(path, "utf8"));
  if (rows.length < 2) throw new Error(`${path}: a CSV dataset needs a header row and data rows.`);
  const header = rows[0] ?? [];
  if (header.some(key => key.trim() === "" || ["__proto__", "constructor", "prototype"].includes(key)) || new Set(header).size !== header.length) throw new Error(`${path}: CSV header names must be nonempty, unique and safe.`);
  return rows.slice(1).map((cells) => {
    if (cells.length !== header.length) throw new Error(`${path}: CSV row has ${cells.length} cells; expected ${header.length}.`);
    const row: DataRecord = {};
    header.forEach((key, index) => {
      row[key] = cells[index] ?? "";
    });
    return row;
  });
}

export function rowStrings(row: DataRecord): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(row)) {
    if (typeof value === "string") out[key] = value;
  }
  return out;
}
