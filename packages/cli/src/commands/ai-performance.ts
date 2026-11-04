import { resolve } from "node:path";
import { loadConfig } from "../core/config.js";
import { analyzeAiSearchPerformance, type AiDimension, type AiPerformanceInput, type AiSearchType } from "../core/ai-search-performance.js";
import { envelope, requireFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

export function runAiPerformance(positional: string[], flags: Flags, json: boolean): Envelope {
  if (positional.length) throw new UsageError("ai-performance accepts no positional arguments.");
  const allowed = new Set(["root", "json", "file", "dimension", "search-type", "previous-file", "current-start", "current-end", "previous-start", "previous-end"]);
  for (const key of [...flags.values.keys(), ...flags.bools]) if (!allowed.has(key)) throw new UsageError(`Unsupported ai-performance flag --${key}.`);
  for (const key of flags.bools) if (key !== "json") throw new UsageError(`--${key} needs a value.`);
  if (flags.values.has("json")) throw new UsageError("--json is a boolean flag without a value.");
  const dimension = requireFlag(flags, "dimension", "ai-performance");
  if (!["page", "date", "country", "device"].includes(dimension)) throw new UsageError("--dimension is page, date, country or device.");
  const searchType = flags.values.get("search-type");
  if (searchType !== undefined && !["text", "multimodal"].includes(searchType)) throw new UsageError("--search-type is text or multimodal.");
  const config = loadConfig(resolve(resolveRoot(flags)));
  const input: AiPerformanceInput = { file: requireFlag(flags, "file", "ai-performance"), origin: config.origin, basePath: config.basePath, dimension: dimension as AiDimension };
  if (searchType !== undefined) input.searchType = searchType as AiSearchType;
  for (const [flag, field] of [["previous-file", "previousFile"], ["current-start", "currentStart"], ["current-end", "currentEnd"], ["previous-start", "previousStart"], ["previous-end", "previousEnd"]] as const) {
    const value = flags.values.get(flag); if (value !== undefined) input[field] = value;
  }
  const analysis = analyzeAiSearchPerformance(input), out = envelope("ai-performance"); out.data = { ...analysis }; out.warnings = analysis.warnings;
  const source = analysis.provenance.current;
  say(json, `Google AI Search performance · ${source.dimension} · ${source.searchType ?? "unknown search type"} · ${source.rows} supplied rows.`);
  say(json, `Current: ${source.window ? `${source.window.start} to ${source.window.end} (${source.window.days} inclusive days)` : "period not supplied"}.`);
  if (analysis.provenance.previous) { const previous = analysis.provenance.previous; say(json, `Previous: ${previous.window ? `${previous.window.start} to ${previous.window.end} (${previous.window.days} inclusive days)` : "period not supplied"}.`); }
  say(json, `Comparison: ${analysis.comparison.reason}`);
  if (!analysis.review.length) say(json, "No positive interpreted impression values to review in these rows.");
  for (const row of analysis.review) {
    const value = row.value.replace(/[\r\n\t]+/g, " ");
    say(json, `${value}: ${row.impressions} exported impressions${row.change === null ? "" : `; changed from ${row.previousImpressions} to ${row.impressions} (${row.change > 0 ? "+" : ""}${row.change})`}.`);
  }
  say(json, "Review these dimensions and confirm filters in Search Console before deciding on follow-up.");
  for (const warning of analysis.warnings) say(json, `Warning: ${warning}`);
  for (const limitation of analysis.limitations) say(json, `Limit: ${limitation}`);
  return out;
}
