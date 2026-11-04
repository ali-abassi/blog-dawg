import { planCloudflare, writeCloudflare } from "../core/cloudflare.js";
import { commandFlags } from "./io.js";
import { envelope, flag, hasFlag, requireFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

export function runCloudflare(positional: string[], flags: Flags, json: boolean): Envelope {
  commandFlags(flags, "cloudflare", ["out", "name", "config", "plan", "requests-per-minute", "bulk-per-minute"], ["dry-run", "protect-directories", "protect-content"]);
  if (positional.length !== 1 || positional[0] !== "init") throw new UsageError("Use cloudflare init --out <built-site> --name <worker-name> [--config <file>] [--plan free|paid] [--protect-content] [--requests-per-minute 180] [--bulk-per-minute 60] [--protect-directories] [--dry-run].");
  const protectedContent = hasFlag(flags, "protect-content");
  if (!protectedContent && (flags.values.has("requests-per-minute") || flags.values.has("bulk-per-minute"))) throw new UsageError("Rate limits require --protect-content.");
  const plan = planCloudflare(resolveRoot(flags), requireFlag(flags, "out", "cloudflare init"), requireFlag(flags, "name", "cloudflare init"), flag(flags, "config") || undefined, hasFlag(flags, "protect-directories"), flag(flags, "plan", "free"), protectedContent ? { requestsPerMinute: Number(flag(flags, "requests-per-minute", "180")), bulkPerMinute: Number(flag(flags, "bulk-per-minute", "60")) } : undefined);
  const dryRun = hasFlag(flags, "dry-run");
  if (!dryRun) writeCloudflare(plan);
  const out = envelope("cloudflare");
  out.warnings = plan.warnings;
  out.data = {
    action: "init", dryRun, provider: "cloudflare-workers-static-assets", name: plan.name, config: plan.config, out: plan.out,
    files: plan.files.map(file => ({ path: file.path, content: file.content, changed: file.previous !== file.content })),
    bulkIndexExclusions: plan.indexExclusions,
    capacity: { ...plan.capacity, redirects: plan.redirectCapacity }, redirects: plan.redirects,
    protection: plan.protection ? { proposal: plan.protection.path, applied: false, status: "review-required", clientSearch: plan.protection.clientSearch, bulkIndexPaths: plan.protection.bulkIndexPaths } : null,
    contentProtection: plan.contentProtection ? { generated: true, deployed: false, worker: plan.contentProtection.path, requestsPerMinute: plan.contentProtection.requestsPerMinute, bulkPerMinute: plan.contentProtection.bulkPerMinute, verifiedSignal: "optional Cloudflare edge metadata; never User-Agent", discovery: "llms.txt" } : null,
    commands: {
      validate: ["npx", "wrangler", "deploy", "--dry-run", "--config", plan.config],
      preview: ["npx", "wrangler", "dev", "--local", "--config", plan.config],
      deploy: ["npx", "wrangler", "deploy", "--config", plan.config],
    },
  };
  say(json, `Blog Dawg: ${dryRun ? "validated" : "prepared"} Cloudflare Static Assets for ${plan.name}.`);
  say(json, `  ${plan.config}`);
  for (const warning of plan.warnings) say(json, `  warning ${warning}`);
  return out;
}
