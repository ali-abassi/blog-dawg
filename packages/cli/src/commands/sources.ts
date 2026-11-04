import { existsSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { renderAll } from "../core/build.js";
import { extraPaths } from "../core/emit.js";
import { loadSite } from "../core/site.js";
import { checkSources, sourcePlan, validatePrevious } from "../core/source-health.js";
import { commandFlags, readUtf8File } from "./io.js";
import { writePrivateStrategyArtifact } from "./strategy.js";
import { envelope, flag, hasFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

export async function runSources(positional: string[], flags: Flags, json: boolean): Promise<Envelope> {
  commandFlags(flags, "sources check", ["limit", "timeout", "previous", "out"], ["replace", "dry-run"]);
  if (positional.length !== 2 || positional[0] !== "check" || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(positional[1]!)) throw new UsageError("Use sources check <directory-family>.");
  const limit = Number(flag(flags, "limit", "20")), timeout = Number(flag(flags, "timeout", "8000"));
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new UsageError("--limit must be an integer from 1 to 50.");
  if (!Number.isInteger(timeout) || timeout < 100 || timeout > 30000) throw new UsageError("--timeout must be an integer from 100 to 30000 milliseconds.");
  const output = flags.values.get("out"), previousFile = flags.values.get("previous"), dryRun = hasFlag(flags, "dry-run"), replace = hasFlag(flags, "replace");
  if (replace && !output) throw new UsageError("--replace requires --out.");
  if (flags.values.has("out") && !output || flags.values.has("previous") && !previousFile) throw new UsageError("--out and --previous need file paths.");
  if (output && previousFile && existsSync(output)) {
    const a = statSync(previousFile), b = statSync(output);
    if (realpathSync(previousFile) === realpathSync(output) || a.dev === b.dev && a.ino === b.ino) throw new UsageError("Output must not overwrite the previous receipt source.");
  }
  const root = resolve(resolveRoot(flags)), site = loadSite(root), rendered = renderAll(site, extraPaths(site));
  const family = positional[1]!, plan = sourcePlan(site, rendered, family, limit);
  let previous;
  if (previousFile) {
    let raw: unknown; try { raw = JSON.parse(readUtf8File(previousFile)); } catch (error) { if (error instanceof SyntaxError) throw new UsageError("Previous receipt must be valid JSON."); throw error; }
    previous = validatePrevious(raw, family, site.config.origin);
  }
  if (output) writePrivateStrategyArtifact(root, site, output, "{}\n", replace, true);
  const out = envelope("sources check");
  if (dryRun) {
    out.data = { family, origin: site.config.origin, dryRun: true, sources: plan.sources, omitted: plan.omitted, timeoutMs: timeout, networkRequests: 0, ...(output ? { file: resolve(output) } : {}) };
    say(json, `Planned ${plan.sources.length} source checks; no network requests or writes.`);
    return out;
  }
  const receipt = await checkSources(family, site.config.origin, plan, timeout, previous);
  if (output) writePrivateStrategyArtifact(root, site, output, `${JSON.stringify(receipt, null, 2)}\n`, replace, false);
  out.data = { ...receipt, ...(output ? { file: resolve(output) } : {}) };
  out.warnings = [receipt.limitation, ...(receipt.omitted ? [`${receipt.omitted} sources were omitted by the limit.`] : [])];
  for (const item of receipt.results) say(json, `${item.status} · ${item.change} · ${item.url} · ${item.slugs.join(", ")}`);
  say(json, receipt.limitation); return out;
}
