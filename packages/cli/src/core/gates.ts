import { existsSync, statSync } from "node:fs";
import { PLACEHOLDER_DESCRIPTION, PLACEHOLDER_HOW_MADE, SAMPLE_DESCRIPTION } from "./blueprints.js";
import { localCoverFile } from "./cover.js";
import { canonicalPath, pagePath } from "./urls.js";
import { tokensOf } from "./util.js";
import type { BlogConfig, FamilyMinimums, GateIssue, GateReport, GeneratedRow, Post } from "./types.js";
import type { Site } from "./site.js";

export interface PageRef {
  kind: string;
  key: string;
  rel: string;
  title: string;
  description: string;
  urlPath: string;
  html: string;
  words: number;
  draft: boolean;
  family: string;
}

function issue(code: string, path: string, message: string): GateIssue {
  return { code, message, path };
}

function postRef(config: BlogConfig, post: Post): PageRef {
  return {
    kind: "post", key: post.slug, rel: post.slug, title: post.title, description: post.description,
    urlPath: canonicalPath(config, pagePath(config, post.slug)), html: post.html,
    words: post.words, draft: post.draft || post.noindex, family: post.template,
  };
}

function rowRef(config: BlogConfig, row: GeneratedRow): PageRef {
  return {
    kind: "row", key: `${row.family}/${row.slug}`, rel: row.path, title: row.title, description: row.description,
    urlPath: canonicalPath(config, pagePath(config, row.path)), html: row.html,
    words: row.words, draft: row.draft || row.noindex, family: row.family,
  };
}

export function collectRefs(site: Site): PageRef[] {
  const refs = [
    ...site.posts.map((post) => postRef(site.config, post)),
    ...site.rows.map((row) => rowRef(site.config, row)),
  ];
  for (const hub of site.hubs) {
    refs.push({
      kind: "hub", key: hub.key, rel: hub.key, title: hub.name, description: hub.blurb,
      urlPath: canonicalPath(site.config, pagePath(site.config, hub.key)), html: "",
      words: 0, draft: false, family: "",
    });
  }
  for (const page of site.pages) {
    refs.push({
      kind: "page", key: page.slug, rel: page.slug, title: page.title, description: page.description,
      urlPath: canonicalPath(site.config, pagePath(site.config, page.slug)), html: page.html,
      words: page.words, draft: false, family: "page",
    });
  }
  return refs;
}

function dupGate(refs: PageRef[], field: "title" | "description", code: string): GateIssue[] {
  const seen = new Map<string, PageRef>();
  const issues: GateIssue[] = [];
  for (const ref of refs) {
    if (ref.draft) continue;
    const normalized = ref[field].toLowerCase().replace(/\s+/g, " ").trim();
    if (normalized === "") continue;
    const first = seen.get(normalized);
    if (first) issues.push(issue(code, ref.urlPath, `same ${field} as ${first.urlPath}.`));
    else seen.set(normalized, ref);
  }
  return issues;
}

interface ComparableRef {
  ref: PageRef;
  title: Set<string>;
  description: Set<string>;
  body: Set<string>;
  bodyLength: number;
}

function comparableRef(ref: PageRef): ComparableRef {
  const text = stripTags(ref.html);
  return { ref, title: new Set(tokensOf(ref.title)), description: new Set(tokensOf(ref.description)), body: new Set(tokensOf(text)), bodyLength: text.length };
}

function similar(left: Set<string>, right: Set<string>, threshold: number): boolean {
  const [small, large] = left.size <= right.size ? [left, right] : [right, left];
  if (large.size === 0) return true;
  if (small.size / large.size < threshold) return false;
  let shared = 0;
  for (const token of small) if (large.has(token)) shared += 1;
  return shared / (small.size + large.size - shared) >= threshold;
}

function pairIssues(a: ComparableRef, b: ComparableRef, issues: GateIssue[]): void {
  const left = a.ref, right = b.ref;
  if (left.family !== "" && left.family === right.family) {
    if (similar(a.title, b.title, 0.85)) issues.push(issue("NEAR-DUP", right.urlPath, `title near-duplicate of ${left.urlPath} in family ${left.family}.`));
    if (similar(a.description, b.description, 0.85)) issues.push(issue("NEAR-DUP", right.urlPath, `description near-duplicate of ${left.urlPath} in family ${left.family}.`));
  }
  if (a.bodyLength > 200 && similar(a.body, b.body, 0.92)) issues.push(issue("NEAR-DUP", right.urlPath, `body near-duplicate of ${left.urlPath} — review for originality.`));
}

export function nearDupGate(refs: PageRef[]): GateIssue[] {
  const issues: GateIssue[] = [];
  const actives = refs.filter((ref) => !ref.draft).map(comparableRef);
  type Index = { counts: Map<string, number>; postings: Map<string, number[]> };
  const title = new Map<string, Index>();
  const description = new Map<string, Index>();
  const body: Index = { counts: new Map(), postings: new Map() };
  const group = (index: Map<string, Index>, family: string): Index => {
    let entries = index.get(family);
    if (!entries) { entries = { counts: new Map(), postings: new Map() }; index.set(family, entries); }
    return entries;
  };
  const count = (index: Index, tokens: Set<string>): void => {
    for (const token of tokens) index.counts.set(token, (index.counts.get(token) ?? 0) + 1);
  };
  for (const item of actives) {
    if (item.ref.family) {
      count(group(title, item.ref.family), item.title);
      count(group(description, item.ref.family), item.description);
    }
    count(body, item.body);
  }
  const prefix = (index: Index, tokens: Set<string>, threshold: number): string[] => {
    if (!tokens.size) return [""];
    return [...tokens].sort((a, b) => (index.counts.get(a) ?? 0) - (index.counts.get(b) ?? 0) || (a < b ? -1 : a > b ? 1 : 0))
      .slice(0, tokens.size - Math.ceil(threshold * tokens.size - 1e-12) + 1);
  };
  const add = (index: Index, tokens: Set<string>, threshold: number, i: number): void => {
    for (const token of prefix(index, tokens, threshold)) {
      const entries = index.postings.get(token) ?? [];
      entries.push(i);
      index.postings.set(token, entries);
    }
  };
  for (const [i, item] of actives.entries()) {
    if (item.ref.family) {
      add(group(title, item.ref.family), item.title, 0.85, i);
      add(group(description, item.ref.family), item.description, 0.85, i);
    }
    add(body, item.body, 0.92, i);
  }
  for (let i = 0; i < actives.length; i += 1) {
    const a = actives[i];
    if (!a) continue;
    const candidates = new Set<number>();
    const collect = (index: Index | undefined, tokens: Set<string>, field: "title" | "description" | "body", threshold: number): void => {
      if (!index) return;
      for (const token of prefix(index, tokens, threshold)) {
        for (const j of index.postings.get(token) ?? []) {
          if (j <= i) continue;
          const b = actives[j];
          if (!b) continue;
          const size = b[field].size;
          if (Math.max(tokens.size, size) === 0 || Math.min(tokens.size, size) / Math.max(tokens.size, size) >= threshold) candidates.add(j);
        }
      }
    };
    if (a.ref.family) {
      collect(title.get(a.ref.family), a.title, "title", 0.85);
      collect(description.get(a.ref.family), a.description, "description", 0.85);
    }
    if (a.bodyLength > 200) collect(body, a.body, "body", 0.92);
    for (const j of [...candidates].sort((x, y) => x - y)) {
      const b = actives[j];
      if (b) pairIssues(a, b, issues);
    }
  }
  return issues;
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function countExamples(html: string): number {
  return Math.floor((html.match(/bk-example-title/g) ?? []).length);
}

function thinIssues(site: Site, ref: PageRef): GateIssue[] {
  const floor = floorFor(site, ref);
  const issues: GateIssue[] = [];
  if (ref.words < floor.words) {
    issues.push(issue("THIN", ref.urlPath, `${ref.words} words, below the ${floor.words}-word floor for ${floor.name}.`));
  }
  if (ref.kind === "row" && countExamples(ref.html) < floor.examples) {
    issues.push(issue("THIN", ref.urlPath, `${countExamples(ref.html)} example cards, below the ${floor.examples} minimum.`));
  }
  return issues;
}

function thinGate(site: Site, refs: PageRef[]): GateIssue[] {
  const issues: GateIssue[] = [];
  for (const ref of refs) {
    if (!ref.draft && ref.kind !== "hub") issues.push(...thinIssues(site, ref));
  }
  return issues;
}

function familyMinimums(site: Site, family: string): FamilyMinimums {
  const found = site.families.find((entry) => entry.name === family);
  if (!found) return { minWords: 600, minExamples: 3, uniqueDataRatio: 0.4 };
  return found.minimums;
}

function rowFloor(site: Site, ref: PageRef): { words: number; examples: number; name: string } {
  const minimums = familyMinimums(site, ref.family);
  return { words: minimums.minWords, examples: minimums.minExamples, name: `family ${ref.family}` };
}

function overrideWords(override: FamilyMinimums | undefined, fallback: number): number {
  if (!override) return fallback;
  return override.minWords;
}

function pageFloor(site: Site): { words: number; examples: number; name: string } {
  return { words: overrideWords(site.config.templateMinimums.page, 50), examples: 0, name: "static page" };
}

function postFloor(site: Site, ref: PageRef): { words: number; examples: number; name: string } {
  return { words: overrideWords(site.config.templateMinimums[ref.family], 300), examples: 0, name: `template ${ref.family}` };
}

function floorFor(site: Site, ref: PageRef): { words: number; examples: number; name: string } {
  if (ref.kind === "row") return rowFloor(site, ref);
  if (ref.kind === "page") return pageFloor(site);
  return postFloor(site, ref);
}

export function boilerplateRatio(titles: string[]): number {
  if (titles.length < 2) return 0;
  const holders = new Map<string, number>();
  let total = 0;
  for (const title of titles) {
    const tokens = new Set(tokensOf(title));
    total += tokens.size;
    for (const token of tokens) holders.set(token, (holders.get(token) ?? 0) + 1);
  }
  let shared = 0;
  for (const count of holders.values()) if (count > titles.length / 2) shared += count;
  return total === 0 ? 0 : shared / total;
}

function pushGroup(families: Map<string, PageRef[]>, ref: PageRef): void {
  const group = families.get(ref.family) ?? [];
  group.push(ref);
  families.set(ref.family, group);
}

function groupRows(refs: PageRef[]): Map<string, PageRef[]> {
  const families = new Map<string, PageRef[]>();
  for (const ref of refs) {
    if (ref.draft || ref.family === "" || ref.kind !== "row") continue;
    pushGroup(families, ref);
  }
  return families;
}

function groupPath(group: PageRef[], family: string): string {
  const first = group[0];
  if (!first) return family;
  return first.urlPath;
}

function boilerplateGate(refs: PageRef[]): GateIssue[] {
  const issues: GateIssue[] = [];
  for (const [family, group] of groupRows(refs)) {
    const ratio = boilerplateRatio(group.map((ref) => ref.title));
    if (group.length > 1 && ratio > 0.6) {
      issues.push(issue("BOILERPLATE", groupPath(group, family), `${Math.round(ratio * 100)}% of title tokens shared across ${family} — vary the informative part.`));
    }
  }
  return issues;
}

function refIssues(keys: string[], known: Set<string>, where: string, kind: string): GateIssue[] {
  const issues: GateIssue[] = [];
  for (const key of keys) {
    if (!known.has(key)) issues.push(issue("SCHEMA", where, `${kind} "${key}" is not in blog.config.json.`));
  }
  return issues;
}

function postRefIssues(site: Site, post: Post): GateIssue[] {
  const hubs = [...post.hubs, post.cluster].filter((key) => key !== "guides");
  return [
    ...refIssues(post.authors, new Set(site.config.authors.map((author) => author.id)), post.slug, "author"),
    ...refIssues(hubs, new Set(site.config.hubs.map((hub) => hub.key)), post.slug, "hub"),
  ];
}

// An unknown author or hub on a draft is a warning (contentWarnings): it stops nothing yet.
function postSchemaIssues(site: Site, post: Post): GateIssue[] {
  const issues = post.draft ? [] : postRefIssues(site, post);
  if (post.title === "" || post.description === "") issues.push(issue("SCHEMA", post.slug, "needs title + description for its BlogPosting markup."));
  return issues;
}

function rowSchemaIssues(row: GeneratedRow, hubKeys: Set<string>): GateIssue[] {
  const issues = refIssues(row.hubs, hubKeys, row.path, "hub");
  if (row.title === "" || row.description === "") issues.push(issue("SCHEMA", row.path, "needs a composed title + description."));
  return issues;
}

function schemaInputGate(site: Site): GateIssue[] {
  const hubKeys = new Set(site.config.hubs.map((hub) => hub.key));
  return [
    ...site.posts.flatMap((post) => postSchemaIssues(site, post)),
    ...site.rows.flatMap((row) => rowSchemaIssues(row, hubKeys)),
  ];
}

const STAT_PATTERN = /\d[\d,]*(?:\.\d+)?\s*(%|percent|\$|USD|days|ads|posts|brands|x\b)|\$\d[\d,]*/g;
const YEAR_PATTERN = /^(19|20)\d\d$/;
const MAX_COVER_BYTES = 200 * 1024;

function unsourcedStats(row: GeneratedRow): string[] {
  const stats = stripTags(row.html).match(STAT_PATTERN) ?? [];
  return stats.map((stat) => stat.trim()).filter((stat) => !YEAR_PATTERN.test(stat));
}

function provenanceIssues(row: GeneratedRow): GateIssue[] {
  if (row.draft || row.noindex || row.sources.length > 0) return [];
  const real = unsourcedStats(row);
  if (real.length === 0) return [];
  return [issue("NO-PROVENANCE", row.path, `statistics (${real.slice(0, 3).join(", ")}) without row sources.`)];
}

function provenanceGate(site: Site): GateIssue[] {
  return site.rows.flatMap(provenanceIssues);
}

function slugGate(refs: PageRef[]): GateIssue[] {
  const issues: GateIssue[] = [];
  for (const ref of refs) {
    const slug = ref.key.split("/").pop() ?? "";
    if (/^\d+$/.test(slug)) issues.push(issue("BAD-SLUG", ref.urlPath, `slug "${slug}" is numeric-only — use descriptive words.`));
  }
  return issues;
}

function isFuture(post: Post, today: string): boolean {
  return post.date > today || post.updated > today;
}

function staleIssues(post: Post, today: string): GateIssue[] {
  if (isFuture(post, today)) return [issue("STALE-DATE", post.slug, "date/updated is in the future.")];
  if (!post.draft && post.updated < post.mtime) {
    return [issue("STALE-DATE", post.slug, `content changed ${post.mtime} but updated is ${post.updated}.`)];
  }
  return [];
}

function staleGate(site: Site): GateIssue[] {
  // Posts carry the writer's local date, and a build host may run in another zone: a date is
  // in the future only when no zone (up to UTC+14) has reached it.
  const today = new Date(Date.now() + 14 * 3600000).toISOString().slice(0, 10);
  return site.posts.flatMap((post) => staleIssues(post, today));
}

function dupPathGate(refs: PageRef[]): GateIssue[] {
  const seen = new Map<string, PageRef>();
  const issues: GateIssue[] = [];
  for (const ref of refs) {
    if (ref.draft) continue;
    const first = seen.get(ref.urlPath);
    if (first) issues.push(issue("DUP-PATH", ref.urlPath, `output path collision with ${first.kind} ${first.key}.`));
    else seen.set(ref.urlPath, ref);
  }
  return issues;
}

function coverWarning(post: Post): GateIssue[] {
  if (post.cover !== "") return [];
  return [issue("NO-COVER", post.slug, "no cover image — share cards fall back to the generated OG image.")];
}

function isRemoteCover(cover: string): boolean {
  return /^https?:\/\//i.test(cover);
}

function localCoverSize(file: string): number {
  if (file === "" || !existsSync(file)) return 0;
  const asset = statSync(file);
  return asset.isFile() ? asset.size : 0;
}

function coverPerformanceWarning(site: Site, post: Post): GateIssue[] {
  if (isRemoteCover(post.cover)) {
    return [issue("REMOTE-COVER", post.slug, "cover is served from another host; download it into static/covers so its size is known and cached")];
  }
  const file = localCoverFile(site, post.cover);
  const size = localCoverSize(file);
  if (size <= MAX_COVER_BYTES) return [];
  const sizeKb = Math.ceil(size / 1024);
  return [issue("HEAVY-COVER", post.slug, `cover is ${sizeKb} KB (limit 200 KB); convert to WebP ~1200px`)];
}

function howMadeWarning(post: Post): GateIssue[] {
  if (post.template === "essay" || post.howMade !== "") return [];
  return [issue("NO-HOWMADE", post.slug, "templated post without a howMade method note.")];
}

function placeholderWarning(post: Post): GateIssue[] {
  const issues: GateIssue[] = [];
  if ([PLACEHOLDER_DESCRIPTION, SAMPLE_DESCRIPTION].includes(post.description)) issues.push(issue("PLACEHOLDER", post.slug, "description is still the scaffold text; say what this post delivers."));
  if (post.howMade === PLACEHOLDER_HOW_MADE) issues.push(issue("PLACEHOLDER", post.slug, "howMade is still the scaffold text; say how you made this post."));
  return issues;
}

function postWarnings(site: Site, post: Post): GateIssue[] {
  if (post.draft || post.noindex) return [];
  return [...coverWarning(post), ...coverPerformanceWarning(site, post), ...howMadeWarning(post), ...placeholderWarning(post)];
}

function authorWarnings(author: { id: string; avatar: string; bio: string }): GateIssue[] {
  if (author.avatar !== "" && author.bio !== "") return [];
  return [issue("THIN-AUTHOR", author.id, "author needs an avatar + bio for E-E-A-T.")];
}

function hubWarnings(hub: { key: string; posts: Post[]; rows: GeneratedRow[] }): GateIssue[] {
  const entries = hub.posts.length + hub.rows.length;
  if (entries === 0 || entries >= 3) return [];
  return [issue("THIN-HUB", hub.key, "hub has fewer than 3 entries.")];
}

function contentWarnings(site: Site): GateIssue[] {
  return [
    ...site.posts.flatMap((post) => post.draft ? postRefIssues(site, post) : []),
    ...site.posts.flatMap((post) => postWarnings(site, post)),
    ...site.authors.flatMap(authorWarnings),
    ...site.hubs.flatMap(hubWarnings),
  ];
}

function normalizePaths(refs: PageRef[], issues: GateIssue[]): GateIssue[] {
  const byRel = new Map<string, string>();
  for (const ref of refs) {
    byRel.set(ref.rel, ref.urlPath);
    byRel.set(ref.key, ref.urlPath);
  }
  return issues.map((item) => ({ ...item, path: byRel.get(item.path) ?? item.path }));
}

export function contentGates(site: Site): GateReport {
  const refs = collectRefs(site);
  const errors = [
    ...dupGate(refs, "title", "DUP-TITLE"),
    ...dupGate(refs, "description", "DUP-DESC"),
    ...nearDupGate(refs),
    ...thinGate(site, refs),
    ...boilerplateGate(refs),
    ...schemaInputGate(site),
    ...provenanceGate(site),
    ...slugGate(refs),
    ...staleGate(site),
    ...dupPathGate(refs),
  ];
  return { errors: normalizePaths(refs, errors), warnings: normalizePaths(refs, contentWarnings(site)) };
}
