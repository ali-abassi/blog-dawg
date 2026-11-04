import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { infographicSpecPath, loadInfographic, sourceDigest, validateInfographic, writeInfographics } from "../core/infographic.js";
import { loadSite } from "../core/site.js";
import { envelope, flag, hasFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

import { atomicReplaceFile } from "./config.js";
import { buildOutputSafety } from "./build.js";
import { commandFlags, outputSafety, readUtf8File } from "./io.js";

export function runInfographic(positional: string[], flags: Flags, json: boolean): Envelope {
  commandFlags(flags, "infographic", ["data", "out"], ["dry-run", "refresh-source"]);
  if (positional.length !== 1) throw new UsageError("infographic needs one post slug.");
  const root = resolveRoot(flags);
  const site = loadSite(root);
  const slug = positional[0] ?? "";
  const post = site.posts.find((item) => item.slug === slug);
  if (!post) throw new UsageError(`infographic needs a known post slug. Available: ${site.posts.map((item) => item.slug).join(", ")}`);
  if (post.draft || post.noindex) throw new UsageError(`Infographics require a published, indexable post; ${slug} is a draft or noindex.`);
  const data = flag(flags, "data");
  const dryRun = hasFlag(flags, "dry-run");
  if (hasFlag(flags, "refresh-source") && data === "") throw new UsageError("--refresh-source requires --data <reviewed JSON file>.");
  let spec = data === "" ? loadInfographic(root, site.config, post) : validateInfographic(JSON.parse(readUtf8File(resolve(data))), hasFlag(flags, "refresh-source") ? undefined : post);
  spec = { ...spec, sourceDigest: sourceDigest(post) };
  const out = envelope("infographic");
  out.data = { slug, title: spec.title, items: spec.items.map((item) => ({ ...item })), sources: spec.sources, sourceDigest: sourceDigest(post), dryRun };
  if (dryRun) {
    say(json, `Blog Dawg: ${slug}: ${spec.items.length} source-derived items. Dry run; no files written.`);
    return out;
  }
  const outDir = resolve(flag(flags, "out", resolve(root, "dist")));
  buildOutputSafety(root, outDir);

  if (data !== "") {
    const file = infographicSpecPath(root, post);
    outputSafety(file);
    const original = existsSync(file) ? readUtf8File(file) : undefined;
    mkdirSync(dirname(file), { recursive: true }); atomicReplaceFile(file, `${JSON.stringify(spec, null, 2)}\n`, original);
    out.data.spec = file;
  }
  const files = writeInfographics(root, site.config, [post], outDir);
  out.data.files = files;
  say(json, `Blog Dawg: ${slug}: exported blog SVG, Pinterest PNG, X PNG, and source-linked caption to ${outDir}.`);
  return out;
}
