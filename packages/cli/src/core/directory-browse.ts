import type { BlogConfig, DirectoryConfig, GeneratedRow } from "./types.js";
import { canonicalPath, pagePath } from "./urls.js";
import { directoryCollectionMatcher } from "./directory-facets.js";

export interface DirectoryBrowseListing {
  path: string;
  title: string;
  description: string;
  category: string;
  letter: string;
  collection: string;
  intro: string;
  count: number;
  page: number;
  total: number;
  rows: GeneratedRow[];
  base: string;
}

export interface DirectoryLetter {
  slug: string;
  label: string;
  count: number;
  path: string;
}

type BrowseConfig = DirectoryConfig & { alphabetical?: boolean };
const LETTERS = [..."abcdefghijklmnopqrstuvwxyz", "0-9", "other"];

export function directoryLetter(title: string): string {
  const initial = [...title.trimStart().normalize("NFKD").replace(/\p{M}/gu, "")][0]?.toLowerCase() ?? "";
  if (/^[a-z]$/.test(initial)) return initial;
  return /^\p{N}$/u.test(initial) ? "0-9" : "other";
}

function entries(directory: BrowseConfig, rows: GeneratedRow[]): GeneratedRow[] {
  return rows.filter(row => row.family === directory.family && !row.draft && !row.noindex).sort((a, b) => a.title.localeCompare(b.title) || a.slug.localeCompare(b.slug));
}

function label(slug: string): string { return slug === "other" ? "Other" : slug === "0-9" ? "0–9" : slug.toUpperCase(); }

export function directoryAlphabet(config: BlogConfig, directory: BrowseConfig, rows: GeneratedRow[]): DirectoryLetter[] {
  if (directory.alphabetical === false) return [];
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.family !== directory.family || row.draft || row.noindex) continue;
    const initial = directoryLetter(row.title);
    counts.set(initial, (counts.get(initial) ?? 0) + 1);
  }
  return LETTERS.filter(slug => counts.has(slug)).map(slug => ({ slug, label: label(slug), count: counts.get(slug)!, path: canonicalPath(config, pagePath(config, `${directory.family}/letter/${slug}`)) }));
}

function letterDescription(directory: BrowseConfig, slug: string): string {
  const ending = slug === "other" ? "symbols or other scripts" : slug === "0-9" ? "a number" : label(slug);
  return `Browse ${directory.title} with names beginning with ${ending}.`;
}

export function directoryBrowseListings(config: BlogConfig, directory: BrowseConfig, rows: GeneratedRow[]): DirectoryBrowseListing[] {
  const published = entries(directory, rows);
  if (!published.length) return [];
  const categories = new Map(directory.categories.map(category => [category.slug, [] as GeneratedRow[]]));
  const letters = new Map<string, GeneratedRow[]>();
  const collections = new Map((directory.collections ?? []).map(collection => [collection.slug, [] as GeneratedRow[]]));
  const matchCollections = directoryCollectionMatcher(directory);
  for (const row of published) {
    if (typeof row.data.category === "string") categories.get(row.data.category)?.push(row);
    if (directory.alphabetical !== false) {
      const initial = directoryLetter(row.title), bucket = letters.get(initial) ?? [];
      bucket.push(row); letters.set(initial, bucket);
    }
    for (const slug of matchCollections(row.data)) collections.get(slug)!.push(row);
  }
  const groups = [
    { title: directory.title, description: directory.description, category: "", letter: "", collection: "", intro: "", rows: published },
    ...directory.categories.map(category => ({ title: `${category.name} — ${directory.title}`, description: category.description || directory.description, category: category.slug, letter: "", collection: "", intro: "", rows: categories.get(category.slug)! })),
    ...LETTERS.filter(slug => letters.has(slug)).map(slug => ({ title: `${label(slug)} — ${directory.title}`, description: letterDescription(directory, slug), category: "", letter: slug, collection: "", intro: "", rows: letters.get(slug)! })),
    ...(directory.collections ?? []).map(collection => ({ title: collection.title, description: collection.description, category: "", letter: "", collection: collection.slug, intro: collection.intro, rows: collections.get(collection.slug)! })),
  ];
  return groups.flatMap(group => {
    const total = Math.ceil(group.rows.length / directory.pageSize);
    const suffix = group.category ? `/category/${group.category}` : group.letter ? `/letter/${group.letter}` : group.collection ? `/collection/${group.collection}` : "";
    const base = pagePath(config, `${directory.family}${suffix}`);
    return Array.from({ length: total }, (_, index) => ({ path: canonicalPath(config, `${base}${index ? `/page/${index + 1}` : ""}`), title: group.title, description: group.description, category: group.category, letter: group.letter, collection: group.collection, intro: group.intro, count: group.rows.length, page: index + 1, total, rows: group.rows.slice(index * directory.pageSize, (index + 1) * directory.pageSize), base }));
  });
}
