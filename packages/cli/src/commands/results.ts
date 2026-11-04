// `blogdawg results`: one review list from the latest Search Console pull, citation run and
// IndexNow submission. Reads saved results only; makes no network calls.
import { loadSite } from "../core/site.js";
import { buildResults } from "../core/results.js";
import { commandFlags } from "./io.js";
import { envelope, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

const TITLES: Record<string, string> = {
  write: "Questions answered without you", "refresh-snippet": "Seen but not clicked", recover: "Losing clicks",
  "keep-current": "Cited by AI answers", "review-or-noindex": "Nobody finds these", submit: "Not yet sent to IndexNow",
};

export function runResults(positional: string[], flags: Flags, json: boolean): Envelope {
  commandFlags(flags, "results");
  if (positional.length) throw new UsageError("results takes no arguments: blogdawg results --root <blog>.");
  const site = loadSite(resolveRoot(flags)), report = buildResults(site), out = envelope("results");
  out.data = report;
  const { searchConsole, citations } = report.sources;
  if (!searchConsole) out.warnings.push("No Search Console pull yet: run blogdawg search-console pull.");
  if (!citations) out.warnings.push("No citation run yet: run blogdawg citations check.");
  say(json, `Results for ${report.pages.length} published posts.`);
  say(json, `  Search Console: ${searchConsole ? `${searchConsole.window.start}..${searchConsole.window.end} (${searchConsole.property})` : "not pulled"}  ·  AI citations: ${citations ? citations.ranAt.slice(0, 16) : "not checked"}  ·  IndexNow: ${report.sources.indexNowUrls} URLs submitted`);
  for (const kind of Object.keys(TITLES)) {
    const items = report.actions.filter(action => action.kind === kind);
    if (!items.length) continue;
    say(json, `\n${TITLES[kind]} (${items.length})`);
    for (const item of items.slice(0, 6)) say(json, `  ${item.target}\n    ${item.reason}\n    -> ${item.action}`);
    if (items.length > 6) say(json, `  ...and ${items.length - 6} more (--json for all)`);
  }
  if (!report.actions.length) say(json, "\nNo actions: nothing measured needs attention.");
  for (const warning of out.warnings) say(json, `warning ${warning}`);
  return out;
}
