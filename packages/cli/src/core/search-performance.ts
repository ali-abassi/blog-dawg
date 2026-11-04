import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { resolve } from "node:path";

export type SearchType = "web" | "image" | "video" | "news" | "discover";
export type SearchDimensions = "page" | "query" | "query-page";
export interface SearchPerformanceInput {
  file: string;
  previousFile?: string;
  origin: string;
  basePath: string;
  currentStart?: string;
  currentEnd?: string;
  previousStart?: string;
  previousEnd?: string;

  searchType?: SearchType;
  previousSearchType?: SearchType;
}
export interface SearchWindow { start: string; end: string; days: number }
export interface SearchMetrics { clicks: number; impressions: number; ctr: number | null; position: number | null }
export interface SearchRow extends SearchMetrics { query: string | null; page: string | null; suppliedCtr: number | null }
export interface SearchChange { clicks: number; impressions: number; ctrPoints: number | null; position: number | null; clickRatio: number | null }
export interface SearchComparedRow extends SearchRow { previous: SearchMetrics | null; change: SearchChange | null }
export interface SearchProvenance {
  file: string; sha256: string; bytes: number; rows: number;
  dimensions: SearchDimensions; searchType: SearchType | null;
  window: SearchWindow | null; metadata: "user-supplied; CSV coverage and filters not independently verified";
}
export interface SearchRecommendation {
  kind: "visibility-review" | "click-decline-review" | "query-url-review" | "query-review";
  query: string | null; page: string | null; pages: string[];
  observed: SearchMetrics; previous: SearchMetrics | null; change: SearchChange | null;
  reason: string; action: string; limitations: string[];
}
export interface SearchPerformanceAnalysis {
  version: string;
  scope: { origin: string; basePath: string; pageScopeVerified: boolean };
  provenance: { current: SearchProvenance; previous: SearchProvenance | null };
  totals: { current: SearchMetrics; previous: SearchMetrics | null; meaning: string };
  comparison: { enabled: boolean; reason: string; matchedRows: number; missingPreviousRows: number; missingCurrentRows: number };
  rows: SearchComparedRow[];
  recommendations: SearchRecommendation[];
  warnings: string[];
  limitations: string[];
  sources: { title: string; url: string; reviewed: string }[];
}
export const SEARCH_PERFORMANCE_LIMITS = { bytes: 8 * 1024 * 1024, rows: 25000, cellCharacters: 8192, recommendations: 50 } as const;
const MAX = SEARCH_PERFORMANCE_LIMITS;
const SOURCES = [
  { title: "Google: clicks, impressions, CTR and position", url: "https://support.google.com/webmasters/answer/7042828", reviewed: "2026-10-23" },
  { title: "Google: performance dimensions and incomplete query data", url: "https://support.google.com/webmasters/answer/17011259", reviewed: "2026-10-23" },
  { title: "Google: property versus page aggregation and export zeros", url: "https://support.google.com/webmasters/answer/17011364", reviewed: "2026-10-23" },
  { title: "Google: investigating search traffic drops", url: "https://developers.google.com/search/docs/monitor-debug/debugging-search-traffic-drops", reviewed: "2026-10-23" },
];
function fail(message: string): never { throw new Error(`Search performance: ${message}`); }

function csv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", state: "plain" | "quoted" | "closed" = "plain";
  const pushCell = (): void => { row.push(cell.trim()); cell = ""; state = "plain"; if (row.length > 6) fail("CSV contains more than six columns; export a supported dimension table."); };
  const pushRow = (): void => { pushCell(); if (row.some((value) => value !== "")) rows.push(row); row = []; if (rows.length > MAX.rows + 1) fail(`CSV exceeds ${MAX.rows} data rows.`); };
  const input = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i] ?? "";
    if (char === "\0") fail("CSV contains NUL bytes.");
    if (state === "quoted") {
      if (char === '"') { if (input[i + 1] === '"') { cell += '"'; i += 1; } else state = "closed"; }
      else cell += char === "\r" && input[i + 1] === "\n" ? "" : char;
    } else if (char === ",") pushCell();
    else if (char === "\n" || char === "\r") { pushRow(); if (char === "\r" && input[i + 1] === "\n") i += 1; }
    else if (state === "closed") { if (!/[ \t]/.test(char)) fail("Unexpected text after a closing CSV quote."); }
    else if (char === '"') { if (cell.trim() !== "") fail("A CSV quote must begin its field."); cell = ""; state = "quoted"; }
    else cell += char;
    if (cell.length > MAX.cellCharacters) fail(`CSV cell exceeds ${MAX.cellCharacters} characters.`);
  }
  if (state === "quoted") fail("CSV has an unclosed quoted field.");
  if (cell !== "" || row.length > 0 || state === "closed") pushRow();
  if (rows.length < 2) fail("CSV needs a supported header and at least one data row.");
  return rows;
}
function readBounded(file: string): { data: Buffer; file: string } {
  const path = resolve(file), fd = openSync(path, "r");
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) fail(`${path} must be a regular CSV file.`);
    if (stat.size > MAX.bytes) fail(`CSV exceeds ${MAX.bytes} bytes.`);
    const buffer = Buffer.alloc(MAX.bytes + 1);
    let offset = 0;
    while (offset < buffer.length) { const count = readSync(fd, buffer, offset, buffer.length - offset, null); if (count === 0) break; offset += count; }
    if (offset > MAX.bytes) fail(`CSV exceeds ${MAX.bytes} bytes.`);
    return { file: path, data: buffer.subarray(0, offset) };
  } finally { closeSync(fd); }
}
function scope(origin: string, basePath: string): { origin: string; basePath: string } {
  let url: URL; try { url = new URL(origin); } catch { fail("origin must be an absolute HTTP(S) origin."); }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) fail("origin must be an HTTP(S) origin without credentials, paths, query or fragments.");
  if (basePath !== "" && (!basePath.startsWith("/") || basePath.startsWith("//") || /[?#\\%\s]/.test(basePath) || basePath.split("/").some((part) => part === "." || part === ".."))) fail("basePath must be an empty or plain root-relative path without traversal.");
  return { origin: url.origin, basePath: basePath.replace(/\/+$/, "") };
}
function page(value: string, where: string, site: { origin: string; basePath: string }): string {
  if (/[\u0000-\u0020\\]/.test(value)) fail(`${where}: Page URL contains whitespace, controls or a backslash.`);
  const rawPath = value.split(/[?#]/)[0] ?? "";
  if (/%(?:2f|5c|2e)/i.test(rawPath) || rawPath.split("/").some((part) => part === "." || part === "..")) fail(`${where}: Page URL contains encoded separators or traversal.`);
  let url: URL; try { url = new URL(value); } catch { fail(`${where}: Page must be an absolute URL.`); }
  if (url.origin !== site.origin || url.username || url.password || url.hash) fail(`${where}: Page URL must match ${site.origin}, without credentials or fragments.`);
  let path: string; try { path = decodeURIComponent(url.pathname); } catch { fail(`${where}: Page URL has malformed encoding.`); }
  if (/%(?:2f|5c|2e)/i.test(url.pathname) || path.includes("\\") || path.includes("\0") || path.split("/").some((part) => part === "." || part === "..")) fail(`${where}: Page URL contains encoded separators or traversal.`);
  if (site.basePath && url.pathname !== site.basePath && !url.pathname.startsWith(`${site.basePath}/`)) fail(`${where}: Page is outside basePath ${site.basePath}. Export only this blog's pages.`);
  return url.href;
}
function count(value: string, where: string): number {

  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value)) fail(`${where} must be a nonnegative whole count.`);
  const number = Number(value.replace(/,/g, ""));
  if (!Number.isSafeInteger(number)) fail(`${where} exceeds a safe whole count.`);
  return number;
}
function numeric(value: string, where: string): number {
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) fail(`${where} must be a finite nonnegative decimal.`);
  const result = Number(value); if (!Number.isFinite(result)) fail(`${where} must be finite.`); return result;
}
function percent(value: string, where: string): number | null {
  if (value === "") return null;
  if (!value.endsWith("%")) fail(`${where} must be an explicit percentage such as 2.5%, or empty. Bare numbers are ambiguous.`);
  const result = numeric(value.slice(0, -1).trim(), where) / 100;
  if (result > 1) fail(`${where} cannot exceed 100%.`);
  return result;
}
function key(row: { query: string | null; page: string | null }): string { return JSON.stringify([row.query, row.page]); }
function window(start: string | undefined, end: string | undefined, label: string): SearchWindow | null {
  if (start === undefined && end === undefined) return null;
  if (!start || !end) fail(`${label} period requires both start and end dates.`);
  const day = (value: string): number => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(`${label} dates must use YYYY-MM-DD.`);
    const number = Date.parse(`${value}T00:00:00Z`);
    if (!Number.isFinite(number) || new Date(number).toISOString().slice(0, 10) !== value) fail(`${label} contains an invalid calendar date.`);
    return number / 86400000;
  };
  const first = day(start), last = day(end); if (last < first) fail(`${label} end date precedes its start.`);
  return { start, end, days: last - first + 1 };
}
function type(value: SearchType | undefined): SearchType | null { if (value === undefined) return null; if (!["web", "image", "video", "news", "discover"].includes(value)) fail("searchType must be web, image, video, news or discover."); return value; }
interface Loaded { source: SearchProvenance; rows: SearchRow[]; warnings: string[] }
function load(file: string, site: { origin: string; basePath: string }, dates: SearchWindow | null, searchType: SearchType | null): Loaded {
  const input = readBounded(file);
  let text: string; try { text = new TextDecoder("utf-8", { fatal: true }).decode(input.data); } catch { fail("CSV must be valid UTF-8."); }
  const table = csv(text), header = table.shift() ?? [];
  const names = header.map((name) => name.trim().toLowerCase());
  const allowed = new Set(["top pages", "page", "top queries", "query", "clicks", "impressions", "ctr", "position"]);
  if (names.some((name) => !allowed.has(name)) || new Set(names).size !== names.length) fail("Unsupported or duplicate CSV headers. Use Pages, Queries or normalized Query+Page exports with Clicks, Impressions, CTR and Position.");
  const pageColumns = names.map((name, index) => ["top pages", "page"].includes(name) ? index : -1).filter((index) => index >= 0);
  const queryColumns = names.map((name, index) => ["top queries", "query"].includes(name) ? index : -1).filter((index) => index >= 0);
  if (pageColumns.length > 1 || queryColumns.length > 1 || pageColumns.length + queryColumns.length === 0) fail("CSV needs exactly one Page and/or one Query dimension.");
  const pi = pageColumns[0] ?? -1, qi = queryColumns[0] ?? -1;
  const ci = names.indexOf("clicks"), ii = names.indexOf("impressions"), ti = names.indexOf("ctr"), oi = names.indexOf("position");
  if (ci < 0 || ii < 0 || (oi < 0 && searchType !== "discover")) fail("CSV needs Clicks, Impressions and Position columns (Discover has no position). CTR may be omitted or empty.");
  if (searchType === "discover" && (pi < 0 || qi >= 0)) fail("Discover supports only a Pages export; query mapping and search position do not apply.");
  const dimensions: SearchDimensions = pi >= 0 && qi >= 0 ? "query-page" : pi >= 0 ? "page" : "query";
  const rows: SearchRow[] = [], seen = new Set<string>(), warnings: string[] = [];
  let discrepancies = 0;
  for (const [index, cells] of table.entries()) {
    const where = `record ${index + 2}`;
    if (cells.length !== header.length) fail(`${where}: expected ${header.length} CSV fields, received ${cells.length}.`);
    const clicks = count(cells[ci] ?? "", `${where} Clicks`), impressions = count(cells[ii] ?? "", `${where} Impressions`);
    if (clicks > impressions) fail(`${where}: clicks cannot exceed impressions.`);
    const query = qi >= 0 ? cells[qi] ?? "" : null;
    if (query !== null && query.trim() === "") fail(`${where}: Query must not be empty; anonymized query mapping cannot be invented.`);
    const url = pi >= 0 ? page(cells[pi] ?? "", where, site) : null;
    const positionRaw = oi >= 0 ? cells[oi] ?? "" : "";
    const position = positionRaw === "" ? null : numeric(positionRaw, `${where} Position`);
    if (searchType !== "discover" && impressions > 0 && (position === null || position < 1)) fail(`${where}: Position must be at least 1 when impressions are positive.`);
    if (searchType === "discover" && position !== null && position !== 0) fail(`${where}: Discover has no average search position; omit Position or leave it empty/zero.`);
    const suppliedCtr = ti >= 0 ? percent(cells[ti] ?? "", `${where} CTR`) : null;
    if (impressions === 0 && suppliedCtr !== null && suppliedCtr > 0) fail(`${where}: positive CTR is incompatible with zero impressions.`);
    const ctr = impressions > 0 ? clicks / impressions : null;

    if (suppliedCtr !== null && ctr !== null && Math.abs(suppliedCtr - ctr) > 0.0001) discrepancies += 1;
    const row: SearchRow = { query, page: url, clicks, impressions, ctr, position: searchType === "discover" || impressions === 0 ? null : position, suppliedCtr };
    const identity = key(row); if (seen.has(identity)) fail(`${where}: duplicate dimensional row. Export one aggregate per exact dimension; do not concatenate overlapping exports.`);
    seen.add(identity); rows.push(row);
  }
  if (discrepancies) warnings.push(`${discrepancies} supplied CTR values differ from clicks/impressions beyond 0.01 percentage points; recommendations use recomputed CTR.`);
  if (dimensions === "query") warnings.push("Queries-only export contains no page URLs. Blog origin/basePath and query-to-page mapping cannot be verified from these rows.");
  return { rows, warnings, source: { file: input.file, sha256: createHash("sha256").update(input.data).digest("hex"), bytes: input.data.length, rows: rows.length, dimensions, searchType, window: dates, metadata: "user-supplied; CSV coverage and filters not independently verified" } };
}
function totals(rows: SearchRow[]): SearchMetrics {
  let clicks = 0, impressions = 0, weighted = 0, positioned = 0;
  for (const row of rows) { clicks += row.clicks; impressions += row.impressions; if (!Number.isSafeInteger(clicks) || !Number.isSafeInteger(impressions)) fail("Imported count totals exceed safe numeric precision."); if (row.position !== null) { weighted += row.position * row.impressions; positioned += row.impressions; } }
  if (!Number.isFinite(weighted)) fail("Weighted positions exceed numeric precision.");
  return { clicks, impressions, ctr: impressions > 0 ? clicks / impressions : null, position: positioned > 0 ? weighted / positioned : null };
}
function metrics(row: SearchRow): SearchMetrics { return { clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position }; }
function change(current: SearchRow, previous: SearchRow): SearchChange { return { clicks: current.clicks - previous.clicks, impressions: current.impressions - previous.impressions, ctrPoints: current.ctr !== null && previous.ctr !== null ? (current.ctr - previous.ctr) * 100 : null, position: current.position !== null && previous.position !== null ? current.position - previous.position : null, clickRatio: previous.clicks > 0 ? current.clicks / previous.clicks - 1 : null }; }
const LIMITATIONS = [
  "Only imported rows are analyzed. Search Console can omit anonymized queries or truncate tables; missing rows are unknown, never zero.",
  "Row totals and impression-weighted position describe this imported grouping, not property-level totals; page and property aggregations differ.",
  "Export zeros can represent values unavailable in the report. Zero-impression CTR/position remain null; zero clicks alone do not prove an indexing problem.",
  "Date windows and search type are supplied by the user. Identical country/device/appearance/property filters, completeness and data finality are not independently verified.",
  "Average position is not a stable rank. Geography, device, search features, seasonality and demand can change observed metrics; no causal or statistical-significance claim is made.",
];
export function analyzeSearchPerformance(input: SearchPerformanceInput): SearchPerformanceAnalysis {
  const site = scope(input.origin, input.basePath);
  const currentWindow = window(input.currentStart, input.currentEnd, "current"), previousWindow = window(input.previousStart, input.previousEnd, "previous");
  if (!input.previousFile && (previousWindow || input.previousSearchType !== undefined)) fail("Previous metadata requires previousFile.");
  const currentType = type(input.searchType), previousType = type(input.previousSearchType) ?? currentType;
  const current = load(input.file, site, currentWindow, currentType);
  const previous = input.previousFile ? load(input.previousFile, site, previousWindow, previousType) : null;
  if (previous && current.source.dimensions !== previous.source.dimensions) fail("Current and previous exports must have the same dimensions; separate Pages/Queries tables cannot reconstruct joint Query+Page rows.");
  const warnings = [...current.warnings, ...(previous?.warnings ?? [])];
  if (currentType === null) warnings.push("Search type is unknown; comparison recommendations are disabled. Supply searchType for both exports or an explicit previousSearchType override.");
  let reason = "No previous export supplied.";
  if (previous) {
    if (!currentWindow || !previousWindow) reason = "Both exports require explicit start/end dates before changes can be interpreted.";
    else if (currentType === null || previousType === null) reason = "Search type metadata is unknown; changes are not compared.";
    else if (currentType !== previousType) reason = "Search types differ; changes are not comparable.";
    else if (previousWindow.end >= currentWindow.start) reason = "Previous period overlaps or follows the current period; changes are not compared.";
    else if (currentWindow.days !== previousWindow.days) reason = "Period durations differ; raw click declines would be misleading, so change recommendations are disabled.";
    else reason = "Matched dimensions, explicit same search type and nonoverlapping equal-duration periods. Other filters and data finality still need verification.";
  }
  const enabled = !!previous && !!currentWindow && !!previousWindow && currentType !== null && currentType === previousType && previousWindow.end < currentWindow.start && currentWindow.days === previousWindow.days;
  if (previous && !enabled) warnings.push(reason);
  const prior = new Map((previous?.rows ?? []).map((row) => [key(row), row]));
  const now = new Set(current.rows.map(key));
  const rows: SearchComparedRow[] = current.rows.map((row) => { const old = prior.get(key(row)); return { ...row, previous: old ? metrics(old) : null, change: enabled && old ? change(row, old) : null }; });
  const matchedRows = previous ? rows.filter((row) => row.previous !== null).length : 0;
  const missingPreviousRows = previous ? rows.length - matchedRows : 0;
  const missingCurrentRows = previous ? previous.rows.filter((row) => !now.has(key(row))).length : 0;
  if (missingPreviousRows || missingCurrentRows) warnings.push(`${missingPreviousRows} current rows absent from previous export and ${missingCurrentRows} previous rows absent from current export. Missing rows have no zero-filled values or decline recommendation.`);
  const recommendations: SearchRecommendation[] = [];
  const add = (kind: SearchRecommendation["kind"], row: SearchComparedRow, reasonText: string, action: string, limitations: string[] = [], pages: string[] = []): void => { recommendations.push({ kind, query: row.query, page: row.page, pages, observed: metrics(row), previous: row.previous, change: row.change, reason: reasonText, action, limitations }); };

  const visibility = rows.filter((row) => row.impressions > 0 && (row.position === null || (row.position >= 4 && row.position <= 20))).sort((a, b) => b.impressions - a.impressions || key(a).localeCompare(key(b))).slice(0, 10);
  for (const row of visibility) add(row.page === null ? "query-review" : "visibility-review", row, `${row.impressions} imported impressions, ${row.clicks} clicks${row.position === null ? "" : ` and average position ${row.position}`}. Prioritized among the most-visible eligible imported rows.`, row.page === null ? "Inspect this query in Search Console and export its actual pages before choosing or rewriting an article." : "Review whether this page directly answers the observed search intent, has useful evidence and accurate preview text; inspect its actual queries before editing.", ["Selection uses the top ten impression counts among rows with average position 4–20 (or no applicable position). This is a disclosed review heuristic, not Google's ranking criteria or proof of recoverable traffic.", "No universal expected CTR, uplift or search-intent mapping is assumed."]);
  if (enabled) {
    const declines = rows.filter((row) => row.change !== null && row.change.clicks < 0).sort((a, b) => (a.change?.clicks ?? 0) - (b.change?.clicks ?? 0) || key(a).localeCompare(key(b))).slice(0, 20);
    for (const row of declines) add("click-decline-review", row, `Matched exported clicks changed from ${row.previous?.clicks} to ${row.clicks} (${row.change?.clicks}) across the declared equal-duration periods.`, "Confirm matching report filters and final data, inspect query/page trends and indexing, and compare seasonality before deciding whether the content needs a substantive update.", ["A decline is an observation, not evidence of an algorithm penalty, content decay or a causal effect.", "No statistical significance or promised recovery is inferred."]);
  }
  if (current.source.dimensions === "query-page") {
    const groups = new Map<string, SearchComparedRow[]>();
    for (const row of rows) { if (row.query === null || row.impressions === 0) continue; const group = groups.get(row.query) ?? []; group.push(row); groups.set(row.query, group); }
    const multi = [...groups].filter(([, group]) => new Set(group.map((row) => row.page)).size > 1).sort((a, b) => totals(b[1]).impressions - totals(a[1]).impressions || a[0].localeCompare(b[0])).slice(0, 10);
    for (const [query, group] of multi) {
      const sample = group[0]; if (!sample) continue;
      recommendations.push({ kind: "query-url-review", query, page: null, pages: group.map((row) => row.page ?? "").sort(), observed: totals(group), previous: null, change: null, reason: `The same exported query has positive impressions for ${group.length} distinct URLs in the joint Query+Page export.`, action: "Inspect whether the pages serve distinct intents and whether the intended canonical/internal links are clear; consolidate only if the content actually overlaps.", limitations: ["Multiple URLs for one query are not proof of cannibalization or harm.", "Metrics aggregate these imported page-query rows, not the query's property-level totals; no previous aggregate is fabricated."] });
    }
  }
  return { version: "2026-10-23.1", scope: { ...site, pageScopeVerified: current.source.dimensions !== "query" }, provenance: { current: current.source, previous: previous?.source ?? null }, totals: { current: totals(current.rows), previous: previous ? totals(previous.rows) : null, meaning: "Imported-row totals only; not Search Console property totals. Position is impression-weighted within the imported grouping." }, comparison: { enabled, reason, matchedRows, missingPreviousRows, missingCurrentRows }, rows, recommendations: recommendations.slice(0, MAX.recommendations), warnings, limitations: [...LIMITATIONS], sources: SOURCES.map((source) => ({ ...source })) };
}
