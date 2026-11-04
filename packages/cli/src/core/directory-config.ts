import type { DirectoryCategory, DirectoryCollection, DirectoryFacet, DirectoryFacetValues, DirectoryFilters, DirectoryIndexing } from "./types.js";

function fail(where: string, message: string): never { throw new Error(`${where}: ${message}`); }
function object(value: unknown, where: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(where, "must be an object.");
  return value as Record<string, unknown>;
}
function fields(value: Record<string, unknown>, allowed: string[], where: string): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(where, `unknown field "${key}".`);
}
function text(value: unknown, where: string, multiline = false): string {
  if (typeof value !== "string" || !value.trim() || value.length > (multiline ? 4000 : 300) || (multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/ : /[\u0000-\u001f]/).test(value)) fail(where, "must be nonempty text without control characters.");
  return value.trim();
}
function slug(value: unknown, where: string): string {
  const result = text(value, where);
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(result) || result.length > 120 || ["constructor", "prototype", "__proto__"].includes(result)) fail(where, "must be a safe lowercase slug.");
  return result;
}
function list(value: unknown, where: string): unknown[] {
  if (!Array.isArray(value)) fail(where, "must be a list.");
  return value;
}
function unique(value: string, seen: Set<string>, where: string): void {
  if (seen.has(value)) fail(where, `duplicate "${value}".`);
  seen.add(value);
}

export function parseDirectoryFacets(value: unknown, where: string): DirectoryFacet[] {
  const keys = new Set<string>();
  return list(value, where).map((item, index) => {
    const at = `${where}[${index}]`, entry = object(item, at);
    fields(entry, ["key", "label", "type", "values"], at);
    const key = slug(entry.key, `${at}.key`), seen = new Set<string>();
    unique(key, keys, at);
    if (entry.type !== "enum" && entry.type !== "multi") fail(at, "type must be enum or multi.");
    const values = list(entry.values, `${at}.values`).map((item, position) => {
      const field = `${at}.values[${position}]`, option = object(item, field);
      fields(option, ["slug", "label"], field);
      const value = slug(option.slug, `${field}.slug`); unique(value, seen, field);
      return { slug: value, label: text(option.label, `${field}.label`) };
    });
    if (!values.length) fail(at, "at least one value is required.");
    return { key, label: text(entry.label, `${at}.label`), type: entry.type, values };
  });
}

export function validateFacetValues(value: unknown, facets: DirectoryFacet[], where: string, listing = false): DirectoryFacetValues {
  const input = object(value, where), output: DirectoryFacetValues = {};
  for (const [key, item] of Object.entries(input)) {
    const facet = facets.find(candidate => candidate.key === key);
    if (!facet) fail(where, `unknown facet "${key}".`);
    const values = list(item, `${where}.${key}`), seen = new Set<string>();
    if (!values.length || listing && facet.type === "enum" && values.length > 1) fail(where, `${key} needs ${facet.type === "enum" && listing ? "exactly one value" : "at least one value"}.`);
    output[key] = values.map(value => {
      if (typeof value !== "string" || !facet.values.some(option => option.slug === value)) fail(where, `unknown ${key} value "${String(value)}".`);
      unique(value, seen, `${where}.${key}`); return value;
    }).sort();
  }
  return output;
}

export function parseDirectoryIndexing(value: unknown, where: string): DirectoryIndexing {
  const input = object(value, where);
  fields(input, ["root", "category", "letter", "collection"], where);
  for (const [key, setting] of Object.entries(input)) if (typeof setting !== "boolean") fail(`${where}.${key}`, "must be a boolean.");
  return input as DirectoryIndexing;
}

export function parseDirectoryCollections(value: unknown, facets: DirectoryFacet[], categories: DirectoryCategory[], where: string): DirectoryCollection[] {
  const seen = new Set<string>();
  return list(value, where).map((item, index) => {
    const at = `${where}[${index}]`, entry = object(item, at);
    fields(entry, ["slug", "title", "description", "intro", "filters", "index"], at);
    const key = slug(entry.slug, `${at}.slug`); unique(key, seen, at);
    if (entry.index !== undefined && typeof entry.index !== "boolean") fail(`${at}.index`, "must be a boolean.");
    const input = object(entry.filters, `${at}.filters`), filters: DirectoryFilters = {};
    fields(input, ["category", "facets", "location"], `${at}.filters`);
    if (input.category !== undefined) {
      const category = text(input.category, `${at}.filters.category`);
      if (!categories.some(value => value.slug === category)) fail(at, `unknown category "${category}".`);
      filters.category = category;
    }
    if (input.facets !== undefined) {
      filters.facets = validateFacetValues(input.facets, facets, `${at}.filters.facets`);
      if (!Object.keys(filters.facets).length) fail(at, "facet filters must select at least one value.");
    }
    if (input.location !== undefined) {
      const location = object(input.location, `${at}.filters.location`);
      fields(location, ["country", "region", "city"], `${at}.filters.location`);
      filters.location = { country: text(location.country, `${at}.filters.location.country`), ...(location.region !== undefined ? { region: text(location.region, `${at}.filters.location.region`) } : {}), ...(location.city !== undefined ? { city: text(location.city, `${at}.filters.location.city`) } : {}) };
    }
    if (!Object.keys(filters).length) fail(at, "at least one collection filter is required.");
    return { slug: key, title: text(entry.title, `${at}.title`), description: text(entry.description, `${at}.description`), intro: text(entry.intro, `${at}.intro`, true), filters, ...(entry.index !== undefined ? { index: entry.index as boolean } : {}) };
  });
}
