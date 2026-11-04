import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { resolve } from "node:path";

export type AiDimension = "page" | "date" | "country" | "device";
export type AiSearchType = "text" | "multimodal";
export interface AiPerformanceInput {
  file: string; previousFile?: string; origin: string; basePath: string; dimension: AiDimension;
  searchType?: AiSearchType; currentStart?: string; currentEnd?: string; previousStart?: string; previousEnd?: string;
}
interface Window { start: string; end: string; days: number }
interface Row { value: string; exportedImpressions: number; impressions: number | null }
interface Source { file: string; sha256: string; bytes: number; rows: number; report: "Google AI Search performance"; dimension: AiDimension; searchType: AiSearchType | null; window: Window | null; metadata: string }
export interface AiPerformanceAnalysis {
  scope: { origin: string; basePath: string; pageScopeVerified: boolean };
  provenance: { current: Source; previous: Source | null };
  comparison: { enabled: boolean; reason: string; matchedRows: number; missingPreviousRows: number; missingCurrentRows: number };
  rows: (Row & { previous: Row | null; change: number | null })[];
  review: { value: string; impressions: number; previousImpressions: number | null; change: number | null; action: string }[];
  warnings: string[]; limitations: string[]; sources: { title: string; url: string; reviewed: string }[];
}
const LIMITS = { bytes: 8 * 1024 * 1024, rows: 25000, cell: 8192 };
function fail(message: string): never { throw new Error(`AI performance: ${message}`); }
function read(file: string): { path: string; data: Buffer; text: string } {
  const path = resolve(file), fd = openSync(path, "r");
  try {
    const stat = fstatSync(fd); if (!stat.isFile()) fail("CSV must be a regular file.");
    if (stat.size > LIMITS.bytes) fail(`CSV exceeds ${LIMITS.bytes} bytes.`);
    const buffer = Buffer.alloc(LIMITS.bytes + 1); let size = 0;
    while (size < buffer.length) { const n = readSync(fd, buffer, size, buffer.length - size, null); if (!n) break; size += n; }
    if (size > LIMITS.bytes) fail(`CSV exceeds ${LIMITS.bytes} bytes.`);
    const data = buffer.subarray(0, size); let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(data); } catch { fail("CSV must be valid UTF-8."); }
    return { path, data, text };
  } finally { closeSync(fd); }
}
function csv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = "", state: "plain" | "quoted" | "closed" = "plain";
  const pushCell = (): void => { row.push(cell.trim()); cell = ""; state = "plain"; if (row.length > 2) fail("CSV must contain only a dimension and Impressions."); };
  const pushRow = (): void => { pushCell(); if (row.some(Boolean)) rows.push(row); row = []; if (rows.length > LIMITS.rows + 1) fail(`CSV exceeds ${LIMITS.rows} data rows.`); };
  const input = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < input.length; i += 1) {
    const c = input[i] ?? ""; if (c === "\0") fail("CSV contains NUL bytes.");
    if (state === "quoted") { if (c === '"') { if (input[i + 1] === '"') { cell += '"'; i += 1; } else state = "closed"; } else cell += c === "\r" && input[i + 1] === "\n" ? "" : c; }
    else if (c === ",") pushCell();
    else if (c === "\n" || c === "\r") { pushRow(); if (c === "\r" && input[i + 1] === "\n") i += 1; }
    else if (state === "closed") { if (!/[ \t]/.test(c)) fail("Unexpected text after a closing CSV quote."); }
    else if (c === '"') { if (cell.trim()) fail("A CSV quote must begin its field."); cell = ""; state = "quoted"; }
    else cell += c;
    if (cell.length > LIMITS.cell) fail(`CSV cell exceeds ${LIMITS.cell} characters.`);
  }
  if (state === "quoted") fail("CSV has an unclosed quoted field.");
  if (cell || row.length || state === "closed") pushRow();
  if (rows.length < 2) fail("CSV needs a header and at least one data row."); return rows;
}
function scope(origin: string, basePath: string): { origin: string; basePath: string } {
  let url: URL; try { url = new URL(origin); } catch { fail("origin must be an absolute HTTP(S) origin."); }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) fail("origin must be an HTTP(S) origin without credentials, paths, query or fragments.");
  if (basePath !== "" && (!basePath.startsWith("/") || basePath.startsWith("//") || /[?#\\%\s]/.test(basePath) || basePath.split("/").some((part) => part === "." || part === ".."))) fail("basePath must be an empty or plain root-relative path without traversal.");
  return { origin: url.origin, basePath: basePath.replace(/\/+$/, "") };
}
function page(value: string, site: { origin: string; basePath: string }, where: string): string {
  if (/[\u0000-\u0020\\]/.test(value)) fail(`${where}: Page URL contains whitespace, controls or a backslash.`);
  const rawPath = value.split(/[?#]/)[0] ?? "";
  if (/%(?:2f|5c|2e)/i.test(rawPath) || rawPath.split("/").some((part) => part === "." || part === "..")) fail(`${where}: Page URL contains encoded separators or traversal.`);
  let url: URL; try { url = new URL(value); } catch { fail(`${where}: Page must be an absolute URL.`); }
  if (url.origin !== site.origin || url.username || url.password || url.hash) fail(`${where}: Page URL must match ${site.origin}, without credentials or fragments.`);
  let path: string; try { path = decodeURIComponent(url.pathname); } catch { fail(`${where}: Page URL has malformed encoding.`); }
  if (/%(?:2f|5c|2e)/i.test(url.pathname) || path.includes("\\") || path.includes("\0") || path.split("/").some((part) => part === "." || part === "..")) fail(`${where}: Page URL contains encoded separators or traversal.`);
  if (site.basePath && url.pathname !== site.basePath && !url.pathname.startsWith(`${site.basePath}/`)) fail(`${where}: Page is outside basePath ${site.basePath}.`);
  return url.href;
}
function day(value: string, label: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(`${label} must use YYYY-MM-DD.`);
  const n = Date.parse(`${value}T00:00:00Z`); if (!Number.isFinite(n) || new Date(n).toISOString().slice(0, 10) !== value) fail(`${label} contains an invalid calendar date.`); return n / 86400000;
}
function window(start: string | undefined, end: string | undefined, label: string): Window | null {
  if (start === undefined && end === undefined) return null; if (!start || !end) fail(`${label} requires both start and end dates.`);
  const first = day(start, label), last = day(end, label); if (last < first) fail(`${label} end precedes start.`); return { start, end, days: last - first + 1 };
}
const HEADERS: Record<AiDimension, string[]> = { page: ["top pages", "page", "pages"], date: ["date", "dates"], country: ["country", "countries", "top countries"], device: ["device", "devices"] };
function load(file: string, site: { origin: string; basePath: string }, dimension: AiDimension, searchType: AiSearchType | null, dates: Window | null): { source: Source; rows: Row[] } {
  const input = read(file), table = csv(input.text), header = (table.shift() ?? []).map((s) => s.toLowerCase());
  if (header.length !== 2 || header.filter((s) => HEADERS[dimension].includes(s)).length !== 1 || header.filter((s) => s === "impressions").length !== 1) fail(`Expected an AI Search ${dimension} dimension and Impressions only; confirm this is the Google AI Search performance report export.`);
  const vi = header.findIndex((s) => HEADERS[dimension].includes(s)), ii = header.indexOf("impressions"), seen = new Set<string>();
  const rows = table.map((cells, index): Row => {
    const where = `record ${index + 2}`; if (cells.length !== 2) fail(`${where}: expected two CSV fields.`);
    let value = cells[vi] ?? ""; if (!value || /[\u0000-\u001f\u007f-\u009f]/.test(value)) fail(`${where}: dimension must be nonempty and contain no control characters.`);
    if (dimension === "page") value = page(value, site, where);
    if (dimension === "date") { day(value, where); if (dates && (value < dates.start || value > dates.end)) fail(`${where}: date falls outside its declared period.`); }
    if (seen.has(value)) fail(`${where}: duplicate dimension row.`); seen.add(value);
    const raw = cells[ii] ?? ""; if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw)) fail(`${where}: Impressions must be a nonnegative whole count.`);
    const exportedImpressions = Number(raw.replace(/,/g, "")); if (!Number.isSafeInteger(exportedImpressions)) fail(`${where}: Impressions exceed a safe whole count.`);
    return { value, exportedImpressions, impressions: exportedImpressions === 0 ? null : exportedImpressions };
  });
  return { rows, source: { file: input.path, sha256: createHash("sha256").update(input.data).digest("hex"), bytes: input.data.length, rows: rows.length, report: "Google AI Search performance", dimension, searchType, window: dates, metadata: "User-declared report, filters and dates; CSV origin and coverage are not independently verified." } };
}
export function analyzeAiSearchPerformance(input: AiPerformanceInput): AiPerformanceAnalysis {
  if (!Object.hasOwn(HEADERS, input.dimension)) fail("dimension must be page, date, country or device.");
  if (input.searchType !== undefined && !["text", "multimodal"].includes(input.searchType)) fail("search type must be text or multimodal.");
  const site = scope(input.origin, input.basePath), currentWindow = window(input.currentStart, input.currentEnd, "current period"), previousWindow = window(input.previousStart, input.previousEnd, "previous period");
  if (!input.previousFile && previousWindow) fail("Previous dates require a previous file.");
  const type = input.searchType ?? null, current = load(input.file, site, input.dimension, type, currentWindow), previous = input.previousFile ? load(input.previousFile, site, input.dimension, type, previousWindow) : null;
  let reason = "No previous export supplied.";
  if (previous) {
    if (!currentWindow || !previousWindow) reason = "Both exports require explicit start/end dates.";
    else if (!type) reason = "Search type is unknown; changes are not compared.";
    else if (previousWindow.end >= currentWindow.start) reason = "Previous period overlaps or follows the current period.";
    else if (currentWindow.days !== previousWindow.days) reason = "Period durations differ.";
    else if (input.dimension === "date") reason = "Date rows cannot be compared by exact calendar-date key across nonoverlapping periods.";
    else reason = "Same declared dimension and search type, with nonoverlapping equal-duration periods. Confirm all other filters and data finality.";
  }
  // Dates are distinct keys across non-overlapping windows; they are not matched or aligned by weekday.
  const enabled = input.dimension !== "date" && !!previous && !!currentWindow && !!previousWindow && !!type && previousWindow.end < currentWindow.start && currentWindow.days === previousWindow.days;
  const prior = new Map((previous?.rows ?? []).map((row) => [row.value, row])), currentKeys = new Set(current.rows.map((row) => row.value));
  const rows = current.rows.map((row) => { const old = prior.get(row.value) ?? null; return { ...row, previous: old, change: enabled && old && row.impressions !== null && old.impressions !== null ? row.impressions - old.impressions : null }; });
  const matchedRows = previous ? rows.filter((row) => row.previous).length : 0, missingPreviousRows = previous ? rows.length - matchedRows : 0, missingCurrentRows = previous ? previous.rows.filter((row) => !currentKeys.has(row.value)).length : 0;
  const warnings: string[] = [];
  if (previous && !enabled) warnings.push(reason);
  if (input.dimension !== "date" && (missingPreviousRows || missingCurrentRows)) warnings.push(`${missingPreviousRows} current rows are absent from the previous export and ${missingCurrentRows} previous rows are absent from the current export. Missing rows are unknown, not zero.`);
  if (input.dimension !== "page") warnings.push("This dimension has no page URLs, so blog path scope cannot be verified from the CSV.");
  if (current.rows.some((row) => row.impressions === null) || previous?.rows.some((row) => row.impressions === null)) warnings.push("Exported zero can represent an unavailable value. The raw zero is preserved, while interpreted impressions and changes are null.");
  const review = rows.filter((row): row is typeof row & { impressions: number } => row.impressions !== null).sort((a, b) => b.impressions - a.impressions || a.value.localeCompare(b.value)).slice(0, 10).map((row) => ({ value: row.value, impressions: row.impressions, previousImpressions: row.previous?.impressions ?? null, change: row.change, action: "Review the report filters and this observed dimension in Search Console before deciding on follow-up." }));
  return { scope: { ...site, pageScopeVerified: input.dimension === "page" }, provenance: { current: current.source, previous: previous?.source ?? null }, comparison: { enabled, reason, matchedRows, missingPreviousRows, missingCurrentRows }, rows, review, warnings, limitations: ["AI Search report supplies impressions only; it does not establish clicks, CTR, positions, query-to-page mappings or ranking.", "The AI Search report is included in the ordinary Web dataset; do not add its impressions to Web totals.", "Exports may omit or truncate rows; report identity, dates, filters and finality are user-supplied and not verified from CSV.", "Exported zero can mean unavailable rather than an observed zero; no zero-based change is inferred.", "Differences are observations, not evidence of cause, statistical significance or guaranteed traffic."], sources: [{ title: "Google AI Search performance report", url: "https://support.google.com/webmasters/answer/16984139", reviewed: "2026-11-02" }, { title: "Control inclusion of content in AI experiences", url: "https://support.google.com/webmasters/answer/16908024", reviewed: "2026-11-02" }] };
}
