import type { SearchMetrics, SearchPerformanceAnalysis, SearchProvenance } from "./search-performance.js";
function metrics(value: SearchMetrics): string {
  return `${value.clicks} clicks / ${value.impressions} impressions · CTR ${value.ctr === null ? "unknown" : `${(value.ctr * 100).toFixed(2)}%`} · average position ${value.position === null ? "not available" : value.position.toFixed(2)}`;
}
function period(label: string, source: SearchProvenance): string {
  const dates = source.window;
  return `${label}: ${dates ? `${dates.start} to ${dates.end} (${dates.days} inclusive days)` : "period not supplied"} · ${source.searchType ?? "unknown search type"}.`;
}
function printable(value: string): string {

  return value.replace(/[\r\n\t]+/g, " ").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
export function searchPerformanceLines(analysis: SearchPerformanceAnalysis): string[] {
  const current = analysis.provenance.current, previous = analysis.provenance.previous;
  const lines = [
    `Search performance · ${current.dimensions} · ${current.searchType ?? "unknown search type"} · ${current.rows} supplied rows.`,
    period("Current", current),
    ...(previous ? [period("Previous", previous)] : []),
    `${metrics(analysis.totals.current)} in supplied rows only.`,
    `Comparison: ${analysis.comparison.reason}`,
  ];
  if (analysis.recommendations.length === 0) lines.push("No review recommendations from these supplied rows. This does not establish that the site has no search issues.");
  for (const recommendation of analysis.recommendations) {
    const target = [recommendation.query ? `Query: ${recommendation.query}` : "", recommendation.page ? `Page: ${recommendation.page}` : ""].filter(Boolean).join(" · ") || "Export review";
    lines.push("", `${recommendation.kind} · ${target}`);
    if (recommendation.pages.length) lines.push(`  Observed pages: ${recommendation.pages.join(" · ")}`);
    lines.push(`  Observed: ${metrics(recommendation.observed)}.`);
    if (recommendation.previous) lines.push(`  Previous matched row: ${metrics(recommendation.previous)}.`);
    lines.push(`  Reason: ${recommendation.reason}`, `  Action: ${recommendation.action}`);
    for (const limitation of recommendation.limitations) lines.push(`  Interpretation: ${limitation}`);
  }
  for (const warning of analysis.warnings) lines.push(`Warning: ${warning}`);
  for (const limit of analysis.limitations) lines.push(`Limit: ${limit}`);
  return lines.map(printable);
}
