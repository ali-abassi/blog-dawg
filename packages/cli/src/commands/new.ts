import { PLACEHOLDER_DESCRIPTION, articleBlueprint } from "../core/blueprints.js";
import { join } from "node:path";
import { loadDataset, parseDatasetJson } from "../core/content.js";
import { familyByName, familyTemplate, renderRow, resolveFamilies } from "../core/family.js";
import { contentGates } from "../core/gates.js";
import { loadConfig } from "../core/config.js";
import { loadSite, themeDir } from "../core/site.js";
import { canonicalPath, pagePath } from "../core/urls.js";
import { localDate, slugifyText } from "../core/util.js";
import type { DataRecord } from "../core/types.js";
import { UsageError, envelope, flag, requireFlag, resolveRoot, say, type Envelope, type Flags } from "./shared.js";

import { commandFlags, readUtf8File, writeNewFile } from "./io.js";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function frontmatterLines(title: string, author: string, hub: string, template: string): string[] {
  const authorLine = author === "" ? [] : [`author: ${author}`];
  const hubLine = hub === "" ? [] : [`hubs: ${hub}`];
  return [
    "---",
    `title: ${title}`,
    `description: ${PLACEHOLDER_DESCRIPTION}`,
    `date: ${localDate()}`,
    ...authorLine,
    ...hubLine,
    `template: ${template}`,
    ...(template === "essay" ? [] : ["howMade: Describe your actual research or testing method before publishing."]),
    "draft: true",
    "---",
    "",
    articleBlueprint(template),
    "",
  ];
}

function guardSlug(slug: string): void {
  if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 200) return;
  throw new UsageError(`--slug is lowercase words joined by hyphens, got "${slug}".`);
}

function runNewPost(root: string, flags: Flags, json: boolean, out: Envelope): Envelope {
  commandFlags(flags, "new post", ["title", "slug", "author", "hub", "template"]);
  const config = loadConfig(root), title = requireFlag(flags, "title", "new post");
  if (!title.trim() || /[\r\n\0]/.test(title)) throw new UsageError("Post title must be a nonempty single line.");
  const author = flag(flags, "author", config.authors[0]?.id ?? ""), hub = flag(flags, "hub", config.hubs[0]?.key ?? "");
  if (!config.authors.some((entry) => entry.id === author)) throw new UsageError("Post author must be a configured author id.");
  if (hub && !config.hubs.some((entry) => entry.key === hub)) throw new UsageError("Post hub must be a configured hub key.");
  const slug = flag(flags, "slug", slugifyText(title));
  if (!slug) throw new UsageError("Cannot make a file name from this title; pass --slug (lowercase words joined by hyphens).");
  guardSlug(slug);
  const path = join(root, "content", "posts", `${slug}.md`);
  const body = frontmatterLines(title, author, hub, flag(flags, "template", "essay")).join("\n");
  writeNewFile(path, body);
  out.data = { file: `content/posts/${slug}.md`, slug };
  say(json, `Blog Dawg: draft content/posts/${slug}.md.`);
  return out;
}

function loadSingleRow(data: string): DataRecord {
  const inline = data.trim().startsWith("{");
  if (!inline) readUtf8File(data);
  const rows = inline ? parseDatasetJson(data, "--data") : loadDataset(data);
  if (rows.length !== 1) throw new UsageError(`new page takes one object; ${data} holds ${rows.length} rows — use generate for datasets.`);
  return rows[0] as DataRecord;
}

function runNewPage(root: string, flags: Flags, json: boolean, out: Envelope): Envelope {
  commandFlags(flags, "new page", ["template", "data", "slug"]);
  const template = requireFlag(flags, "template", "new page");
  const data = requireFlag(flags, "data", "new page");
  const config = loadConfig(root);
  const families = resolveFamilies(config);
  const family = familyByName(families, template);
  const row = loadSingleRow(data);
  const templateText = familyTemplate(themeDir(), root, family);
  const slug = flag(flags, "slug", renderRow(family, row, templateText, today()).slug);
  guardSlug(slug);
  const stored = { ...row, slug, draft: "true" };
  const rendered = renderRow(family, stored, templateText, today());
  writeNewFile(join(root, "content", "generated", family.name, `${slug}.json`), `${JSON.stringify(stored, null, 2)}\n`);
  const urlPath = canonicalPath(config, pagePath(config, rendered.urlPath));
  out.data = { file: `content/generated/${family.name}/${slug}.json`, path: urlPath, title: rendered.title };
  return reportPageVerdict(root, urlPath, family.name, slug, json, out);
}

function sayPageVerdict(json: boolean, family: string, slug: string, urlPath: string, mine: { code: string; message: string }[]): void {
  say(json, `Blog Dawg: draft content/generated/${family}/${slug}.json → ${urlPath}.`);
  for (const error of mine) say(json, `  error ${error.code}: ${error.message}`);
  if (mine.length === 0) say(json, "  gates pass — drop draft to publish.");
}

function reportPageVerdict(root: string, urlPath: string, family: string, slug: string, json: boolean, out: Envelope): Envelope {
  const report = contentGates(loadSite(root));
  const mine = report.errors.filter((error) => error.path === urlPath);
  out.errors.push(...mine);
  out.warnings.push(...report.warnings.filter((warning) => warning.path === urlPath).map((warning) => `${warning.code} ${warning.path}: ${warning.message}`));
  sayPageVerdict(json, family, slug, urlPath, mine);
  return out;
}

export function runNew(positional: string[], flags: Flags, json: boolean): Envelope {
  if (positional.length > 1) throw new UsageError("new takes one kind: post or page.");
  const root = resolveRoot(flags);
  const kind = positional[0] ?? "";
  if (kind === "post") return runNewPost(root, flags, json, envelope("new post"));
  if (kind === "page") return runNewPage(root, flags, json, envelope("new page"));
  throw new UsageError('new needs a kind: "new post ..." or "new page ...".');
}
