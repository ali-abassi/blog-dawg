import { loadSite, type Site } from "../core/site.js";
import { UsageError, envelope, resolveRoot, say, type Envelope, type Flags } from "./shared.js";

import { join } from "node:path";
import { listMarkdown } from "../core/content.js";
import { required, splitMatter } from "../core/frontmatter.js";
import { renderBody } from "../core/markdown.js";
import { countWords } from "../core/util.js";
import type { DataRecord } from "../core/types.js";
import { commandFlags, readUtf8File } from "./io.js";

interface Row {
  kind: string;
  slug: string;
  title: string;
  status: string;
  words: number;
  date: string;
  data?: DataRecord;
}

function postRows(site: Site): Row[] {
  return site.posts.map((post) => ({
    kind: "post",
    slug: post.slug,
    title: post.title,
    status: post.draft ? "draft" : post.noindex ? "noindex" : "published",
    words: post.words,
    date: post.date,
  }));
}

function rowRows(site: Site): Row[] {
  return site.rows.map((row) => ({
    kind: `row:${row.family}`,
    slug: `${row.family}/${row.slug}`,
    title: row.title,
    status: row.draft ? "draft" : row.noindex ? "noindex" : "published",
    words: row.words,
    date: row.snapshot,
    data: row.data,
  }));
}

function hubRows(site: Site): Row[] {
  return site.hubs.map((hub) => {
    const published = site.config.hubs.find((entry) => entry.key === hub.key)?.published ?? false;
    return {
      kind: "hub",
      slug: hub.key,
      title: hub.name,
      status: published ? "published" : "queued",
      words: hub.posts.length + hub.rows.length,
      date: "",
    };
  });
}

function authorRows(site: Site): Row[] {
  return site.authors.map((author) => ({
    kind: "author",
    slug: author.id,
    title: author.name,
    status: "published",
    words: author.posts.length,
    date: "",
  }));
}

function pageRows(site: Site): Row[] {
  return listMarkdown(join(site.root, "content", "pages")).map((slug) => {
    const file = join(site.root, "content", "pages", `${slug}.md`), { fields, body } = splitMatter(readUtf8File(file), file);
    return { kind: "page", slug, title: required(fields, "title", file), status: fields.get("draft") === "true" ? "draft" : "published", words: countWords(renderBody(body, file, site.ctaHtml)), date: "" };
  });
}

const GROUPS: Record<string, (site: Site) => Row[]> = {
  posts: postRows,
  rows: rowRows,
  hubs: hubRows,
  authors: authorRows,
  pages: pageRows,
};

function guardScope(scope: string): void {
  if (scope === "all" || scope === "drafts" || GROUPS[scope] !== undefined) return;
  throw new UsageError(`list scope is one of: all, posts, rows, hubs, authors, pages, drafts (got "${scope}").`);
}

function allRows(site: Site): Row[] {
  return [...postRows(site), ...rowRows(site), ...hubRows(site), ...authorRows(site), ...pageRows(site)];
}

function loadScope(site: Site, scope: string): Row[] {
  if (scope === "all") return allRows(site);
  if (scope === "drafts") return [...postRows(site), ...rowRows(site), ...pageRows(site)].filter((row) => row.status !== "published");
  const loader = GROUPS[scope] as (site: Site) => Row[];
  return loader(site);
}

export function runList(positional: string[], flags: Flags, json: boolean): Envelope {
  commandFlags(flags, "list");
  if (positional.length > 1) throw new UsageError("list takes one scope.");
  const root = resolveRoot(flags);
  const first = positional[0];
  const scope = first === undefined ? "all" : first;
  guardScope(scope);
  const out = envelope("list");
  const list = loadScope(loadSite(root), scope);
  out.data = { scope, count: list.length };
  out.data.rows = list.map((row) => ({ ...row }));
  for (const row of list) {
    say(json, `${row.status.padEnd(9)} ${row.kind.padEnd(12)} ${row.slug} — ${row.title} (${row.words} words)`);
  }
  return out;
}
