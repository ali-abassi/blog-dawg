import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderBlocks, renderInline } from "./markdown.js";
import { compose, renderTemplate, type TemplateContext, type TemplateValue } from "./template.js";
import { rowStrings } from "./content.js";
import { countWords, slugifyText } from "./util.js";
import type { BlogConfig, DataRecord, DataValue, FaqEntry, FamilyMinimums, GeneratedRow } from "./types.js";

export interface FamilyDef {
  name: string;
  urlPattern: string;
  templateFile: string;
  titleCompose: string;
  descriptionCompose: string;
  minimums: FamilyMinimums;
  custom: boolean;
}

const BUILTINS: { name: string; urlPattern: string; templateFile: string; titleCompose: string; descriptionCompose: string }[] = [
  { name: "examples", urlPattern: "examples/{slug}", templateFile: "family-examples.html", titleCompose: "{title}", descriptionCompose: "{description}" },
  { name: "comparison", urlPattern: "compare/{slug}", templateFile: "family-comparison.html", titleCompose: "{a} vs {b}: {verdict_short}", descriptionCompose: "{description}" },
  { name: "alternatives", urlPattern: "alternatives/{slug}", templateFile: "family-alternatives.html", titleCompose: "{subject} alternatives: {count} options compared", descriptionCompose: "{description}" },
  { name: "how-to", urlPattern: "how-to/{slug}", templateFile: "family-howto.html", titleCompose: "How to {goal}", descriptionCompose: "{description}" },
  { name: "glossary", urlPattern: "glossary/{slug}", templateFile: "family-glossary.html", titleCompose: "{term}: definition and examples", descriptionCompose: "{definition_short}" },
];

const BUILTIN_DEFAULTS: Record<string, FamilyMinimums> = {
  examples: { minWords: 600, minExamples: 3, uniqueDataRatio: 0.4 },
  comparison: { minWords: 400, minExamples: 0, uniqueDataRatio: 0.4 },
  alternatives: { minWords: 500, minExamples: 3, uniqueDataRatio: 0.4 },
  "how-to": { minWords: 500, minExamples: 0, uniqueDataRatio: 0.4 },
  glossary: { minWords: 300, minExamples: 0, uniqueDataRatio: 0.4 },
};

export function resolveFamilies(config: BlogConfig): FamilyDef[] {
  const fallback: FamilyMinimums = { minWords: 600, minExamples: 3, uniqueDataRatio: 0.4 };
  const builtins = BUILTINS.map((family) => ({
    ...family,
    minimums: config.templateMinimums[family.name] ?? BUILTIN_DEFAULTS[family.name] ?? fallback,
    custom: false,
  }));
  const customs = config.families.map((family) => ({
    name: family.name,
    urlPattern: family.urlPattern,
    templateFile: family.template,
    titleCompose: family.titleCompose,
    descriptionCompose: family.descriptionCompose,
    minimums: family.minimums,
    custom: true,
  }));
  return [...builtins, ...customs];
}

export function familyByName(families: FamilyDef[], name: string): FamilyDef {
  const family = families.find((entry) => entry.name === name);
  if (!family) throw new Error(`unknown family "${name}".`);
  return family;
}

export function familyTemplate(themeDir: string, root: string, family: FamilyDef): string {
  const override = join(root, "templates", family.templateFile);
  if (existsSync(override)) return readFileSync(override, "utf8");
  if (family.custom && family.templateFile !== "family-directory.html") throw new Error(`family "${family.name}": missing templates/${family.templateFile}.`);
  return readFileSync(join(themeDir, family.templateFile), "utf8");
}

const BLOCK_KEYS = new Set(["intro", "methodology", "body"]);
const INLINE_KEYS = new Set(["why", "answer", "detail", "definition", "verdict"]);

function markdownHtml(key: string, value: string): string | null {
  if (BLOCK_KEYS.has(key)) return renderBlocks(value);
  if (INLINE_KEYS.has(key)) return renderInline(value);
  return null;
}

function markdownField(context: TemplateContext, key: string, value: string): void {
  const html = markdownHtml(key, value);
  if (html !== null) context[`${key}_html`] = html;
}

function hasField(context: TemplateContext, key: string, value: DataValue): void {
  if (!Array.isArray(value)) return;
  context[`has_${key}`] = value.length > 0 ? "yes" : "";
}

function recordToContext(record: DataRecord): TemplateContext {
  const context: TemplateContext = {};
  for (const [key, value] of Object.entries(record)) {
    if (value === undefined) continue;
    context[key] = dataToContext(value);
    if (typeof value === "string") markdownField(context, key, value);
    hasField(context, key, value);
  }
  return context;
}

function dataToContext(value: DataValue): TemplateValue {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return recordToContext(value);
  if (value.length > 0 && typeof value[0] === "object") {
    return (value as DataRecord[]).map(recordToContext);
  }
  return [...(value as string[])];
}

function rowHubs(row: DataRecord): string[] {
  const hubs = row.hubs;
  if (typeof hubs === "string") return hubs.split(",").map((hub) => hub.trim()).filter((hub) => hub !== "");
  if (Array.isArray(hubs)) return hubs.filter((hub): hub is string => typeof hub === "string");
  return [];
}

function faqTexts(question: DataValue | undefined, answer: DataValue | undefined): FaqEntry | null {
  if (typeof question !== "string" || typeof answer !== "string") return null;
  if (question === "" || answer === "") return null;
  return { question, answer };
}

function faqPair(entry: string | DataRecord): FaqEntry | null {
  if (typeof entry !== "object" || entry === null) return null;
  return faqTexts(entry.question, entry.answer);
}

function rowFaq(row: DataRecord): FaqEntry[] {
  const faq = row.faq;
  if (!Array.isArray(faq)) return [];
  const pairs: FaqEntry[] = [];
  for (const entry of faq) {
    const pair = faqPair(entry);
    if (pair !== null) pairs.push(pair);
  }
  return pairs;
}

function rowSources(row: DataRecord): string[] {
  const sources = row.sources;
  if (typeof sources === "string") return sources.split(",").map((source) => source.trim()).filter((source) => source !== "");
  if (Array.isArray(sources)) return sources.filter((source): source is string => typeof source === "string");
  return [];
}

export interface RenderedRow {
  slug: string;
  title: string;
  description: string;
  urlPath: string;
  html: string;
}

function slugFallback(strings: Record<string, string>, family: FamilyDef): string {
  return strings.title ?? strings.term ?? strings.subject ?? family.name;
}

function rowSlug(strings: Record<string, string>, family: FamilyDef): string {
  const direct = strings.slug;
  if (direct && direct !== "") return direct;
  return slugifyText(slugFallback(strings, family));
}

function composed(strings: Record<string, string>, key: string, pattern: string, withSlug: Record<string, string>): string {
  const direct = strings[key] ?? "";
  if (direct !== "") return direct;
  return compose(pattern, withSlug);
}

export function renderRow(family: FamilyDef, row: DataRecord, templateSource: string, snapshot: string): RenderedRow {
  const strings = rowStrings(row);
  const slug = rowSlug(strings, family);
  const withSlug = { ...strings, slug, snapshot };
  const title = composed(strings, "title", family.titleCompose, withSlug);
  const description = composed(strings, "description", family.descriptionCompose, withSlug);
  const context = { ...recordToContext(row), ...withSlug, title, description };
  return { slug, title, description, urlPath: compose(family.urlPattern, withSlug), html: renderTemplate(templateSource, context) };
}

export function toGeneratedRow(family: FamilyDef, row: DataRecord, rendered: RenderedRow, snapshot: string): GeneratedRow {
  const strings = rowStrings(row);
  const draft = strings.draft === "true";
  const faq = rowFaq(row);
  const faqWords = faq.reduce((total, pair) => total + countWords(`<p>${pair.question} ${pair.answer}</p>`), 0);
  return {
    family: family.name,
    slug: rendered.slug,
    title: rendered.title,
    description: rendered.description,
    path: rendered.urlPath,
    html: rendered.html,
    words: countWords(rendered.html) + faqWords,
    faq,
    hubs: rowHubs(row),
    data: row,
    sources: rowSources(row),
    snapshot,
    draft,
    noindex: draft || strings.noindex === "true",
  };
}
