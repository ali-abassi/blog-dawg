import type { RenderedSite } from "./build.js";
import type { Site } from "./site.js";
import type { DataRecord, GeneratedRow } from "./types.js";
import { canonicalPath, pagePath } from "./urls.js";

export interface ComparisonEvidence { claim: string; url: string; date: string; reviewer: string }
export interface ComparisonReview { version: 1; methodology: string; verdict: string; limitations: string[]; items: { slug: string; evidence: ComparisonEvidence[] }[] }
export interface ComparisonItem { slug: string; title: string; url: string; description: string; bestFor: string; pricing: string; facts: { label: string; value: string }[]; snapshot: string; sources: string[]; evidence: ComparisonEvidence[] }
export interface Comparison { family: string; title: string; items: ComparisonItem[]; review: ComparisonReview | null; markdown: string }

function invalid(message: string): never { throw new Error(`Comparison: ${message}`); }
function object(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && !Array.isArray(value); }
function exact(value: Record<string, unknown>, keys: string[], where: string): void { if (Object.keys(value).some(key => !keys.includes(key))) invalid(`${where} has unknown fields.`); }
function prose(value: unknown, where: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > 4000 || /[\u0000-\u001f\u007f]/.test(value)) invalid(`${where} must be a nonempty single-line string (at most 4000 characters).`);
  return value.trim();
}
function date(value: unknown, where: string): string {
  const text = prose(value, where);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text)) || new Date(text).toISOString().slice(0, 10) !== text || text > new Date().toISOString().slice(0, 10)) invalid(`${where} must be a valid YYYY-MM-DD date, today or earlier.`);
  return text;
}
function url(value: unknown, where: string): string {
  const text = prose(value, where); let parsed: URL;
  try { parsed = new URL(text); } catch { return invalid(`${where} must be an HTTPS URL.`); }
  if (!text.startsWith("https://") || parsed.protocol !== "https:" || parsed.username || parsed.password || /[\s<>"\\]/.test(text)) invalid(`${where} must be an HTTPS URL without credentials or unsafe characters.`);
  return text;
}
export function validateComparisonReview(input: unknown, slugs: string[]): ComparisonReview {
  if (!object(input)) return invalid("review must be a JSON object.");
  exact(input, ["version", "methodology", "verdict", "limitations", "items"], "review");
  if (input.version !== 1) invalid("review version must be 1.");
  const methodology = prose(input.methodology, "methodology"), verdict = prose(input.verdict, "verdict");
  if (!Array.isArray(input.limitations) || input.limitations.length < 1 || input.limitations.length > 20) invalid("review needs 1–20 limitations.");
  const limitations = input.limitations.map((item, i) => prose(item, `limitations[${i}]`));
  if (!Array.isArray(input.items) || input.items.length !== slugs.length) invalid("review items must match the selected slugs exactly.");
  const seen = new Set<string>();
  const items = input.items.map((item, i) => {
    if (!object(item)) return invalid(`items[${i}] must be an object.`);
    exact(item, ["slug", "evidence"], `items[${i}]`);
    const slug = prose(item.slug, `items[${i}].slug`);
    if (!slugs.includes(slug) || seen.has(slug)) invalid("review items must match the selected slugs exactly, without duplicates.");
    seen.add(slug);
    if (!Array.isArray(item.evidence) || item.evidence.length < 1 || item.evidence.length > 30) invalid(`review item ${slug} needs 1–30 evidence records.`);
    const evidence = item.evidence.map((record, j) => {
      if (!object(record)) return invalid(`${slug}.evidence[${j}] must be an object.`);
      exact(record, ["claim", "url", "date", "reviewer"], `${slug}.evidence[${j}]`);
      return { claim: prose(record.claim, `${slug}.claim`), url: url(record.url, `${slug}.url`), date: date(record.date, `${slug}.date`), reviewer: prose(record.reviewer, `${slug}.reviewer`) };
    });
    return { slug, evidence };
  });
  return { version: 1, methodology, verdict, limitations, items };
}
function text(data: DataRecord, key: string): string { return typeof data[key] === "string" ? (data[key] as string).trim() : ""; }
function safe(value: string): string { return value.replace(/[\r\n]+/g, " ").replace(/([\\`*_{}\[\]<>|#])/g, "\\$1"); }
function linkUrl(value: string): string { return value.replace(/\(/g, "%28").replace(/\)/g, "%29"); }
function render(family: string, items: ComparisonItem[], review: ComparisonReview | null): string {
  const lines = [`Comparing ${items.map(item => safe(item.title)).join(" and ")}.`, "", "> Working draft: verify each claim and source before publication. Directory facts are not independently tested or automatically verified.", "", `Selected directory: ${safe(family)}. This comparison covers only the selected entries.`, "", "## At a glance", "", "| Item | Best for (directory claim) | Pricing (directory claim) | Snapshot |", "| --- | --- | --- | --- |"];
  for (const item of items) lines.push(`| ${safe(item.title)} | ${safe(item.bestFor || "Unknown")} | ${safe(item.pricing || "Unknown")} | ${safe(item.snapshot || "Unknown")} |`);
  const labels = [...new Set(items.flatMap(item => item.facts.map(fact => fact.label)))];
  if (labels.length) {
    lines.push("", "## Directory facts", "", "These are recorded listing claims; missing values are unknown. Labels may not describe equivalent measurements.", "", `| Fact | ${items.map(item => safe(item.title)).join(" | ")} |`, `| --- | ${items.map(() => "---").join(" | ")} |`);
    for (const label of labels) lines.push(`| ${safe(label)} | ${items.map(item => safe(item.facts.filter(fact => fact.label === label).map(fact => fact.value).join("; ") || "Unknown")).join(" | ")} |`);
  }
  for (const item of items) {
    lines.push("", `## ${safe(item.title)}`, "", safe(item.description || "Description unknown."), "", `Profile: [${safe(item.title)}](${linkUrl(item.url)})`, "", `- Best for: ${safe(item.bestFor || "Unknown")}`, `- Pricing: ${safe(item.pricing || "Unknown")}`, `- Directory snapshot: ${safe(item.snapshot || "Unknown")}`, "- Directory sources:");
    lines.push(...(item.sources.length ? item.sources.map(source => `  - ${linkUrl(source)}`) : ["  - Unknown"]));
    if (item.evidence.length) {
      lines.push("", "### Submitted review evidence", "");
      for (const evidence of item.evidence) lines.push(`- ${safe(evidence.claim)} — ${linkUrl(evidence.url)} (reviewed ${safe(evidence.date)} by ${safe(evidence.reviewer)}).`);
    }
  }
  lines.push("", "## Method and tradeoffs", "");
  if (review) lines.push(safe(review.methodology), "", `Editorial assessment supplied by reviewer: ${safe(review.verdict)}`, "", "Limitations:", ...review.limitations.map(item => `- ${safe(item)}`));
  else lines.push("Methodology, editorial assessment, and tradeoffs have not yet been supplied. Listing sources may be vendor-authored and are not proof of independent testing.");
  lines.push("", "## Research before publication", "", "- Open each original source and check whether its claims still apply to the intended audience and location.", "- Verify current pricing, terms, eligibility, and comparable fact definitions; record missing values and dates.", "- Explain meaningful tradeoffs and limitations, and substantiate any editorial assessment with claim-level evidence.", "- Review the full draft and follow the site's normal authoring and publication checks.", "");
  return lines.join("\n");
}
export function createComparison(site: Site, rendered: RenderedSite, family: string, slugs: string[], reviewInput?: unknown): Comparison {
  if (!site.config.directories?.some(directory => directory.family === family)) invalid(`unknown directory ${family}.`);
  if (slugs.length < 2 || slugs.length > 8 || slugs.some(slug => !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(slug))) invalid("select 2–8 explicit, valid item slugs.");
  if (new Set(slugs).size !== slugs.length) invalid("item slugs must not repeat.");
  const rows: GeneratedRow[] = slugs.map(slug => {
    const row = site.rows.find(entry => entry.family === family && entry.slug === slug);
    if (!row) return invalid(`item ${slug} does not exist in ${family}.`);
    if (row.draft || row.noindex || !rendered.kept.rows.includes(row)) invalid(`item ${slug} is draft, noindex, or omitted by the site gates.`);
    return row;
  });
  const review = reviewInput === undefined ? null : validateComparisonReview(reviewInput, slugs);
  const items = rows.map(row => ({ slug: row.slug, title: row.title, url: `${site.config.origin}${canonicalPath(site.config, pagePath(site.config, row.path))}`, description: row.description, bestFor: text(row.data, "bestFor"), pricing: text(row.data, "pricing"), facts: ((row.data.facts ?? []) as DataRecord[]).map(fact => ({ label: text(fact, "label"), value: text(fact, "value") })), snapshot: row.snapshot, sources: row.sources, evidence: review?.items.find(item => item.slug === row.slug)?.evidence ?? [] }));
  return { family, title: items.map(item => item.title).join(" vs "), items, review, markdown: render(family, items, review) };
}
