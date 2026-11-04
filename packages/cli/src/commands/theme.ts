import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { loadConfig } from "../core/config.js";
import { loadSite } from "../core/site.js";
import { sourceDigest } from "../core/infographic.js";
import { buildOutputSafety, runBuild } from "./build.js";
import { envelope, first, flag, resolveRoot, say, UsageError, type Envelope, type Flags } from "./shared.js";

import { atomicReplaceFile } from "./config.js";
import { commandFlags, readUtf8File } from "./io.js";

export const THEMES = [
  { id: "editorial", name: "Editorial", description: "An open, serif-led journal. Generous space, a quiet contents rail, and long-form reading." },
  { id: "studio", name: "Studio", description: "A clear product publication. Bold sans type, a split lead story, and purposeful blue accents." },
  { id: "guide", name: "Guide", description: "Calm, chapter-led reading. Sticky contents, soft paper, and supporting figures that explain each idea." },
  { id: "ledger", name: "Ledger", description: "A compact field guide. Ruled masthead, numbered stories, and a warm paper canvas." },
];

function validTheme(id: string): string {
  if (THEMES.some(theme => theme.id === id) || id === "default") return id;
  throw new UsageError(`Unknown theme "${id}". Choose editorial, studio, guide, or ledger.`);
}

type RawConfig = { theme?: string; basePath?: string; [key: string]: object | string | number | boolean | undefined };

export function setTheme(root: string, id: string): void {
  loadConfig(root);
  const file = join(root, "blog.config.json");
  const original = readUtf8File(file), raw: RawConfig = JSON.parse(original);
  raw.theme = validTheme(id);
  atomicReplaceFile(file, `${JSON.stringify(raw, null, 2)}\n`, original);
}

function rewritePreview(dir: string, oldBase: string, nextBase: string): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) rewritePreview(path, oldBase, nextBase);
    else if (/\.(md|json|svg|html|css)$/.test(name) && oldBase !== "") {
      const source = readFileSync(path, "utf8");

      const escaped = oldBase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const pattern = new RegExp(`(["'(\\s])${escaped}(?=[/"')\\s])`, "g");
      writeFileSync(path, source.replace(pattern, `$1${nextBase}`));
    }
  }
}

async function preview(root: string, flags: Flags, json: boolean): Promise<Envelope> {
  const outDir = resolve(flag(flags, "out", join(root, "dist-preview")));
  const source = resolve(root);
  buildOutputSafety(root, outDir);
  if (outDir === source || source.startsWith(`${outDir}/`)) throw new UsageError("Preview output must not overwrite the content root or its parents.");
  const config = loadConfig(root);
  if (config.basePath === "") throw new UsageError("Theme comparison needs a non-empty basePath, for example /blog. Use theme use and build for root-mounted sites.");
  const scratch = mkdtempSync(join(tmpdir(), "blogdawg-themes-"));
  const out = envelope("theme");
  const selected = flag(flags, "themes", "editorial,studio,guide").split(",").map(id => THEMES.find(theme => theme.id === validTheme(id)));
  const choices = selected.filter((theme): theme is typeof THEMES[number] => theme !== undefined);
  if (choices.length === 0) throw new UsageError("Select at least one theme.");
  try {
    const original = await runBuild([], { values: new Map([["root", root], ["out", outDir]]), bools: new Set() }, true);
    if (!original.ok) { out.ok = false; out.errors.push(...original.errors); return out; }
    for (const theme of choices) {
      const target = join(scratch, theme.id);
      cpSync(source, target, { recursive: true, filter: path => ![outDir, join(source, "dist"), join(source, ".blogdawg"), join(source, ".blogkit"), join(source, "dist-preview")].some(excluded => path === excluded || path.startsWith(`${excluded}/`)) });
      rewritePreview(target, config.basePath, `/${theme.id}`);
      setTheme(target, theme.id);

      for (const post of loadSite(root).posts) {
        const changed = new Date(`${post.mtime}T00:00:00Z`);
        utimesSync(join(target, "content", "posts", `${post.slug}.md`), changed, changed);
      }

      for (const post of loadSite(target).posts) {
        const file = join(target, "content", "infographics", `${post.slug}.json`);
        if (!existsSync(file)) continue;
        const spec: { sourceDigest?: string } = JSON.parse(readFileSync(file, "utf8"));
        if (spec.sourceDigest) { spec.sourceDigest = sourceDigest(post); writeFileSync(file, JSON.stringify(spec)); }
      }
      const args: Flags = { values: new Map([["root", target], ["out", outDir]]), bools: new Set() };
      const built = await runBuild([], args, true);
      if (!built.ok) { out.ok = false; out.errors.push(...built.errors); }
      out.warnings.push(...built.warnings);
    }
    writeFileSync(join(outDir, "index.html"), gallery(choices));
    out.data = { out: outDir, themes: choices.map(theme => theme.id) };
    say(json, `Blog Dawg: ${choices.length} theme previews built at ${outDir}. Serve with blogdawg serve --root ${root} --out ${outDir}.`);
    return out;
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

function gallery(themes: typeof THEMES): string {
  const count = themes.length === 2 ? "Two" : themes.length === 3 ? "Three" : "A few";
  const sampleCopy: Record<string, string> = { editorial: "Good ideas,<br>well told.", studio: "Make something<br>worth reading.", guide: "Good advice,<br>one step at a time.", ledger: "A field guide to<br>better content." };
  const items = themes.map((theme, i) => `<a class="theme ${theme.id}" href="/${theme.id}/"><span class="number">0${i + 1} / TEMPLATE</span><div class="sample"><span>Harbor Notes</span><strong>${sampleCopy[theme.id]}</strong><span>GUIDES &nbsp; / &nbsp; IDEAS &nbsp; / &nbsp; PRACTICE</span></div><div class="description"><h2>${theme.name}<span>↗</span></h2><p>${theme.description}</p><b>Explore template →</b></div></a>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Blog Dawg — ${count.toLowerCase()} ways to tell a good story</title><style>*{box-sizing:border-box}body{margin:0;background:#fafaf8;color:#20211f;font-family:-apple-system,BlinkMacSystemFont,Arial,sans-serif}header,main,footer{max-width:1220px;margin:auto;padding:28px 40px}header{display:flex;justify-content:space-between;border-bottom:1px solid #deded8;font-size:14px}header b{font-size:21px;letter-spacing:-1px}header span{color:#62645f}main{padding-top:72px}small,.number{font-size:11px;letter-spacing:1.7px;font-weight:600}h1{font-family:Georgia,serif;font-size:clamp(38px,5vw,64px);font-weight:400;letter-spacing:-2px;line-height:1.08;max-width:800px;margin:20px 0}main>p{color:#65675f;font-size:18px;max-width:630px;line-height:1.65}.themes{display:grid;grid-template-columns:repeat(${Math.min(themes.length, 3)},minmax(0,1fr));gap:26px;margin-top:52px}.theme{display:block;min-width:0;color:inherit;text-decoration:none;border-top:1px solid #cbcfc7;padding-top:17px}.theme:hover b{color:#185acb}.number{color:#74776e}.sample{height:270px;padding:28px;margin-top:18px;display:flex;flex-direction:column;justify-content:space-between;overflow:hidden;background:#eeeee7}.sample>span:first-child{font-family:Georgia,serif;font-size:22px}.sample strong{font-size:32px;font-family:Georgia,serif;font-weight:400;line-height:1.13;letter-spacing:-1px}.sample>span:last-child{font-size:8px;letter-spacing:1px}.studio .sample{background:#eaf0f9}.studio .sample strong,.studio .sample>span:first-child{font-family:Arial,sans-serif;font-weight:700}.guide .sample{background:#f0f2eb;color:#333b37}.guide .sample strong,.guide .sample>span:first-child{font-family:system-ui,-apple-system,Arial,sans-serif;font-weight:400}.guide .sample strong{font-size:30px;line-height:1.2;letter-spacing:-.8px}.ledger .sample{background:#eee8dc;border-top:5px solid #31372e}.ledger .sample strong{font-size:29px}.description h2{display:flex;justify-content:space-between;font-size:21px;margin:22px 0 12px}.description h2 span{font-weight:400}.description p{min-height:76px;color:#63675f;font-size:14px;line-height:1.65}.description b{font-size:13px}footer{font-size:12px;color:#686b63;padding-top:65px;padding-bottom:35px}a:focus-visible{outline:3px solid #1c63d4;outline-offset:6px}@media(max-width:700px){header,main,footer{padding-left:24px;padding-right:24px}header span{font-size:11px}.themes{grid-template-columns:1fr;gap:40px}main{padding-top:42px}h1{letter-spacing:-1px}.sample{height:280px}.description p{min-height:0}}</style></head><body><header><b>Blog Dawg</b><span>CLI FIRST. READER FIRST.</span></header><main><small>THE TEMPLATE COLLECTION</small><h1>${count} ways to tell<br>a good story.</h1><p>Thoughtful blogs, built to be read. Choose a direction, make it yours, and manage everything from your terminal.</p><div class="themes">${items}</div></main><footer>Live template previews · Harbor Notes is a fictional sample publication · Opt-ins stay local in this demo.</footer></body></html>`;
}

export async function runTheme(positional: string[], flags: Flags, json: boolean): Promise<Envelope> {
  const action = first(positional, "list");
  commandFlags(flags, `theme ${action}`, action === "preview" ? ["out", "themes"] : []);
  if (positional.length > (action === "use" ? 2 : 1)) throw new UsageError(`Too many positional arguments for theme ${action}.`);
  const root = resolveRoot(flags);
  const out = envelope("theme");
  if (action === "preview") return preview(root, flags, json);
  if (action === "list") { out.data = { themes: THEMES }; for (const theme of THEMES) say(json, `${theme.id.padEnd(12)} ${theme.description}`); return out; }
  if (action !== "use") throw new UsageError("theme supports list, use <name>, and preview --out <dir>.");
  const id = validTheme(positional[1] ?? "");
  if (!existsSync(join(root, "blog.config.json"))) throw new UsageError("theme use needs --root pointing at a blog.");
  setTheme(root, id);
  out.data = { theme: id, root };
  say(json, `Blog Dawg: ${id} selected. Rebuild to apply the theme.`);
  return out;
}
