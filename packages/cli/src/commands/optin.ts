import { readGrowth, writeGrowth, resolveOptin, validateGrowthTarget, LOCAL_LEAD_ENDPOINT, type GrowthTarget } from "../core/growth.js";
import { loadSite } from "../core/site.js";
import { UsageError, envelope, flag, requireFlag, resolveRoot, say, type Envelope, type Flags } from "./shared.js";

import { commandFlags } from "./io.js";

function scope(flags: Flags): GrowthTarget {
  const category = flag(flags, "category"), post = flag(flags, "post");
  if (category && post) throw new UsageError("Choose --category or --post, not both.");
  return validateGrowthTarget(post ? "post" : category ? "category" : "site", post || category);
}
function same(a: GrowthTarget, b: GrowthTarget): boolean { return a.scope === b.scope && a.key === b.key; }
export function runOptin(positional: string[], flags: Flags, json: boolean): Envelope {
  const root = resolveRoot(flags), action = positional[0] ?? "list", growth = readGrowth(root), out = envelope("optin"), target = scope(flags);
  commandFlags(flags, `optin ${action}`, action === "set" ? ["category", "post", "title", "body", "button", "privacy", "endpoint", "resource", "image", "eyebrow", "image-caption", "consent-text", "assurance", "benefits"] : action === "disable" || action === "enable" ? ["category", "post"] : []);
  if (positional.length > 1) throw new UsageError(`Too many positional arguments for optin ${action}.`);
  if (action === "list") {
    out.data = { count: growth.optins.length, forms: growth.optins.map((item) => ({ ...item, benefits: item.benefits ?? [], enabled: item.enabled })) };
    for (const item of growth.optins) say(json, `${item.enabled ? "on" : "off"} ${item.scope}:${item.key || "all"} — ${item.title} (${item.endpoint === LOCAL_LEAD_ENDPOINT ? "local preview only" : item.endpoint})`);
    return out;
  }
  const existing = growth.optins.find((item) => same(item, target));
  if (action === "set") {
    const value = (key: string, fallback: string | undefined): string => fallback === undefined ? requireFlag(flags, key, "optin set") : flag(flags, key, fallback);
    const item = { ...target, enabled: true, title: value("title", existing?.title), body: flag(flags, "body", existing?.body ?? ""), button: value("button", existing?.button), privacy: value("privacy", existing?.privacy), endpoint: value("endpoint", existing?.endpoint), resource: flag(flags, "resource", existing?.resource ?? ""), image: flag(flags, "image", existing?.image ?? ""), eyebrow: flag(flags, "eyebrow", existing?.eyebrow ?? ""), imageCaption: flag(flags, "image-caption", existing?.imageCaption ?? ""), consentText: flag(flags, "consent-text", existing?.consentText ?? ""), assurance: flag(flags, "assurance", existing?.assurance ?? ""), benefits: flags.values.has("benefits") ? JSON.parse(flag(flags, "benefits")) : existing?.benefits ?? [] };
    growth.optins = [...growth.optins.filter((entry) => !same(entry, target)), item];
  } else if (action === "disable" || action === "enable") {
    let inherited = existing;
    if (!inherited && target.scope === "post") {
      const post = loadSite(root).posts.find((item) => item.slug === target.key);
      if (!post) throw new UsageError(`Post ${target.key} does not exist.`);
      inherited = resolveOptin(growth, post) ?? undefined;
    }
    inherited ??= growth.optins.find((entry) => entry.scope === "site");
    if (!inherited) throw new UsageError("No opt-in form to enable/disable. Create one with optin set.");
    growth.optins = [...growth.optins.filter((entry) => !same(entry, target)), { ...inherited, ...target, enabled: action === "enable" }];
  } else throw new UsageError("optin command is list, set, disable or enable.");
  writeGrowth(root, growth);
  out.data = { action, scope: target.scope, key: target.key, file: "growth.json", rebuildRequired: true };
  say(json, `Opt-in ${target.scope}:${target.key || "all"} saved. Rebuild to publish changes.`);
  return out;
}
