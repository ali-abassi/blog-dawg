// `blogdawg indexnow init|submit`: create the key file, then after each deploy submit the
// blog URLs whose sitemap entry is new or changed since the last accepted submission.
import { loadConfig } from "../core/config.js";
import { changedUrls, createKey, findKey, inScope, keyIsLive, keyLocation, liveSitemap, readState, submit, writeState } from "../core/indexnow.js";
import { commandFlags } from "./io.js";
import { envelope, hasFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

export async function runIndexNow(positional: string[], flags: Flags, json: boolean): Promise<Envelope> {
  const action = positional[0];
  commandFlags(flags, `indexnow ${action ?? ""}`.trim(), [], action === "submit" ? ["all", "dry-run"] : []);
  if (positional.length !== 1 || (action !== "init" && action !== "submit")) throw new UsageError("Use indexnow init --root <blog>, then after deploying: indexnow submit --root <blog> [--all] [--dry-run].");
  const root = resolveRoot(flags), config = loadConfig(root), out = envelope("indexnow");
  if (action === "init") {
    const made = createKey(root);
    out.data = { key: made.key, file: made.file, keyLocation: keyLocation(config, made.key), created: made.created };
    say(json, made.created ? `Created ${made.file}.` : `Key file already exists: ${made.file}.`);
    say(json, `Deploy it so ${keyLocation(config, made.key)} is live, then run blogdawg indexnow submit after each deploy.`);
    out.warnings.push("Google does not use IndexNow. Bing, Yandex, Seznam, Naver and other participating engines share each submission.");
    return out;
  }
  const key = findKey(root);
  if (!key) throw new UsageError("No IndexNow key file in static/. Run blogdawg indexnow init, build and deploy first.");
  const live = await keyIsLive(config, key);
  if (!live.ok) {
    out.ok = false;
    out.errors.push({ code: "KEY-NOT-LIVE", message: `${live.url} returned ${live.status || "no response"} instead of the key. Deploy the blog, then submit.`, path: root });
    say(json, `blogdawg: ${out.errors[0]!.message}`);
    return out;
  }
  const sitemap = await liveSitemap(config);
  const scoped = sitemap.entries.filter(entry => inScope(config, entry.url));
  const state = readState(root), { changed, removed } = changedUrls(scoped, state, hasFlag(flags, "all"));
  const urls = [...changed, ...removed];
  out.data = { keyLocation: live.url, sitemaps: sitemap.fetched, liveUrls: scoped.length, outOfScope: sitemap.entries.length - scoped.length, changed, removed, dryRun: hasFlag(flags, "dry-run") };
  out.warnings.push(...sitemap.errors);
  if (!sitemap.entries.length) {
    out.ok = false;
    out.errors.push({ code: "NO-SITEMAP", message: `No URLs found in the live sitemap ${config.origin}${config.basePath}/sitemap.xml.`, path: root });
    return out;
  }
  say(json, `Live sitemap: ${scoped.length} blog URLs. New or changed since the last submission: ${changed.length}. Removed: ${removed.length}.`);
  if (!urls.length) { say(json, "Nothing to submit."); return out; }
  if (hasFlag(flags, "dry-run")) { for (const url of urls.slice(0, 20)) say(json, `  would submit ${url}`); return out; }
  const results = await submit(config, key, urls);
  out.data.results = results;
  const accepted = results.every(result => result.status === 200 || result.status === 202);
  for (const result of results) say(json, `  ${result.status || "error"} ${result.meaning} (${result.count} URLs)`);
  if (accepted) {
    const next = { submitted: Object.fromEntries(scoped.map(entry => [entry.url, entry.lastmod])) };
    writeState(root, next);
  } else {
    out.ok = false;
    out.errors.push({ code: "SUBMIT", message: results.filter(result => result.status !== 200 && result.status !== 202).map(result => `${result.status}: ${result.meaning}`).join("; "), path: root });
  }
  return out;
}
