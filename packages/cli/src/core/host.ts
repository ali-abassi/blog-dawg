// Reads a host project (framework, build output, deploy target, robots.txt) so `blogdawg add`
// can wire a publication into it. Detection only reads files; nothing here writes.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, posix, relative, resolve, sep } from "node:path";

export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

export interface HostInfo {
  framework: string;
  label: string;
  outDir: string | null;
  publicDir: string | null;
  buildScript: string | null;
  packageManager: PackageManager;
  hasPackageJson: boolean;
  evidence: string[];
  unsupported: string | null;
  // A setting that stops the host build itself, so --out cannot work around it.
  blocked: string | null;
}

export interface Hosting {
  provider: string;
  config: string;
  servesDir: string | null;
  notes: string[];
}

type Pkg = { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; homepage?: string; packageManager?: string };

const CONFIG_EXT = ["ts", "mts", "mjs", "js", "cjs"];

export function readText(path: string): string | null {
  try { return statSync(path).isFile() ? readFileSync(path, "utf8") : null; } catch { return null; }
}

function firstConfig(dir: string, stem: string): { path: string; text: string } | null {
  for (const ext of CONFIG_EXT) {
    const path = join(dir, `${stem}.config.${ext}`), text = readText(path);
    if (text !== null) return { path, text: withoutComments(text) };
  }
  return null;
}

function stringOption(text: string | undefined | null, key: string): string | null {
  if (!text) return null;
  const match = new RegExp(`\\b${key}\\s*:\\s*["'\`]([^"'\`]+)["'\`]`).exec(text);
  return match ? match[1]! : null;
}

// Comments are dropped so a commented-out setting is not read as a live one. Strings are kept whole,
// and an escaped slash belongs to a regular expression ("/\\/*$/"), not to a comment.
function withoutComments(text: string): string {
  return text.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(?<!\\)\/\/[^\n]*|(?<!\\)\/\*[\s\S]*?\*\//g, (_, kept: string | undefined) => kept ?? " ");
}

export function toPosix(path: string): string {
  const cleaned = path.split(sep).join("/").replace(/^\.\//, "").replace(/\/+$/, "");
  return cleaned === "" ? "." : posix.normalize(cleaned);
}

function rel(project: string, path: string): string {
  return toPosix(relative(project, path)) || ".";
}

export function readPackage(project: string): Pkg | null {
  const text = readText(join(project, "package.json"));
  if (text === null) return null;
  try { return JSON.parse(text) as Pkg; } catch { throw new Error("package.json is not valid JSON."); }
}

function packageManager(project: string, pkg: Pkg | null): PackageManager {
  const declared = /^(npm|pnpm|yarn|bun)@/.exec(pkg?.packageManager ?? "");
  if (declared) return declared[1] as PackageManager;
  if (existsSync(join(project, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(project, "yarn.lock"))) return "yarn";
  if (existsSync(join(project, "bun.lockb")) || existsSync(join(project, "bun.lock"))) return "bun";
  return "npm";
}

const BUILD_COMMANDS: [string, RegExp][] = [
  ["astro", /\bastro\s+build\b/], ["next", /\bnext\s+build\b/], ["nuxt", /\bnux[ti]\s+(generate|build)\b/],
  ["gatsby", /\bgatsby\s+build\b/], ["cra", /\breact-scripts\s+build\b/], ["eleventy", /\b(eleventy|@11ty\/eleventy)\b/],
  ["hugo", /\bhugo\b/], ["jekyll", /\bjekyll\s+build\b/], ["vite", /\bvite\s+build\b/],
];

function findBuildScript(scripts: Record<string, string>, kind: string, wanted?: string): string | null {
  if (wanted) return Object.hasOwn(scripts, wanted) ? wanted : null;
  const pattern = BUILD_COMMANDS.find(([name]) => name === kind)?.[1];
  const runs = (name: string) => pattern ? pattern.test(scripts[name] ?? "") : false;
  if (runs("build")) return "build";
  const named = Object.keys(scripts).filter(name => /(^|:)build$/.test(name) && runs(name));
  if (named.length) return named[0]!;
  const any = Object.keys(scripts).filter(runs);
  if (any.length) return any[0]!;
  return Object.hasOwn(scripts, "build") ? "build" : null;
}

function has(pkg: Pkg | null, name: string): boolean {
  return Boolean(pkg?.dependencies?.[name] ?? pkg?.devDependencies?.[name]);
}

function frameworkOf(project: string, pkg: Pkg | null): string {
  if (has(pkg, "astro")) return "astro";
  if (has(pkg, "next")) return "next";
  if (has(pkg, "@sveltejs/kit")) return "sveltekit";
  if (has(pkg, "nuxt")) return "nuxt";
  if (has(pkg, "gatsby")) return "gatsby";
  if (has(pkg, "react-scripts")) return "cra";
  if (has(pkg, "@11ty/eleventy")) return "eleventy";
  if (has(pkg, "vite")) return "vite";
  if (["hugo.toml", "hugo.yaml", "hugo.json"].some(name => existsSync(join(project, name)))) return "hugo";
  if (existsSync(join(project, "_config.yml")) && /jekyll/.test(readText(join(project, "Gemfile")) ?? "jekyll")) return "jekyll";
  return "unknown";
}

function viteHost(project: string, script: string): Partial<HostInfo> {
  const words = script.slice(script.search(/\bvite\s+build\b/)).split(/\s+/).slice(2);
  let root = ".", outFlag: string | null = null;
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    if (/^(&&|\|\||;|\|)$/.test(word)) break;
    if (word === "--outDir") outFlag = words[++i] ?? null;
    else if (word.startsWith("--outDir=")) outFlag = word.slice(9);
    else if (word.startsWith("-")) { if (!word.includes("=") && /^--(config|mode|base|c|m)$/.test(word)) i++; }
    else root = word;
  }
  const config = firstConfig(resolve(project, root), "vite") ?? firstConfig(project, "vite");
  const configRoot = stringOption(config?.text, "root");
  const viteRoot = resolve(project, root, root === "." && configRoot ? configRoot : ".");
  const outDir = outFlag ?? stringOption(config?.text, "outDir") ?? "dist";
  const publicDir = stringOption(config?.text, "publicDir") ?? "public";
  const evidence = [`vite build${root === "." ? "" : ` ${root}`} writes ${rel(project, resolve(viteRoot, outDir))}`];
  return { outDir: rel(project, resolve(viteRoot, outDir)), publicDir: rel(project, resolve(viteRoot, publicDir)), evidence };
}

function nextHost(project: string, outGiven: boolean): Partial<HostInfo> {
  const config = firstConfig(project, "next"), text = config?.text ?? "";
  const exported = /\boutput\s*:\s*["'`]export["'`]/.test(text);
  // Today's create-next-app turns cacheComponents on, and `next build` rejects it with a static export.
  if (config && !outGiven && /\bcacheComponents\s*:\s*true\b/.test(text)) {
    const name = basename(config.path);
    const steps = [
      "set cacheComponents: false",
      ...(/\bpartialPrefetching\s*:\s*true\b/.test(text) ? ["remove partialPrefetching (it requires cacheComponents)"] : []),
      ...(exported ? [] : ['add output: "export"']),
    ];
    return { blocked: `${name} sets cacheComponents: true, which Next.js cannot combine with the static export (output: "export") that the blog is added to. In ${name}, ${steps.join(", ")}, then run add again.${exported ? "" : " To keep cacheComponents, host the blog on its own and proxy /blog to it."} If it is off in the build you publish, pass --out <folder>.` };
  }
  if (!exported) return { unsupported: "Next.js without `output: \"export\"` serves pages from a server, so there is no static folder to add the blog to. Add `output: \"export\"` to next.config, or host the blog on its own (blogdawg build + any static host) and proxy /blog to it." };
  const distDir = stringOption(text, "distDir");
  return { outDir: distDir ?? "out", publicDir: "public", evidence: ["next.config sets output: \"export\""] };
}

// SvelteKit 3 takes its config from the sveltekit() plugin in vite.config; older projects use
// svelte.config. When vite.config names an adapter, SvelteKit uses that one.
function svelteHost(project: string): Partial<HostInfo> {
  const vite = firstConfig(project, "vite")?.text ?? "";
  const inVite = /["'](@sveltejs\/adapter-[\w-]+|svelte-adapter-[\w-]+)["']/.test(vite);
  const config = inVite ? vite : withoutComments(readText(join(project, "svelte.config.js")) ?? readText(join(project, "svelte.config.mjs")) ?? readText(join(project, "svelte.config.ts")) ?? "");
  if (!/adapter-static/.test(config)) return { unsupported: "SvelteKit without @sveltejs/adapter-static runs on a server. Switch to adapter-static, or host the blog separately and proxy /blog to it." };
  // vite.config holds other plugins' options too, so there only the adapter call's `pages` counts.
  const name = /\bimport\s+(\w+)\s+from\s+["']@sveltejs\/adapter-static["']/.exec(config)?.[1] ?? "adapter";
  const options = inVite ? new RegExp(`\\b${name}\\s*\\(\\s*(\\)|\\{[^}]*\\})`).exec(config)?.[1] : config;
  // `pages` set to something other than a plain string cannot be read here: add then asks for --out.
  const unreadable = options === undefined || /\bpages\s*[:,}]/.test(options);
  return { outDir: stringOption(options, "pages") ?? (unreadable ? null : "build"), publicDir: "static", evidence: [`${inVite ? "vite.config" : "svelte.config"} uses adapter-static`] };
}

function nuxtHost(script: string): Partial<HostInfo> {
  if (!/\bnux[ti]\s+generate\b/.test(script)) return { unsupported: "Nuxt `build` runs a server. Use `nuxt generate` for the build script, or host the blog separately and proxy /blog to it." };
  return { outDir: ".output/public", publicDir: "public", evidence: ["nuxt generate writes .output/public"] };
}

function eleventyHost(project: string, script: string): Partial<HostInfo> {
  const flagOut = /--output[=\s]+["']?([^\s"']+)/.exec(script)?.[1];
  const config = ["eleventy.config.js", "eleventy.config.mjs", ".eleventy.js", "eleventy.config.cjs"].map(name => readText(join(project, name))).find(Boolean);
  const configOut = /output\s*:\s*["'`]([^"'`]+)["'`]/.exec(config ?? "")?.[1];
  return { outDir: flagOut ?? configOut ?? "_site", publicDir: null, evidence: ["Eleventy writes _site unless output is configured"] };
}

function hugoHost(project: string): Partial<HostInfo> {
  const config = ["hugo.toml", "config.toml"].map(name => readText(join(project, name))).find(Boolean) ?? "";
  const publishDir = /publishDir\s*=\s*["']([^"']+)["']/.exec(config)?.[1];
  return { outDir: publishDir ?? "public", publicDir: "static", evidence: ["Hugo publishes to public unless publishDir is set"] };
}

const LABELS: Record<string, string> = {
  astro: "Astro", next: "Next.js (static export)", sveltekit: "SvelteKit (static)", nuxt: "Nuxt (generate)", gatsby: "Gatsby",
  cra: "Create React App", eleventy: "Eleventy", vite: "Vite", hugo: "Hugo", jekyll: "Jekyll", unknown: "Unrecognised project",
};

export function detectHost(projectInput: string, overrides: { out?: string | undefined; script?: string | undefined } = {}): HostInfo {
  const project = resolve(projectInput);
  const pkg = readPackage(project), scripts = pkg?.scripts ?? {};
  const framework = frameworkOf(project, pkg);
  const buildScript = pkg ? findBuildScript(scripts, framework, overrides.script) : null;
  if (overrides.script && !buildScript) throw new Error(`package.json has no "${overrides.script}" script.`);
  const script = buildScript ? scripts[buildScript] ?? "" : "";
  let found: Partial<HostInfo> = {};
  if (framework === "astro") {
    const config = firstConfig(project, "astro");
    found = { outDir: stringOption(config?.text, "outDir") ?? "dist", publicDir: stringOption(config?.text, "publicDir") ?? "public", evidence: ["astro build writes dist unless outDir is set"] };
  } else if (framework === "next") found = nextHost(project, Boolean(overrides.out));
  else if (framework === "sveltekit") found = svelteHost(project);
  else if (framework === "nuxt") found = nuxtHost(script);
  else if (framework === "gatsby") found = { outDir: "public", publicDir: "static", evidence: ["gatsby build writes public"] };
  else if (framework === "cra") found = { outDir: /BUILD_PATH=([^\s]+)/.exec(script)?.[1] ?? "build", publicDir: "public", evidence: ["react-scripts build writes build"] };
  else if (framework === "eleventy") found = eleventyHost(project, script);
  else if (framework === "vite") found = /\bvite\s+build\b/.test(script) ? viteHost(project, script) : { outDir: "dist", publicDir: "public", evidence: ["Vite writes dist by default"] };
  else if (framework === "hugo") found = hugoHost(project);
  else if (framework === "jekyll") found = { outDir: "_site", publicDir: ".", evidence: ["Jekyll builds into _site"] };
  const host: HostInfo = {
    framework, label: LABELS[framework] ?? framework, outDir: found.outDir ? toPosix(found.outDir) : null, publicDir: found.publicDir ? toPosix(found.publicDir) : null,
    buildScript, packageManager: packageManager(project, pkg), hasPackageJson: pkg !== null, evidence: found.evidence ?? [], unsupported: found.unsupported ?? null,
    blocked: found.blocked ?? null,
  };
  if (overrides.out) {
    host.outDir = rel(project, resolve(project, overrides.out));
    host.unsupported = null;
    host.evidence = [...host.evidence, `--out ${host.outDir} was given`];
  }
  return host;
}

// JSONC: drop comments and trailing commas without touching string contents (URLs contain "//").
export function parseJsonc(text: string): unknown {
  let out = "", inString = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!, next = text[i + 1];
    if (inString) {
      out += char;
      if (char === "\\") { out += next ?? ""; i++; }
      else if (char === "\"") inString = false;
    } else if (char === "\"") { inString = true; out += char; }
    else if (char === "/" && next === "/") { while (i < text.length && text[i] !== "\n") i++; out += "\n"; }
    else if (char === "/" && next === "*") { i += 2; while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++; i++; }
    else out += char;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

function candidateDirs(project: string): string[] {
  const dirs = [project];
  for (const entry of safeList(project)) {
    if (entry.startsWith(".") || entry === "node_modules" || entry === "dist") continue;
    const full = join(project, entry);
    try { if (statSync(full).isDirectory()) dirs.push(full); } catch { /* unreadable entries are skipped */ }
  }
  return dirs;
}

function safeList(dir: string): string[] {
  try { return readdirSync(dir).sort(); } catch { return []; }
}

type Wrangler = { assets?: { directory?: string; not_found_handling?: string; html_handling?: string; run_worker_first?: boolean | string[] }; site?: { bucket?: string }; pages_build_output_dir?: string; routes?: unknown[] };

function readWrangler(path: string): Wrangler | null {
  const text = readText(path);
  if (text === null) return null;
  if (path.endsWith(".toml")) {
    const directory = /\bdirectory\s*=\s*"([^"]+)"/.exec(text)?.[1], handling = /\bnot_found_handling\s*=\s*"([^"]+)"/.exec(text)?.[1];
    const first = /\brun_worker_first\s*=\s*(true|false)/.exec(text)?.[1], html = /\bhtml_handling\s*=\s*"([^"]+)"/.exec(text)?.[1];
    const bucket = /\bbucket\s*=\s*"([^"]+)"/.exec(text)?.[1], pages = /\bpages_build_output_dir\s*=\s*"([^"]+)"/.exec(text)?.[1];
    const assets = { ...(directory ? { directory } : {}), ...(handling ? { not_found_handling: handling } : {}), ...(html ? { html_handling: html } : {}), ...(first ? { run_worker_first: first === "true" } : {}) };
    return { ...(Object.keys(assets).length ? { assets } : {}), ...(bucket ? { site: { bucket } } : {}), ...(pages ? { pages_build_output_dir: pages } : {}) };
  }
  try { return parseJsonc(text) as Wrangler; } catch { return null; }
}

function cloudflareNotes(config: Wrangler, basePath: string, outMatches: boolean, servesDir: string | null, outDir: string | null, trailingSlash: boolean): string[] {
  const notes: string[] = [], base = basePath || "/";
  if (servesDir && outDir && !outMatches) notes.push(`The Worker deploys ${servesDir}, but the blog builds into ${outDir}, so the blog would not be deployed. Point --out at ${servesDir}.`);
  const first = config.assets?.run_worker_first;
  if (first === true) notes.push(`run_worker_first is true, so every request reaches your Worker before the static files. Make sure the Worker passes ${base}/* to env.ASSETS.fetch(request), or change run_worker_first to an array that ends with "!${base}/*".`);
  if (Array.isArray(first) && first.some(rule => rule === "/*" || rule === "/**") && !first.includes(`!${base}/*`)) notes.push(`run_worker_first sends ${base}/* to your Worker first. Add "!${base}/*" to serve blog pages straight from static assets, unless the Worker deliberately handles them.`);
  if (config.assets?.not_found_handling === "single-page-application") notes.push(`not_found_handling is single-page-application: a missing page under ${base}/ returns your app with status 200 instead of a 404 (a soft 404 search engines can index). Use "404-page", or have the Worker return ${base}/404.html with status 404 for misses under ${base}/.`);
  const html = config.assets?.html_handling;
  if (html === "none") notes.push(`html_handling is none, so ${base}/post/ will not serve ${base}/post/index.html. Remove it or use auto-trailing-slash.`);
  if (html === "drop-trailing-slash" && trailingSlash) notes.push("html_handling drops trailing slashes, but the blog's canonical URLs end in a slash. Set trailingSlash: false in blog.config.json or use auto-trailing-slash.");
  return notes;
}

export function detectHosting(projectInput: string, outDir: string | null, basePath: string, trailingSlash: boolean): Hosting[] {
  const project = resolve(projectInput), found: Hosting[] = [];
  const outAbs = outDir ? resolve(project, outDir) : null;
  for (const dir of candidateDirs(project)) {
    for (const name of ["wrangler.jsonc", "wrangler.json", "wrangler.toml"]) {
      const path = join(dir, name), config = readWrangler(path);
      if (!config) continue;
      const served = config.assets?.directory ?? config.site?.bucket ?? config.pages_build_output_dir ?? null;
      const servesAbs = served ? resolve(dir, served) : null;
      const servesDir = servesAbs ? rel(project, servesAbs) : null;
      found.push({ provider: "cloudflare", config: rel(project, path), servesDir, notes: cloudflareNotes(config, basePath, servesAbs === outAbs, servesDir, outDir, trailingSlash) });
    }
  }
  const vercelText = readText(join(project, "vercel.json"));
  if (vercelText !== null) {
    let vercel: { outputDirectory?: string; trailingSlash?: boolean } = {};
    try { vercel = JSON.parse(vercelText); } catch { /* reported as unreadable below */ }
    const notes: string[] = [];
    const servesDir = vercel.outputDirectory ? toPosix(vercel.outputDirectory) : null;
    if (servesDir && outDir && resolve(project, servesDir) !== outAbs) notes.push(`vercel.json deploys ${servesDir}, but the blog builds into ${outDir}. Point --out at ${servesDir}.`);
    if (vercel.trailingSlash === false && trailingSlash) notes.push("vercel.json sets trailingSlash: false, but the blog's canonical URLs end in a slash, so every canonical would redirect. Set trailingSlash: false in blog.config.json as well.");
    found.push({ provider: "vercel", config: "vercel.json", servesDir, notes });
  }
  const netlify = readText(join(project, "netlify.toml"));
  if (netlify !== null) {
    const publish = /\bpublish\s*=\s*["']([^"']+)["']/.exec(netlify)?.[1] ?? null, notes: string[] = [];
    const servesDir = publish ? toPosix(publish) : null;
    if (servesDir && outDir && resolve(project, servesDir) !== outAbs) notes.push(`netlify.toml publishes ${servesDir}, but the blog builds into ${outDir}. Point --out at ${servesDir}.`);
    found.push({ provider: "netlify", config: "netlify.toml", servesDir, notes });
  }
  const firebase = readText(join(project, "firebase.json"));
  if (firebase !== null) {
    let servesDir: string | null = null;
    try { const hosting = (JSON.parse(firebase) as { hosting?: { public?: string } | { public?: string }[] }).hosting; servesDir = (Array.isArray(hosting) ? hosting[0]?.public : hosting?.public) ?? null; } catch { /* unreadable */ }
    const notes = servesDir && outDir && resolve(project, servesDir) !== outAbs ? [`firebase.json serves ${servesDir}, but the blog builds into ${outDir}. Point --out at ${servesDir}.`] : [];
    found.push({ provider: "firebase", config: "firebase.json", servesDir: servesDir ? toPosix(servesDir) : null, notes });
  }
  return found;
}

export function detectOrigin(projectInput: string, publicDir: string | null): string | null {
  const project = resolve(projectInput), pkg = readPackage(project);
  const homepage = /^https:\/\/[a-z0-9.-]+(:\d+)?/i.exec(pkg?.homepage ?? "")?.[0];
  if (homepage) return homepage.toLowerCase();
  for (const dir of [publicDir ? resolve(project, publicDir) : null, project].filter((dir): dir is string => Boolean(dir))) {
    const cname = readText(join(dir, "CNAME"))?.trim();
    if (cname && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(cname)) return `https://${cname.toLowerCase()}`;
  }
  for (const dir of candidateDirs(project)) {
    for (const name of ["wrangler.jsonc", "wrangler.json"]) {
      const text = readText(join(dir, name));
      if (text === null) continue;
      let config: Wrangler;
      try { config = parseJsonc(text) as Wrangler; } catch { continue; }
      for (const route of config.routes ?? []) {
        const pattern = typeof route === "string" ? route : (route as { pattern?: string; custom_domain?: boolean }).pattern;
        const host = /^([a-z0-9.-]+\.[a-z]{2,})(\/|$)/i.exec(pattern ?? "")?.[1];
        if (host && !host.startsWith("*")) return `https://${host.toLowerCase()}`;
      }
    }
  }
  return null;
}

export interface RobotsPlan {
  path: string | null;
  before: string | null;
  after: string | null;
  notes: string[];
}

function blocksPath(robots: string, path: string): boolean {
  let applies = false, blocked = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const field = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!field) continue;
    const key = field[1]!.toLowerCase(), value = field[2]!.trim();
    if (key === "user-agent") applies = value === "*";
    else if (applies && key === "disallow" && value && (path.startsWith(value) || value === "/")) blocked = true;
    else if (applies && key === "allow" && value && path.startsWith(value) && value.length > 1) blocked = false;
  }
  return blocked;
}

const SOURCE_SKIP = new Set(["node_modules", "dist", "out", "build", "public", "static", "vendor", "docs", "coverage", "tests", "test", "__tests__", "e2e", "fixtures", "examples"]);

// A source file that writes User-agent and Sitemap lines is the site's real robots.txt.
export function findRobotsGenerator(projectInput: string, skip: string[] = []): { file: string; mentionsSitemap: string } | null {
  const project = resolve(projectInput), skipped = new Set(skip.map(dir => resolve(project, dir)));
  let budget = 20000;
  const priority = ["src", "app", "web", "site", "pages", "worker", "workers", "functions", "server", "lib"];
  const ordered = (dir: string) => {
    const entries = safeList(dir);
    return dir === project ? [...priority.filter(name => entries.includes(name)), ...entries.filter(name => !priority.includes(name))] : entries;
  };
  const walk = (dir: string, depth: number): { file: string; mentionsSitemap: string } | null => {
    for (const entry of ordered(dir)) {
      if (budget-- <= 0) return null;
      const full = join(dir, entry);
      if (entry.startsWith(".") || SOURCE_SKIP.has(entry) || skipped.has(full)) continue;
      let stats;
      try { stats = statSync(full); } catch { continue; }
      if (stats.isDirectory()) { if (depth < 5) { const hit = walk(full, depth + 1); if (hit) return hit; } continue; }
      if (!/\.(m?[jt]sx?|cjs)$/.test(entry) || /\.(test|spec)\./.test(entry) || stats.size > 512 * 1024) continue;
      const text = readText(full) ?? "";
      if (/User-agent:/i.test(text) && /Sitemap:/.test(text)) return { file: rel(project, full), mentionsSitemap: text };
    }
    return null;
  };
  return walk(project, 0);
}

export function planRobots(projectInput: string, publicDir: string | null, origin: string, basePath: string, skip: string[] = []): RobotsPlan {
  const project = resolve(projectInput), line = `Sitemap: ${origin}${basePath}/sitemap.xml`;
  const staticPath = publicDir ? join(project, publicDir, "robots.txt") : null;
  const before = staticPath ? readText(staticPath) : null;
  if (before === null) {
    const generator = findRobotsGenerator(project, skip);
    if (generator) {
      const listed = generator.mentionsSitemap.includes(`${basePath}/sitemap.xml`);
      return { path: null, before: null, after: null, notes: listed ? [] : [`${generator.file} generates robots.txt. Add this line to it: ${line}`] };
    }
  }
  if (!staticPath) return { path: null, before: null, after: null, notes: [`No static folder was found for robots.txt. Add this line to the site's robots.txt: ${line}`] };
  const notes: string[] = [];
  if (before !== null && blocksPath(before, `${basePath}/`)) notes.push(`robots.txt blocks ${basePath}/ for all crawlers, so search engines cannot read the blog. Remove that Disallow rule.`);
  if (before !== null && before.split(/\r?\n/).some(row => row.trim().toLowerCase() === line.toLowerCase())) return { path: rel(project, staticPath), before, after: before, notes };
  const after = before === null ? `User-agent: *\nAllow: /\n\n${line}\n` : `${before.replace(/\s*$/, "")}\n\n${line}\n`;
  return { path: rel(project, staticPath), before, after, notes };
}

export function hostCollision(projectInput: string, publicDir: string | null, basePath: string): string | null {
  if (!publicDir || !basePath) return null;
  const path = join(resolve(projectInput), publicDir, basePath.slice(1));
  return existsSync(path) && safeList(path).length ? `${rel(resolve(projectInput), path)}/ already has files, and the host copies them into the blog's output folder. Move them into the blog's static/ folder; if one uses the same path as a blog page, the blog build stops at the collision.` : null;
}
