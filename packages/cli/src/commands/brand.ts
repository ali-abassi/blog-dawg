// `blogdawg brand`: make the blog look like the site it lives on.
//   capture --url <site>             computed styles, header/footer markup, copy and screenshots
//   apply --from <capture dir>       write brand tokens, theme and logo into blog.config.json
//   compare --site <url> --blog <url> side-by-side screenshots to judge the match
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { captureSite, parseColor, proposeBrand, screenshotPages, sideBySide, toHex, type Capture } from "../core/brand.js";
import { loadConfig } from "../core/config.js";
import { atomicReplaceFile } from "./config.js";
import { commandFlags } from "./io.js";
import { envelope, flag, hasFlag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

const USAGE = "Use brand capture --url <site> [--out dir] [--widths 1440,390] | brand apply --from <capture dir> [--dry-run] | brand compare --site <url> --blog <url> [--out dir].";

function httpUrl(value: string, name: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new UsageError(`--${name} must be an http(s) URL.`); }
  if (!/^https?:$/.test(url.protocol)) throw new UsageError(`--${name} must be an http(s) URL.`);
  return url.href;
}

async function capture(root: string, flags: Flags, json: boolean): Promise<Envelope> {
  const url = httpUrl(flag(flags, "url"), "url");
  const out = resolve(flag(flags, "out") || join(root, ".blogdawg", "brand"));
  const widths = flag(flags, "widths", "1440").split(",").map(Number).filter(width => Number.isInteger(width) && width >= 320 && width <= 2560);
  const result = await captureSite(url, out, widths.length ? widths : [1440]);
  const proposal = proposeBrand(result.capture);
  writeFileSync(join(out, "proposal.json"), `${JSON.stringify(proposal, null, 2)}\n`);
  const env = envelope("brand");
  env.data = { out, shots: result.shots, proposal, copy: result.capture.copy, fonts: result.capture.fonts, cssVariables: Object.keys(result.capture.vars).length };
  say(json, `Captured ${url} into ${out}`);
  for (const [key, value] of Object.entries(proposal.tokens)) say(json, `  ${key.padEnd(12)} ${value}`);
  say(json, `  theme        ${proposal.theme}`);
  for (const note of proposal.notes) say(json, `  note: ${note}`);
  say(json, `Copy: "${result.capture.copy.headline}" / "${result.capture.copy.sub.slice(0, 120)}"`);
  say(json, `Next: blogdawg brand apply --from ${out} --root <blog>`);
  return env;
}

async function downloadLogo(root: string, basePath: string, capture: Capture, ink: string): Promise<string> {
  const dir = join(root, "static", "brand");
  if (capture.logo?.svg) {
    mkdirSync(dir, { recursive: true });
    // Inline SVG logos often paint with currentColor, which turns black inside an <img>; bake in
    // the header's text colour.
    const colour = toHex(parseColor(capture.header?.color) ?? parseColor(ink) ?? [17, 17, 17]);
    const named = capture.logo.svg.includes("xmlns") ? capture.logo.svg : capture.logo.svg.replace("<svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"");
    const svg = named.replace(/currentColor/gi, colour);
    writeFileSync(join(dir, "logo.svg"), svg);
    return `${basePath}/brand/logo.svg`;
  }
  const src = capture.logo?.src || capture.icon;
  if (!src || !/^https?:/.test(src)) return "";
  try {
    const response = await fetch(src, { signal: AbortSignal.timeout(20000) });
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || !/^image\//.test(type)) return "";
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 512 * 1024) return "";
    const ext = type.includes("svg") ? ".svg" : type.includes("png") ? ".png" : type.includes("webp") ? ".webp" : type.includes("jpeg") ? ".jpg" : extname(new URL(src).pathname) || ".png";
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `logo${ext}`), bytes);
    return `${basePath}/brand/logo${ext}`;
  } catch { return ""; }
}

async function apply(root: string, flags: Flags, json: boolean): Promise<Envelope> {
  const from = resolve(flag(flags, "from") || join(root, ".blogdawg", "brand"));
  const file = join(from, "capture.json");
  if (!existsSync(file)) throw new UsageError(`No capture.json in ${from}; run blogdawg brand capture --url <site> first.`);
  const captured = JSON.parse(readFileSync(file, "utf8")) as Capture;
  const proposal = proposeBrand(captured);
  const configFile = join(root, "blog.config.json"), original = readFileSync(configFile, "utf8");
  const config = JSON.parse(original) as Record<string, unknown>;
  const current = loadConfig(root);
  const brand = { ...(config.brand as Record<string, unknown> | undefined ?? {}), ...proposal.tokens };
  const dryRun = hasFlag(flags, "dry-run");
  const logo = dryRun || hasFlag(flags, "keep-logo") ? "" : await downloadLogo(root, current.basePath.replace(/\/+$/, ""), captured, String(proposal.tokens.ink ?? ""));
  if (logo) brand.logo = logo;
  const next = { ...config, brand, theme: flag(flags, "theme") || proposal.theme };
  // Validate on a scratch copy before touching the real config.
  const scratch = mkdtempSync(join(tmpdir(), "blogdawg-brand-"));
  try { writeFileSync(join(scratch, "blog.config.json"), JSON.stringify(next)); loadConfig(scratch); } catch (error) { throw new UsageError(`The proposed brand does not validate: ${error instanceof Error ? error.message : String(error)}`); } finally { rmSync(scratch, { recursive: true, force: true }); }
  if (!dryRun) {
    copyFileSync(configFile, join(from, "blog.config.before.json"));
    atomicReplaceFile(configFile, `${JSON.stringify(next, null, 2)}\n`, original);
  }
  const env = envelope("brand");
  env.data = { dryRun, theme: next.theme, brand, logo, contrast: proposal.contrast, notes: proposal.notes, backup: dryRun ? "" : join(from, "blog.config.before.json") };
  say(json, `${dryRun ? "Would set" : "Set"} theme ${next.theme} and brand tokens${logo ? ` with logo ${logo}` : ""}.`);
  for (const [key, value] of Object.entries(proposal.contrast)) say(json, `  contrast ${key}: ${value}:1`);
  for (const note of proposal.notes) say(json, `  note: ${note}`);
  if (!dryRun) say(json, `Previous config kept at ${join(from, "blog.config.before.json")}. Next: build, then blogdawg brand compare.`);
  return env;
}

async function compare(root: string, flags: Flags, json: boolean): Promise<Envelope> {
  const site = httpUrl(flag(flags, "site"), "site"), blog = httpUrl(flag(flags, "blog"), "blog");
  const out = resolve(flag(flags, "out") || join(root, ".blogdawg", "brand"));
  const width = Number(flag(flags, "width", "1440"));
  const [left] = await screenshotPages([site], width, out, "compare-site");
  const [right] = await screenshotPages([blog], width, out, "compare-blog");
  const file = await sideBySide(left!, right!, join(out, `compare-${width}.png`));
  const env = envelope("brand");
  env.data = { site, blog, image: file };
  say(json, `Side by side (site left, blog right): ${file}`);
  return env;
}

export async function runBrand(positional: string[], flags: Flags, json: boolean): Promise<Envelope> {
  const action = positional[0] ?? "";
  commandFlags(flags, `brand ${action}`.trim(), ["url", "out", "widths", "from", "theme", "site", "blog", "width"], ["keep-logo", ...(action === "apply" ? ["dry-run"] : [])]);
  if (positional.length > 1 || !["capture", "apply", "compare"].includes(action)) throw new UsageError(USAGE);
  const root = resolveRoot(flags);
  if (action === "capture") return capture(root, flags, json);
  if (action === "apply") return apply(root, flags, json);
  return compare(root, flags, json);
}
