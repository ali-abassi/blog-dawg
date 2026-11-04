import { readImages, writeImages, type ArticleImage } from "../core/images.js";
import { validateGrowthTarget } from "../core/growth.js";
import { envelope, flag, requireFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

import { commandFlags } from "./io.js";

export function runImage(positional: string[], flags: Flags, json: boolean): Envelope {
  const root = resolveRoot(flags), action = positional[0] ?? "list", config = readImages(root), out = envelope("image");
  commandFlags(flags, `image ${action}`, action === "set" ? ["category", "post", "src", "alt", "caption", "slot"] : []);
  if (positional.length > (action === "list" ? 1 : 2)) throw new UsageError(`Too many positional arguments for image ${action}.`);
  if (action === "list") {
    out.data = { count: config.images.length, images: config.images.map((image) => ({ ...image, enabled: image.enabled })) };
    for (const image of config.images) say(json, `${image.enabled ? "on" : "off"} ${image.id} · ${image.scope}:${image.key || "all"} · ${image.slot} · ${image.src}`);
    return out;
  }
  const id = positional[1];
  if (!id) throw new UsageError("image set|disable|enable needs an image id.");
  const existing = config.images.find((image) => image.id === id);
  if (action === "set") {
    const category = flag(flags, "category"), post = flag(flags, "post");
    if (category && post) throw new UsageError("Choose --category or --post, not both.");
    if (flag(flags, "slot", "mid-article") !== "mid-article") throw new UsageError("Only --slot mid-article is supported.");
    const explicitTarget = flags.values.has("post") || flags.values.has("category");
    const target = explicitTarget || !existing ? validateGrowthTarget(post ? "post" : category ? "category" : "site", post || category) : { scope: existing.scope, key: existing.key };
    const value = (key: string, fallback: string | undefined): string => fallback === undefined ? requireFlag(flags, key, "image set") : flag(flags, key, fallback);
    const image: ArticleImage = { id, ...target, slot: "mid-article", src: value("src", existing?.src), alt: value("alt", existing?.alt), caption: flag(flags, "caption", existing?.caption ?? ""), enabled: true };
    config.images = [...config.images.filter((item) => item.id !== id && !(item.scope === image.scope && item.key === image.key && item.slot === image.slot)), image];
  } else if (action === "disable" || action === "enable") {
    if (!existing) throw new UsageError(`Image ${id} does not exist.`);
    config.images = config.images.map((image) => image.id === id ? { ...image, enabled: action === "enable" } : image);
  } else throw new UsageError("image command is list, set, disable or enable.");
  writeImages(root, config);
  out.data = { id, action, file: "images.json", rebuildRequired: true };
  say(json, `Image ${id} saved in images.json. Rebuild to publish changes.`);
  return out;
}
