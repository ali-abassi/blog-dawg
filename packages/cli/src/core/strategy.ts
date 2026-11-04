import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ARTICLE_BLUEPRINTS } from "./blueprints.js";
import { renderAll, type RenderedSite } from "./build.js";
import { extraPaths } from "./emit.js";
import { loadSite, type Site } from "./site.js";
import { canonicalPath, pagePath } from "./urls.js";

export type StrategyIntent = "" | "informational" | "commercial" | "transactional" | "navigational";
export type StrategyState = "planned" | "draft" | "noindex" | "blocked" | "published";
export interface StrategyTopic {
  id: string; query: string; intent: StrategyIntent; hub: string; post: string; format: string;
  audience: string; angle: string; questions: string[]; evidence: string[]; sources: string[]; resource: string;
}
export interface StrategyPlan { version: 1; topics: StrategyTopic[] }
export interface StrategyTopicState {
  id: string; post: string; query: string; intent: StrategyIntent; hub: string; state: StrategyState;
  path: string; missing: string[]; errors: string[];
}
export interface StrategyOverlap { query: string; intent: StrategyIntent; topics: string[]; posts: string[] }
export interface StrategyUnmappedPost { post: string; title: string; state: StrategyState; path: string }
export interface StrategyHubCoverage { hub: string; name: string; publishedHub: boolean; topics: number; planned: number; publishedPosts: number }
export interface StrategyFinding { code: string; topic: string; post: string; priority: 1 | 2 | 3; message: string; action: string }
export interface StrategyAudit {
  topics: StrategyTopicState[]; overlaps: StrategyOverlap[]; unmappedPosts: StrategyUnmappedPost[];
  hubs: StrategyHubCoverage[]; findings: StrategyFinding[]; nextSteps: StrategyFinding[]; limitations: string[];
}
const TOPIC_KEYS = ["id", "query", "intent", "hub", "post", "format", "audience", "angle", "questions", "evidence", "sources", "resource"];
export const STRATEGY_LIMITATIONS = [
  "Queries are supplied editorial targets, not verified search demand. No search volume, rank forecast or ranking confidence is inferred.",
  "Supplied evidence notes and source URLs have not been checked or independently verified by this audit.",
  "Published means this local renderer retained an article not marked draft/noindex; it does not prove deployment, indexing, search visibility or provider delivery.",
  "Target overlap groups share a normalized query and supplied intent across different existing articles or planned topics. They are review candidates before commissioning, not proof of search cannibalization.",
];
function fail(message: string): never { throw new Error(`strategy.json: ${message}`); }
function obj(value: unknown, where: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail(`${where} must be an object.`);
  return value as Record<string, unknown>;
}
function known(value: Record<string, unknown>, keys: string[], where: string): void {
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`unknown ${where}.${key}.`);
}
function text(value: unknown, where: string, limit: number): string {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) fail(`${where} must be a string no longer than ${limit} characters without control characters.`);
  return value.trim();
}
function texts(value: unknown, where: string, count: number, limit: number): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > count) fail(`${where} must be an array of at most ${count} strings.`);
  return value.map((item) => { const entry = text(item, where, limit); if (!entry) fail(`${where} cannot contain empty entries.`); return entry; });
}
function source(value: string): string {
  if (/[\u0000-\u0020\\<>"`]/.test(value)) fail("sources must be plain HTTP(S) URLs without whitespace or markup.");
  let url: URL;
  try { url = new URL(value); } catch { fail("sources must be valid HTTP(S) URLs."); }
  if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) fail("sources must be HTTP(S) URLs without credentials.");
  return value;
}
export function emptyStrategyTopic(id: string): StrategyTopic {
  return { id, query: "", intent: "", hub: "", post: "", format: "", audience: "", angle: "", questions: [], evidence: [], sources: [], resource: "" };
}
export interface StrategyValidationOptions { allowStaleReferences?: boolean }
export function validateStrategy(value: unknown, site: Site, options: StrategyValidationOptions = {}): StrategyPlan {
  const raw = obj(value, "root"); known(raw, ["version", "topics"], "root");
  if (raw.version !== 1 || !Array.isArray(raw.topics) || raw.topics.length > 1000) fail("version must be 1 and topics an array with at most 1000 entries.");
  const topics = raw.topics.map((entry, index): StrategyTopic => {
    const record = obj(entry, `topics[${index}]`); known(record, TOPIC_KEYS, `topics[${index}]`);
    const id = text(record.id, "id", 80);
    if (!/^[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?$/.test(id)) fail("topic id must be a lowercase hyphenated identifier.");
    const intent = text(record.intent, `${id}.intent`, 20);
    if (!["", "informational", "commercial", "transactional", "navigational"].includes(intent)) fail(`${id}.intent must be informational, commercial, transactional, navigational or empty for a draft gap.`);
    const hub = text(record.hub, `${id}.hub`, 150), post = text(record.post, `${id}.post`, 255), format = text(record.format, `${id}.format`, 50);
    if (hub && !/^[a-z0-9-]+\/[a-z0-9-]+$/.test(hub)) fail(`${id}.hub must be a kind/id hub key.`);
    if (post && !/^[a-z0-9-]+$/.test(post)) fail(`${id}.post must be an article slug without path traversal.`);
    if (!options.allowStaleReferences && hub && !site.config.hubs.some((item) => item.key === hub)) fail(`${id}.hub must reference an existing configured hub.`);
    if (!options.allowStaleReferences && post && !site.posts.some((item) => item.slug === post)) fail(`${id}.post must reference an existing article slug.`);
    if (format && !Object.hasOwn(ARTICLE_BLUEPRINTS, format)) fail(`${id}.format must be an existing article blueprint.`);
    return { id, query: text(record.query, `${id}.query`, 300), intent: intent as StrategyIntent, hub, post, format,
      audience: text(record.audience, `${id}.audience`, 1000), angle: text(record.angle, `${id}.angle`, 2000),
      questions: texts(record.questions, `${id}.questions`, 20, 500), evidence: texts(record.evidence, `${id}.evidence`, 30, 2000),
      sources: texts(record.sources, `${id}.sources`, 30, 2000).map(source), resource: text(record.resource, `${id}.resource`, 1000) };
  });
  if (new Set(topics.map((topic) => topic.id)).size !== topics.length) fail("topic ids must be unique.");
  return { version: 1, topics };
}
export function readStrategy(root: string, site = loadSite(root)): StrategyPlan {
  const file = join(root, "strategy.json");
  if (!existsSync(file)) fail("missing; run blogdawg strategy init or import a plan.");
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) fail("must be a regular file, not a symlink.");
  if (stat.size > 2 * 1024 * 1024) fail("file exceeds 2 MiB.");
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file))); } catch { fail("cannot parse UTF-8 JSON."); }

  return validateStrategy(value, site, { allowStaleReferences: true });
}
export function seedStrategy(site: Site): StrategyPlan {
  return { version: 1, topics: site.posts.map((post) => {
    const id = post.slug.length <= 80 ? post.slug : `${post.slug.slice(0, 68).replace(/-+$/, "")}-${createHash("sha256").update(post.slug).digest("hex").slice(0, 10)}`;
    const topic = emptyStrategyTopic(id);
    topic.post = post.slug;
    topic.hub = [...post.hubs, post.cluster].find((hub) => site.config.hubs.some((entry) => entry.key === hub)) ?? "";
    topic.format = Object.hasOwn(ARTICLE_BLUEPRINTS, post.template) ? post.template : "";

    return topic;
  }) };
}
export function normalizeStrategyQuery(query: string): string { return query.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " "); }
function pathFor(site: Site, slug: string): string { return canonicalPath(site.config, pagePath(site.config, slug)); }
function stateFor(site: Site, rendered: RenderedSite, slug: string): StrategyState {
  if (!slug) return "planned";
  const post = site.posts.find((entry) => entry.slug === slug);
  if (!post) return "blocked";
  if (post.draft) return "draft";
  if (post.noindex) return "noindex";
  return rendered.pages.has(pathFor(site, slug)) ? "published" : "blocked";
}
export function auditStrategy(site: Site, plan: StrategyPlan, rendered = renderAll(site, extraPaths(site))): StrategyAudit {
  plan = validateStrategy(plan, site, { allowStaleReferences: true });
  const findings: StrategyFinding[] = [];
  const add = (priority: 1 | 2 | 3, code: string, topic: StrategyTopic | null, message: string, action: string): void => { findings.push({ priority, code, topic: topic?.id ?? "", post: topic?.post ?? "", message, action }); };
  const required = ["query", "intent", "hub", "format", "audience", "angle", "questions", "evidence", "resource"] as const;
  const topics = plan.topics.map((topic): StrategyTopicState => {
    const state = stateFor(site, rendered, topic.post), path = topic.post ? pathFor(site, topic.post) : "";
    const errors = rendered.report.errors.filter((issue) => issue.path === path).map((issue) => `${issue.code}: ${issue.message}`);
    const missing = required.filter((key) => topic[key].length === 0);
    for (const field of missing) add(["query", "audience", "angle", "evidence"].includes(field) ? 2 : 3, `MISSING-${field.toUpperCase()}`, topic,
      `${topic.id} has no ${field}.`, `Supply ${field} with strategy set ${topic.id}; treat research notes as unverified until checked.`);
    const staleArticle = Boolean(topic.post && !site.posts.some((post) => post.slug === topic.post));
    const staleHub = Boolean(topic.hub && !site.config.hubs.some((hub) => hub.key === topic.hub));
    if (staleHub) add(2, "STALE-HUB", topic, `${topic.id} references a hub that no longer exists: ${topic.hub}.`,
      `Inspect current hubs with blogdawg config get site hubs, then repair only this mapping with blogdawg strategy set ${topic.id} --hub <current-hub> (or an empty value to clear it). Other topics and research stay saved.`);
    if (staleArticle) {
      errors.push(`STALE-ARTICLE: Assigned article ${topic.post} no longer exists.`);
      add(1, "STALE-ARTICLE", topic, `${topic.id} references an article that no longer exists: ${topic.post}.`,
        `Inspect blogdawg list posts, then remap the existing research with blogdawg strategy set ${topic.id} --post <current-slug>, or clear --post with an empty value to plan a replacement. No plan reset is needed.`);
    }
    if (state === "draft") add(2, "REVIEW-DRAFT-ARTICLE", topic, `${topic.post} is a mapped draft that still needs editorial work.`,
      `Review sources and complete the original draft, replace scaffolding with blogdawg post update ${topic.post} --body-file <reviewed-draft.md>, then run blogdawg check. Keep draft status until the review and publication checks pass; publishing remains an explicit decision.`);
    if (state === "planned" && missing.length === 0) add(2, "DRAFT-PLANNED-TOPIC", topic,
      `${topic.id} has planning inputs but no mapped article yet.`,
      `Review and verify the supplied evidence/sources, then run blogdawg strategy brief ${topic.id} and draft an original article that answers its questions. Map the new draft back to this topic; no demand or ranking outcome is assumed.`);
    if (state === "blocked" && !staleArticle) add(1, "BLOCKED-ARTICLE", topic, `${topic.post} was omitted by the actual local renderer.`, errors.length ? `Resolve the article's build/check findings: ${errors.join("; ")}` : "Run blogdawg check and resolve the omitted article and any dependency failures before publishing.");
    if (topic.post && topic.hub && !staleArticle && !staleHub) {
      const post = site.posts.find((entry) => entry.slug === topic.post)!;
      if (!post.hubs.includes(topic.hub) && post.cluster !== topic.hub) add(2, "HUB-MISMATCH", topic, `${topic.post} is not filed under its planned hub ${topic.hub}.`, "Review the intended topic grouping, then update the article hubs or the strategy mapping.");
    }
    return { id: topic.id, post: topic.post, query: topic.query, intent: topic.intent, hub: topic.hub, state, path, missing, errors };
  });
  const groups = new Map<string, StrategyTopic[]>();
  for (const topic of plan.topics) {
    const query = normalizeStrategyQuery(topic.query);
    if (!query || !topic.intent) continue;
    const key = `${topic.intent}:${query}`; groups.set(key, [...groups.get(key) ?? [], topic]);
  }
  const overlaps: StrategyOverlap[] = [];
  for (const group of groups.values()) {
    const posts = [...new Set(group.map((topic) => topic.post).filter(Boolean))];
    const targets = [...new Set(group.map((topic) => topic.post ? `article ${topic.post}` : `planned topic ${topic.id}`))];
    if (targets.length < 2) continue;
    const first = group[0]!;
    const overlap = { query: normalizeStrategyQuery(first.query), intent: first.intent, topics: group.map((topic) => topic.id), posts }; overlaps.push(overlap);
    add(1, "QUERY-OVERLAP", first, `Target overlap review: the same normalized query and intent map to different editorial targets: ${targets.join("; ")}.`, "Compare the planned/existing targets before commissioning more content; consolidate one target or make their reader intent and angles clearly different. Do not infer search cannibalization from this local flag alone.");
  }
  const mapped = new Set(plan.topics.map((topic) => topic.post).filter(Boolean));
  const unmappedPosts = site.posts.filter((post) => !mapped.has(post.slug)).map((post) => ({ post: post.slug, title: post.title, state: stateFor(site, rendered, post.slug), path: pathFor(site, post.slug) }));
  for (const post of unmappedPosts) findings.push({ priority: 2, code: "UNMAPPED-ARTICLE", topic: "", post: post.post, message: `${post.post} has no strategy topic.`, action: `Map its actual reader query, audience and angle with strategy set <id> --post ${post.post}; do not assume the article title is a verified query.` });
  const hubs = site.config.hubs.map((hub): StrategyHubCoverage => {
    const mappedTopics = topics.filter((topic) => topic.hub === hub.key);
    const publishedPosts = new Set(mappedTopics.filter((topic) => topic.state === "published").filter((topic) => {
      const post = site.posts.find((entry) => entry.slug === topic.post)!; return post.hubs.includes(hub.key) || post.cluster === hub.key;
    }).map((topic) => topic.post)).size;
    if (!mappedTopics.length) add(3, "EMPTY-HUB-PLAN", null, `Hub ${hub.key} has no planned topics.`, `Decide whether this hub serves a distinct audience need; plan a useful topic or retire the empty grouping.`);
    return { hub: hub.key, name: hub.name, publishedHub: hub.published, topics: mappedTopics.length, planned: mappedTopics.filter((topic) => topic.state === "planned").length, publishedPosts };
  });
  const nextSteps = [...findings].sort((a, b) => a.priority - b.priority || a.topic.localeCompare(b.topic) || a.post.localeCompare(b.post) || a.code.localeCompare(b.code));
  return { topics, overlaps, unmappedPosts, hubs, findings, nextSteps, limitations: [...STRATEGY_LIMITATIONS] };
}
function md(value: string): string { return value.replace(/([\\`*_{}\[\]<>#|])/g, "\\$1").replace(/\r?\n/g, " "); }
function supplied(value: string): string { return value ? md(value) : "_Not supplied; research/decision needed._"; }
export function strategyBrief(site: Site, plan: StrategyPlan, id: string, audit = auditStrategy(site, plan)): string {
  const topic = plan.topics.find((entry) => entry.id === id);
  if (!topic) fail("brief topic does not exist.");
  const state = audit.topics.find((entry) => entry.id === id), overlaps = audit.overlaps.filter((entry) => entry.topics.includes(id));
  const exact = JSON.stringify(topic, null, 2), longest = Math.max(2, ...[...exact.matchAll(/`+/g)].map((match) => match[0].length)), fence = "`".repeat(longest + 1);
  const sections = topic.format ? ARTICLE_BLUEPRINTS[topic.format] ?? [] : [];
  return [
    `# Content brief: ${topic.id}`, "This is a deterministic planning brief, not a finished article. The query is a supplied editorial target; search demand and ranking potential are not measured. Source links/evidence notes are supplied and unverified.",
    "## Reader and target", `- Target query: ${supplied(topic.query)}`, `- Intent: ${supplied(topic.intent)}`, `- Audience: ${supplied(topic.audience)}`, `- Distinct angle: ${supplied(topic.angle)}`, `- Hub: ${supplied(topic.hub)}`, `- Existing article: ${supplied(topic.post)}`, `- Local article state: ${state?.state ?? "not evaluated"}`,
    "## Questions the article must answer", ...(topic.questions.length ? topic.questions.map((question) => `- [ ] ${md(question)}`) : ["- [ ] Identify the reader's specific questions before drafting."]),
    "## Evidence to verify", ...(topic.evidence.length ? topic.evidence.map((evidence) => `- [ ] Verify this supplied evidence note and record its source/scope: ${md(evidence)}`) : ["- [ ] Gather primary evidence, a worked example and explicit limits; do not invent findings."]),
    "## Supplied sources — not verified", ...(topic.sources.length ? topic.sources.map((url, index) => `- [Source ${index + 1}](<${url}>) — supplied, not checked.`) : ["No source links supplied. Record primary sources as research progresses."]),
    "## Article scaffold", ...(sections.length ? sections.flatMap((section) => [`### ${section}`, "- [ ] Write an original, evidence-backed answer; explain uncertainty and include a useful example."]) : ["- [ ] Choose a supported format before defining the article outline."]),
    "## Infographic brief", `Create one explanatory visual for ${topic.query ? `the target “${md(topic.query)}”` : "the reader's chosen question"}. Make its takeaway serve ${topic.audience ? md(topic.audience) : "the audience, once defined"}. Use only verified article facts; label scope, dates, units and sources where relevant. Choose a process, comparison or checklist that helps understanding. Do not invent metrics. Prepare a readable article image, descriptive alt text, and separately composed Pinterest/X exports with the article URL; sharing is not assumed to improve rankings.`,
    "## Relevant offer brief", `Desired resource: ${supplied(topic.resource)}`, "- [ ] Make the resource complete the article's task rather than interrupt it. Verify it exists, matches the promise and has a working collection/delivery flow before claiming delivery. A plan entry does not configure an offer or subscribe anyone.",
    "## Overlap review", ...(overlaps.length ? overlaps.map((entry) => {
      const targets = [...new Set(entry.topics.map((id) => { const candidate = plan.topics.find((item) => item.id === id)!; return candidate.post ? `article ${candidate.post}` : `planned topic ${candidate.id}`; }))];
      return `- Review target overlap for “${md(entry.query)}” (${entry.intent}): ${targets.map(md).join(", ")}. Decide whether to consolidate or deliberately distinguish the audience task before commissioning; this is not measured cannibalization.`;
    }) : ["No same-query-and-intent overlap across different existing/planned targets was found in the saved plan. This is not an external SERP assessment."]),
    "## Next actions", ...audit.nextSteps.filter((entry) => entry.topic === id || (entry.post === topic.post && topic.post !== "")).map((entry) => `- [ ] P${entry.priority} ${md(entry.action)}`),
    "## Saved plan fields (exact values)", `${fence}json`, exact, fence, "",
  ].join("\n\n");
}
