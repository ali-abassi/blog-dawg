import { exportLeads, leadMetadata } from "../core/lead-server.js";
import { UsageError, envelope, requireFlag, resolveRoot, say, type Envelope, type Flags } from "./shared.js";

import { commandFlags } from "./io.js";

export function runLeads(positional: string[], flags: Flags, json: boolean): Envelope {
  const action = positional[0] ?? "list", root = resolveRoot(flags), out = envelope("leads");
  commandFlags(flags, `leads ${action}`, action === "export" ? ["out"] : []);
  if (positional.length > 1) throw new UsageError(`Too many positional arguments for leads ${action}.`);
  if (action === "list") {
    const metadata = leadMetadata(root);
    out.data = { ...metadata, localPreview: true, subscribed: false, emailSent: false };
    say(json, `${metadata.count} local preview request${metadata.count === 1 ? "" : "s"}. No subscriptions or emails sent.`);
    if (metadata.latest) say(json, `Latest: ${metadata.latest}; articles: ${metadata.posts.join(", ")}`);
    return out;
  }
  if (action !== "export") throw new UsageError("leads command is list or export --out <private-file.csv>.");
  const file = requireFlag(flags, "out", "leads export"), count = exportLeads(root, file);
  out.data = { count, file, localPreview: true };
  say(json, `Exported ${count} local preview requests to ${file}. Keep this file private.`);
  return out;
}
