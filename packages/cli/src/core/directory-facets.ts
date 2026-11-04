import type { DataRecord, DirectoryConfig, DirectoryFacetValues, DirectoryFilters } from "./types.js";

export function directoryFacetValues(row: DataRecord): DirectoryFacetValues {
  const value = row.facets;
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function normalizeLocality(value: string): string { return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en"); }

export function directoryLocalities(row: DataRecord): { country: string; region: string; city: string }[] {
  const locations = row.locations;
  return Array.isArray(locations) ? locations.filter((value): value is DataRecord => typeof value === "object").map(value => ({ country: normalizeLocality(String(value.country ?? "")), region: normalizeLocality(String(value.region ?? "")), city: normalizeLocality(String(value.locality ?? "")) })) : [];
}

function compileFilters(filters: DirectoryFilters) {
  const facets = Object.entries(filters.facets ?? {});
  const location = Object.entries(filters.location ?? {}).map(([key, value]) => [key as "country" | "region" | "city", normalizeLocality(value)] as const);
  return (row: DataRecord, values: DirectoryFacetValues, localities: () => ReturnType<typeof directoryLocalities>): boolean => {
    if (filters.category && row.category !== filters.category) return false;
    if (facets.some(([key, selected]) => !selected.some(value => values[key]?.includes(value)))) return false;
    return !location.length || localities().some(office => location.every(([key, value]) => office[key] === value));
  };
}

export function matchesDirectoryFilters(row: DataRecord, filters: DirectoryFilters): boolean {
  return compileFilters(filters)(row, directoryFacetValues(row), () => directoryLocalities(row));
}

export function directoryCollectionMatcher(directory: DirectoryConfig): (row: DataRecord) => string[] {
  const collections = (directory.collections ?? []).map(collection => ({ slug: collection.slug, matches: compileFilters(collection.filters) }));
  return row => {
    const values = directoryFacetValues(row);
    let offices: ReturnType<typeof directoryLocalities> | undefined;
    return collections.filter(collection => collection.matches(row, values, () => offices ??= directoryLocalities(row))).map(collection => collection.slug);
  };
}

export function directoryCollectionSlugs(row: DataRecord, directory: DirectoryConfig): string[] {
  return directoryCollectionMatcher(directory)(row);
}

export function directoryFacetFacts(row: DataRecord, directory: DirectoryConfig): { label: string; value: string }[] {
  const values = directoryFacetValues(row);
  return (directory.facets ?? []).flatMap(facet => {
    const labels = facet.values.filter(option => values[facet.key]?.includes(option.slug)).map(option => option.label);
    return labels.length ? [{ label: facet.label, value: labels.join(", ") }] : [];
  });
}
