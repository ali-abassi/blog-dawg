import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseDatasetJson } from "./content.js";
import { validateDirectoryMarkdown } from "./directory-markdown.js";
import { validateFacetValues } from "./directory-config.js";
import { readConfigText } from "./files.js";
import { renderBlocks } from "./markdown.js";
import { countWords } from "./util.js";
import type { BlogConfig, DataRecord, DirectoryConfig } from "./types.js";

export const DIRECTORY_DATASET_BYTES = 50 * 1024 * 1024;

const STRINGS = new Set(["slug", "title", "description", "body", "category", "snapshot", "website", "websiteLabel", "image", "imageAlt", "type", "pricing", "bestFor", "kind", "phone", "email", "bookingUrl", "bookingLabel"]);
const LISTS = new Set(["sources", "tags", "hubs", "services", "serviceAreas", "languages", "accessibility"]);
const RECORDS: Record<string, string[]> = { facts: ["label", "value"], related: ["label", "href"], faq: ["question", "answer"], hours: ["label", "value"], profiles: ["label", "href"] };
const LOCATION_FIELDS = new Set(["label", "street", "locality", "region", "postalCode", "country", "mapUrl", "phone"]);
const KINDS = new Set(["resource", "business", "person", "place", "course"]);
const SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const RESERVED = new Set(["category", "page", "letter", "collection"]);

function fail(where: string, message: string): never { throw new Error(`${where}: ${message}`); }
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value); }

export function directoryConfig(config: BlogConfig, family: string): DirectoryConfig {
  const directory = config.directories?.find(entry => entry.family === family);
  if (!directory) throw new Error(`Unknown directory "${family}". Run directory init first.`);
  return directory;
}

function rawItem(value: unknown, where: string): void {
  if (!object(value)) fail(where, "each item must be an object.");
  for (const [key, field] of Object.entries(value)) {
    if (STRINGS.has(key)) {
      if (typeof field !== "string" || field.includes("\0")) fail(where, `${key} must be a string without NUL bytes.`);
    } else if (key === "draft" || key === "noindex") {
      if (field !== true && field !== false && field !== "true" && field !== "false") fail(where, `${key} must be true or false.`);
    } else if (LISTS.has(key)) {
      if (!Array.isArray(field) || field.some(entry => typeof entry !== "string" || !entry.trim() || entry.includes("\0"))) fail(where, `${key} must be a list of nonempty strings.`);
    } else if (key === "facets") {
      if (!object(field)) fail(where, "facets must be an object of string arrays.");
      for (const [name, values] of Object.entries(field)) if (["__proto__", "constructor", "prototype"].includes(name) || !Array.isArray(values) || values.some(value => typeof value !== "string" || !value.trim())) fail(where, "facets must use safe keys and nonempty string values.");
    } else if (key === "locations") {
      if (!Array.isArray(field)) fail(where, "locations must be a list of objects.");
      for (const location of field) {
        if (!object(location) || typeof location.locality !== "string" || !location.locality.trim()) fail(where, "Each location needs a locality string.");
        for (const [name, item] of Object.entries(location)) if (!LOCATION_FIELDS.has(name) || typeof item !== "string" || !item.trim() || /[\u0000-\u001f\u007f]/.test(item)) fail(where, `Invalid location field "${name}"; use nonempty single-line address strings.`);
      }
    } else if (Object.hasOwn(RECORDS, key)) {
      const allowed = RECORDS[key]!;
      if (!Array.isArray(field)) fail(where, `${key} must be a list of objects.`);
      for (const entry of field) {
        if (!object(entry) || Object.keys(entry).some(name => !allowed.includes(name)) || allowed.some(name => typeof entry[name] !== "string" || !String(entry[name]).trim() || String(entry[name]).includes("\0"))) fail(where, `${key} entries need exactly ${allowed.join(" and ")} strings.`);
      }
    } else fail(where, `unknown item field "${key}".`);
  }
}

export function parseDirectoryJson(text: string, where: string): DataRecord[] {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return fail(where, "input must be valid JSON."); }
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  for (const [index, entry] of entries.entries()) rawItem(entry, `${where}[${index}]`);
  return parseDatasetJson(text, where).map((entry, index) => ({ ...entry, ...(object(entries[index]) && entries[index].facets !== undefined ? { facets: entries[index].facets as Record<string, string[]> } : {}) }));
}

function text(row: DataRecord, field: string): string { const value = row[field]; return typeof value === "string" ? value : ""; }
function strings(row: DataRecord, field: string): string[] { return (row[field] ?? []) as string[]; }
function required(row: DataRecord, field: string, where: string): string {
  const value = text(row, field);
  if (!value.trim()) fail(where, `${field} is required.`);
  return value;
}
function url(value: string, where: string, local = false): void {
  if (/[\u0000-\u0020<>"\\]/.test(value)) fail(where, "URLs cannot contain whitespace, backslashes, or unsafe characters.");
  if (local && value.startsWith("/") && !value.startsWith("//")) {
    let decoded: string;
    try { decoded = decodeURIComponent(value); } catch { return fail(where, "URL encoding is invalid."); }
    if (decoded.startsWith("//") || /[\\\u0000-\u0020]/.test(decoded) || decoded.split(/[/?#]/).some(part => part === "." || part === "..")) fail(where, "local URL must not escape its path.");
    return;
  }
  let parsed: URL;
  try { parsed = new URL(value); } catch { return fail(where, "URL must be an absolute HTTPS URL or an allowed root-relative path."); }
  if (!value.startsWith("https://") || parsed.protocol !== "https:" || parsed.username || parsed.password) fail(where, "external URLs must use HTTPS without credentials.");
}
function phone(value: string, where: string): void {
  if (!/^\+?[\d(][\d ().-]*(?:\s*(?:ext\.?|x)\s*\d+)?$/i.test(value) || value.replace(/\D/g, "").length < 3 || value.replace(/\D/g, "").length > 20) fail(where, "phone must be a public phone number with digits, optional country code, and optional extension.");
}
function email(value: string, where: string): void {
  if (value.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(value)) fail(where, "email must be a valid public email address.");
}
function contacts(row: DataRecord, where: string): void {
  if (!KINDS.has(text(row, "kind"))) fail(where, "kind must be resource, business, person, place, or course.");
  if (text(row, "phone")) phone(text(row, "phone"), where);
  if (text(row, "email")) email(text(row, "email"), where);
  if (text(row, "bookingUrl")) url(text(row, "bookingUrl"), `${where}.bookingUrl`);
  for (const profile of (row.profiles ?? []) as DataRecord[]) url(text(profile, "href"), `${where}.profiles.href`);
  for (const location of (row.locations ?? []) as DataRecord[]) {
    if (text(location, "phone")) phone(text(location, "phone"), `${where}.locations.phone`);
    if (text(location, "mapUrl")) url(text(location, "mapUrl"), `${where}.locations.mapUrl`);
  }
}

function snapshot(value: string, where: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value || value > new Date().toISOString().slice(0, 10)) fail(where, "snapshot must be a valid YYYY-MM-DD date, today or earlier.");
}

export function validateDirectoryRows(config: BlogConfig, family: string, rows: DataRecord[]): DataRecord[] {
  const directory = directoryConfig(config, family), seen = new Set<string>();
  const minimum = config.families.find(entry => entry.name === family)?.minimums.minWords ?? 80;
  return rows.map((input, index) => {
    const where = `directory ${family}[${index}]`;
    rawItem(input, where);
    const row: DataRecord = { ...input, kind: input.kind ?? "resource", draft: input.draft ?? "true", noindex: input.noindex ?? "false" };
    const slug = required(row, "slug", where);
    if (!SLUG.test(slug) || slug.length > 120 || RESERVED.has(slug)) fail(where, "slug must be a descriptive lowercase slug; category, page, letter and collection are reserved.");
    if (seen.has(slug)) fail(where, `duplicate slug "${slug}".`);
    seen.add(slug);
    required(row, "title", where); required(row, "description", where);
    contacts(row, where);
    if (row.facets !== undefined) row.facets = validateFacetValues(row.facets, directory.facets ?? [], `${where}.facets`, true);
    if (text(row, "body")) validateDirectoryMarkdown(text(row, "body"), `${where}.body`);
    const category = text(row, "category");
    if (category && !directory.categories.some(entry => entry.slug === category)) fail(where, `unknown category "${category}".`);
    for (const field of ["website", "image"] as const) if (text(row, field)) url(text(row, field), `${where}.${field}`, field === "image");
    if (text(row, "image") && !text(row, "imageAlt").trim()) fail(where, "imageAlt is required when image is set.");
    for (const source of strings(row, "sources")) url(source, `${where}.sources`);
    for (const related of (row.related ?? []) as DataRecord[]) url(text(related, "href"), `${where}.related.href`, true);
    for (const field of LISTS) if (new Set(strings(row, field)).size !== strings(row, field).length) fail(where, `${field} contains duplicate values.`);
    const date = text(row, "snapshot");
    if (date) snapshot(date, where);
    if (row.draft !== "true" && row.noindex !== "true") {
      if (!date) fail(where, "published entries need a snapshot date.");
      if (!strings(row, "sources").length) fail(where, "published entries need at least one source URL.");
      if (countWords(renderBlocks(required(row, "body", where))) < minimum) fail(where, `published body needs at least ${minimum} words of useful detail.`);
    }
    return row;
  });
}

export function directoryRows(config: BlogConfig, family: string, rows: DataRecord[]): DataRecord[] { return validateDirectoryRows(config, family, rows); }

export interface DirectorySource {
  directory: DirectoryConfig;
  entries: DataRecord[];
  source: string;
  original: string | undefined;
}

export function directorySource(root: string, config: BlogConfig, family: string): Omit<DirectorySource, "entries"> {
  const directory = directoryConfig(config, family), source = join(root, "content", "data", `${family}.json`);
  const generated = join(root, "content", "generated", family);
  if (existsSync(join(root, "content", "data", `${family}.csv`)) || existsSync(generated) && readdirSync(generated).some(name => name.endsWith(".json"))) throw new Error(`Directory ${family} uses only content/data/${family}.json. Consolidate competing datasets before editing.`);
  const original = readConfigText(source, DIRECTORY_DATASET_BYTES);
  return { directory, source, original };
}

export function loadDirectory(root: string, config: BlogConfig, family: string): DirectorySource {
  const source = directorySource(root, config, family);
  return { ...source, entries: validateDirectoryRows(config, family, source.original === undefined ? [] : parseDirectoryJson(source.original, source.source)) };
}
