import { readGrowth, writeGrowth, resolveCampaign, validateCampaignSlot, validateGrowthTarget, CAMPAIGN_SLOTS, type GrowthTarget } from "../core/growth.js";
import { loadSite } from "../core/site.js";
import { UsageError, envelope, flag, requireFlag, resolveRoot, say, type Flags, type Envelope } from "./shared.js";

import { commandFlags } from "./io.js";

function scope(flags: Flags): GrowthTarget {
  const category = flag(flags, "category"), post = flag(flags, "post");
  if (category && post) throw new UsageError("Choose --category or --post, not both.");
  return validateGrowthTarget(post ? "post" : category ? "category" : "site", post || category);
}
function same(a: GrowthTarget, b: GrowthTarget): boolean { return a.scope === b.scope && a.key === b.key; }
export function runCampaign(positional: string[], flags: Flags, json: boolean): Envelope {
  const root = resolveRoot(flags), action = positional[0] ?? "list", growth = readGrowth(root), out = envelope("campaign");
  commandFlags(flags, `campaign ${action}`, action === "set" ? ["category", "post", "title", "body", "href", "label", "image", "eyebrow", "slot"] : action === "enable" || action === "disable" ? ["category", "post", "slot"] : action === "preview" ? ["post"] : []);
  if (positional.length > (["set", "enable", "disable"].includes(action) ? 2 : 1)) throw new UsageError(`Too many positional arguments for campaign ${action}.`);
  if (action === "list") {
    out.data = { count: growth.campaigns.length, campaigns: growth.campaigns.map((item) => ({ ...item })), placements: growth.placements.map((item) => ({ scope: item.scope, key: item.key, slot: item.slot, campaign: item.campaign, enabled: item.enabled })) };
    for (const item of growth.campaigns) say(json, `${item.id} — ${item.title}`);
    for (const item of growth.placements) say(json, `  ${item.enabled ? "on" : "off"} ${item.scope}:${item.key || "all"} ${item.slot} → ${item.campaign}`);
    return out;
  }
  if (action === "preview") {
    const slug = requireFlag(flags, "post", "campaign preview"), site = loadSite(root), post = site.posts.find((item) => item.slug === slug);
    if (!post) throw new UsageError(`Post ${slug} does not exist.`);
    const placements = CAMPAIGN_SLOTS.map((slot) => { const resolved = resolveCampaign(growth, post, slot); return { slot, campaign: resolved?.id ?? "none", scope: resolved?.assignment.scope ?? "", key: resolved?.assignment.key ?? "" }; });
    out.data = { post: slug, placements };
    for (const item of placements) say(json, `${item.slot}: ${item.campaign}${item.scope ? ` (${item.scope}:${item.key || "all"})` : ""}`);
    return out;
  }
  const id = positional[1];
  if (!id) throw new UsageError("campaign set|enable|disable needs a campaign id.");
  const existing = growth.campaigns.find((item) => item.id === id), target = scope(flags);
  if (action === "set") {
    const value = (key: string, fallback: string | undefined): string => fallback === undefined ? requireFlag(flags, key, "campaign set") : flag(flags, key, fallback);
    const item = { id, title: value("title", existing?.title), body: flag(flags, "body", existing?.body ?? ""), href: value("href", existing?.href), label: value("label", existing?.label), image: flag(flags, "image", existing?.image ?? ""), eyebrow: flag(flags, "eyebrow", existing?.eyebrow ?? "") };
    growth.campaigns = [...growth.campaigns.filter((entry) => entry.id !== id), item];

    if (!existing || flags.values.has("slot") || flags.values.has("category") || flags.values.has("post")) {
      const slot = validateCampaignSlot(flag(flags, "slot", "after-intro"));
      growth.placements = growth.placements.filter((entry) => !(same(entry, target) && entry.slot === slot));
      growth.placements.push({ ...target, slot, campaign: id, enabled: true });
    }
  } else if (action === "enable" || action === "disable") {
    if (!existing) throw new UsageError(`Campaign ${id} does not exist.`);
    const enabled = action === "enable", scoped = flags.values.has("category") || flags.values.has("post") || flags.values.has("slot");
    if (scoped) {
      const slot = validateCampaignSlot(flag(flags, "slot", growth.placements.find((entry) => entry.campaign === id)?.slot ?? "after-intro"));
      growth.placements = growth.placements.filter((entry) => !(same(entry, target) && entry.slot === slot));
      growth.placements.push({ ...target, slot, campaign: id, enabled });
    } else {
      growth.placements = growth.placements.map((entry) => entry.campaign === id ? { ...entry, enabled } : entry);
    }
  } else throw new UsageError("campaign command is list, set, enable, disable or preview.");
  writeGrowth(root, growth);
  out.data = { id, action, file: "growth.json", rebuildRequired: true };
  say(json, `Campaign ${id} ${action === "set" ? "saved" : `${action}d`} in growth.json. Rebuild to publish changes.`);
  return out;
}
