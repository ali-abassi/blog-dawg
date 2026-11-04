import type { DataRecord } from "./types.js";

export interface DirectoryFinding { slug: string; title: string; code: string; action: string }

export function auditDirectory(entries: DataRecord[], staleDays = 90, today = new Date().toISOString().slice(0, 10)): { published: number; drafts: number; excluded: number; findings: DirectoryFinding[] } {
  const findings: DirectoryFinding[] = [];
  const published = entries.filter(entry => entry.draft !== "true" && entry.noindex !== "true");
  for (const entry of published) {
    const add = (code: string, action: string): void => { findings.push({ slug: String(entry.slug), title: String(entry.title), code, action }); };
    const age = Math.floor((Date.parse(today) - Date.parse(String(entry.snapshot))) / 86400000);
    if (age >= staleDays) add("stale", `Recheck sources and contact details; the last check was ${age} days ago. Update snapshot only after reviewing.`);
    if (!entry.category) add("category", "Assign a useful category so readers can find this listing by purpose.");
    if (!entry.website && !entry.bookingUrl && !entry.phone && !entry.email) add("next-step", "Add a verified website, booking URL or public contact method when available.");
    if (entry.kind === "business" && !entry.locations?.length && !entry.serviceAreas?.length) add("coverage", "Document the verified location or service area when relevant to this business.");
    if (!entry.related?.length) add("editorial-link", "Link to a relevant guide, comparison or complementary listing when it helps readers decide.");
  }
  return { published: published.length, drafts: entries.filter(entry => entry.draft === "true").length, excluded: entries.filter(entry => entry.draft !== "true" && entry.noindex === "true").length, findings };
}
