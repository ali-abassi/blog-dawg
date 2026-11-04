import { existsSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { renderAll } from "../core/build.js";
import { createComparison } from "../core/comparison.js";
import { extraPaths } from "../core/emit.js";
import { loadSite } from "../core/site.js";
import { commandFlags, readUtf8File } from "./io.js";
import { writePrivateStrategyArtifact } from "./strategy.js";
import { envelope, hasFlag, requireFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

export function runCompare(positional: string[], flags: Flags, json: boolean): Envelope {
  commandFlags(flags, "compare", ["items", "review", "out"], ["replace", "dry-run"]);
  if (positional.length !== 1 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(positional[0]!)) throw new UsageError("compare needs one directory family slug.");
  const output = flags.values.get("out"), reviewFile = flags.values.get("review");
  if (!output && (hasFlag(flags, "replace") || hasFlag(flags, "dry-run"))) throw new UsageError("--replace and --dry-run require --out.");
  const slugs = requireFlag(flags, "items", "compare").split(",").map(value => value.trim());
  let review: unknown;
  if (reviewFile !== undefined) {
    if (!reviewFile) throw new UsageError("--review needs a JSON file.");
    try { review = JSON.parse(readUtf8File(reviewFile)); } catch (error) { if (error instanceof SyntaxError) throw new UsageError("Review input must be valid JSON."); throw error; }
    if (output && existsSync(output)) {
      const inputStat = statSync(reviewFile), outputStat = statSync(output);
      if (realpathSync(reviewFile) === realpathSync(output) || inputStat.dev === outputStat.dev && inputStat.ino === outputStat.ino) throw new UsageError("Comparison output must not overwrite its review source.");
    }
  }
  const root = resolve(resolveRoot(flags)), site = loadSite(root), rendered = renderAll(site, extraPaths(site));
  const comparison = createComparison(site, rendered, positional[0]!, slugs, review);
  const out = envelope("compare");
  const file = output ? writePrivateStrategyArtifact(root, site, output, comparison.markdown, hasFlag(flags, "replace"), hasFlag(flags, "dry-run")) : undefined;
  out.data = { ...comparison, ...(file ? { file, dryRun: hasFlag(flags, "dry-run"), privateArtifact: true } : {}) };
  out.warnings = ["Working draft: directory facts and submitted review evidence are not independently verified by Blog Dawg."];
  if (file) say(json, `${hasFlag(flags, "dry-run") ? "Validated draft export" : "Wrote draft"}: ${file}. Review it before publishing.`);
  else say(json, comparison.markdown);
  return out;
}
