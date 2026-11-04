import { directoryBrowseListings, type DirectoryBrowseListing } from "./directory-browse.js";
import type { BlogConfig, DirectoryConfig, GeneratedRow } from "./types.js";

export type DirectoryRouteType = "root" | "category" | "letter" | "collection";
export interface DirectoryRouteFinding {
  code: "SINGLE_LISTING" | "IDENTICAL_LISTING_SET";
  message: string;
  relatedPath?: string;
}
export interface DirectoryRoutePlan {
  path: string;
  type: DirectoryRouteType;
  count: number;
  page: number;
  pages: number;
  index: boolean;
  reason: string;
  findings: DirectoryRouteFinding[];
}

export function directoryRoutePolicy(directory: DirectoryConfig, listing: DirectoryBrowseListing): { type: DirectoryRouteType; index: boolean; reason: string } {
  const type: DirectoryRouteType = listing.collection ? "collection" : listing.category ? "category" : listing.letter ? "letter" : "root";
  const override = type === "collection" ? directory.collections?.find(collection => collection.slug === listing.collection)?.index : undefined;
  if (override !== undefined) return { type, index: override, reason: "Collection override" };
  const configured = directory.indexing?.[type];
  if (configured !== undefined) return { type, index: configured, reason: `Configured ${type} policy` };
  return { type, index: type !== "letter", reason: type === "letter" ? "Default: letter browse pages are noindex" : `Default: ${type} pages are indexable` };
}

/** All served browse URLs with their configured indexing decision and editorial review findings. */
export function directoryRoutePlan(config: BlogConfig, directory: DirectoryConfig, rows: GeneratedRow[]): DirectoryRoutePlan[] {
  const listings = directoryBrowseListings(config, directory, rows);
  const groups = new Map<string, { path: string; slugs: string[] }>();
  for (const listing of listings) {
    let group = groups.get(listing.base);
    if (!group) { group = { path: listing.path, slugs: [] }; groups.set(listing.base, group); }
    group.slugs.push(...listing.rows.map(row => row.slug));
  }
  const signatures = new Map<string, string[]>();
  for (const group of groups.values()) {
    const signature = JSON.stringify([...group.slugs].sort());
    const paths = signatures.get(signature) ?? [];
    paths.push(group.path); signatures.set(signature, paths);
  }
  return listings.map(listing => {
    const policy = directoryRoutePolicy(directory, listing), group = groups.get(listing.base)!;
    const matches = signatures.get(JSON.stringify([...group.slugs].sort()))!.filter(path => path !== group.path);
    const findings: DirectoryRouteFinding[] = [];
    if (listing.count === 1) findings.push({ code: "SINGLE_LISTING", message: "Review whether this one-listing browse page provides distinct value." });
    for (const path of matches) findings.push({ code: "IDENTICAL_LISTING_SET", message: "Review pages with the same listings for distinct purpose and content.", relatedPath: path });
    return { path: listing.path, type: policy.type, count: listing.count, page: listing.page, pages: listing.total, index: policy.index, reason: policy.reason, findings };
  });
}

/** Paths eligible for inclusion in the sitemap; all routes are still rendered. */
export function directoryIndexableBrowsePaths(config: BlogConfig, directory: DirectoryConfig, rows: GeneratedRow[]): Set<string> {
  return new Set(directoryBrowseListings(config, directory, rows).filter(listing => directoryRoutePolicy(directory, listing).index).map(listing => listing.path));
}
