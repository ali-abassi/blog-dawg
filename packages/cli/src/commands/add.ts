// `blogdawg add [project]`: wire a publication into an existing project in one step.
// Detects the host build, keeps a copy of Blog Dawg inside the project, scaffolds blog/,
// chains the blog build after the host build, adds the sitemap to robots.txt and checks
// that the deploy target actually serves the blog.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../core/config.js";
import { canonicalPath, outputFile } from "../core/urls.js";
import { detectHost, detectHosting, detectOrigin, hostCollision, planRobots, readPackage, readText, toPosix, type HostInfo, type Hosting, type PackageManager } from "../core/host.js";
import { commandFlags } from "./io.js";
import { writeScaffold } from "./init.js";
import { envelope, flag, hasFlag, say, UsageError, type Envelope, type Flags } from "./shared.js";

const PACKAGE = "@aliabassi/blogdawg";
// The package was called @aliabassi/blogkit before the rename; add replaces it.
const LEGACY_PACKAGE = "@aliabassi/blogkit";
const VENDOR_DIR = "vendor/blogdawg";

interface Change { path: string; action: "create" | "update" | "keep"; summary: string }

interface Publication { origin: string; basePath: string; trailingSlash: boolean; exists: boolean; site: string; theme: string }

function quote(path: string): string {
  return /^[\w./@-]+$/.test(path) ? path : `"${path.replace(/(["\\$`])/g, "\\$1")}"`;
}

function titleCase(name: string): string {
  return name.replace(/^@[^/]+\//, "").split(/[-_.\s]+/).filter(Boolean).map(word => word[0]!.toUpperCase() + word.slice(1)).join(" ");
}

function publication(project: string, blogRoot: string, flags: Flags, host: HostInfo, warnings: string[]): Publication {
  if (existsSync(join(blogRoot, "blog.config.json"))) {
    const config = loadConfig(blogRoot);
    for (const key of ["origin", "base-path", "site", "theme"]) {
      if (flags.values.has(key)) warnings.push(`blog.config.json already exists, so --${key} was not applied. Change it with blogdawg config set.`);
    }
    return { origin: config.origin, basePath: config.basePath, trailingSlash: config.trailingSlash, exists: true, site: config.siteName, theme: (config as { theme?: string }).theme ?? "default" };
  }
  const origin = flag(flags, "origin") || detectOrigin(project, host.publicDir);
  if (!origin) throw new UsageError("add needs --origin https://your-domain.com. No origin was found in package.json \"homepage\", a CNAME file or wrangler routes.");
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(origin)) throw new UsageError(`--origin must be an https origin with no path, such as https://example.com (got "${origin}").`);
  const basePath = flag(flags, "base-path", "/blog");
  if (basePath === "") throw new UsageError("add mounts the blog inside an existing site, so --base-path cannot be empty. Use blogdawg init for a standalone publication.");
  const pkgName = (readPackage(project) as { name?: string } | null)?.name;
  const name = titleCase(pkgName || basename(project));
  return { origin, basePath, trailingSlash: true, exists: false, site: flag(flags, "site") || name, theme: flag(flags, "theme", "guide") };
}

function ownPackageDir(): { dir: string; version: string } {
  const dir = fileURLToPath(new URL("../../", import.meta.url));
  const text = readText(join(dir, "package.json"));
  const pkg = text ? JSON.parse(text) as { name?: string; version?: string } : {};
  if (pkg.name !== PACKAGE || !pkg.version) throw new Error(`Cannot find the ${PACKAGE} package that this CLI runs from (looked in ${dir}).`);
  return { dir, version: pkg.version };
}

function tarballName(version: string): string {
  return `aliabassi-blogdawg-${version}.tgz`;
}

interface PackagePlan { text: string; indent: string; json: Record<string, unknown>; scripts: Record<string, string>; changes: Change[]; vendored: string | null }

const LEGACY_CLI = /node\s+["']?[^"'\s]*\/blogkit\/packages\/cli\/dist\/cli\.js["']?/g;
const WIRED = /\b(blogdawg|blogkit)\s+build\b|\bblog:build\b|build-blog/;

function planPackage(project: string, host: HostInfo, blogDir: string, install: string, version: string): PackagePlan | null {
  const path = join(project, "package.json"), text = readText(path);
  if (text === null) return null;
  const json = JSON.parse(text) as Record<string, unknown>;
  const indent = /^([ \t]+)"/m.exec(text)?.[1] ?? "  ";
  const scripts = { ...(json.scripts as Record<string, string> | undefined ?? {}) };
  const changes: Change[] = [], out = quote(host.outDir!), root = quote(blogDir);
  const wanted: Record<string, string> = {
    "blog:check": `blogdawg check --root ${root}`,
    "blog:build": `blogdawg build --root ${root} --out ${out}`,
    "blog:serve": `blogdawg serve --root ${root} --out ${out} --port 4177`,
  };
  for (const [name, value] of Object.entries(scripts)) {
    if (Object.hasOwn(wanted, name) && /\b(blogdawg|blogkit)\b/.test(value)) continue;
    const migrated = value.replace(LEGACY_CLI, "blogdawg");
    if (migrated !== value) { scripts[name] = migrated; changes.push({ path: "package.json", action: "update", summary: `scripts.${name}: uses the project's own blogdawg instead of a path on one machine` }); }
  }
  const build = host.buildScript;
  const custom = build && WIRED.test(scripts[build] ?? "") && !/\b(blogdawg|blogkit)\s+build\b/.test(scripts[build] ?? "");
  if (custom && scripts["blog:build"] === undefined) {
    delete wanted["blog:build"];
    changes.push({ path: "package.json", action: "keep", summary: `scripts.${build} builds the blog through its own script, so no second blog:build was added` });
  }
  for (const [name, value] of Object.entries(wanted)) {
    const current = scripts[name];
    if (current === value) continue;
    if (current !== undefined && !/\b(blogdawg|blogkit)\b/.test(current)) { changes.push({ path: "package.json", action: "keep", summary: `scripts.${name} already runs something else, so it was left alone` }); continue; }
    scripts[name] = value;
    changes.push({ path: "package.json", action: current === undefined ? "create" : "update", summary: `scripts.${name} = ${value}` });
  }
  if (build && !WIRED.test(scripts[build] ?? "")) {
    scripts[build] = `${scripts[build]} && blogdawg build --root ${root} --out ${out}`;
    changes.push({ path: "package.json", action: "update", summary: `scripts.${build} now builds the blog after the site: ${scripts[build]}` });
  } else if (build) changes.push({ path: "package.json", action: "keep", summary: `scripts.${build} already builds the blog` });
  else {
    scripts.build = `blogdawg build --root ${root} --out ${out}`;
    changes.push({ path: "package.json", action: "create", summary: `scripts.build = ${scripts.build}` });
  }
  let vendored: string | null = null;
  if (install === "vendor") {
    vendored = `${VENDOR_DIR}/${tarballName(version)}`;
    const spec = `file:${vendored}`;
    const field = (json.dependencies as Record<string, string> | undefined)?.[PACKAGE] ? "dependencies" : "devDependencies";
    const deps = { ...(json[field] as Record<string, string> | undefined ?? {}) };
    for (const section of ["dependencies", "devDependencies"]) {
      const list = json[section] as Record<string, string> | undefined;
      if (list && Object.hasOwn(list, LEGACY_PACKAGE)) {
        changes.push({ path: "package.json", action: "update", summary: `${section}["${LEGACY_PACKAGE}"] removed: the package is now ${PACKAGE}` });
        if (section === field) delete deps[LEGACY_PACKAGE];
        else { const rest = { ...list }; delete rest[LEGACY_PACKAGE]; json[section] = rest; }
      }
    }
    if (deps[PACKAGE] !== spec) {
      changes.push({ path: "package.json", action: deps[PACKAGE] ? "update" : "create", summary: `${field}["${PACKAGE}"] = ${spec}` });
      deps[PACKAGE] = spec;
      json[field] = Object.fromEntries(Object.entries(deps).sort(([a], [b]) => a.localeCompare(b)));
    }
    const exists = existsSync(join(project, vendored));
    changes.push({ path: vendored, action: exists ? "keep" : "create", summary: exists ? "Blog Dawg package already vendored" : `copy of Blog Dawg ${version}, so the build works on any machine and in CI` });
  }
  json.scripts = scripts;
  return { text, indent, json, scripts, changes, vendored };
}

function vendor(project: string, own: { dir: string; version: string }): void {
  const dest = join(project, VENDOR_DIR), name = tarballName(own.version);
  mkdirSync(dest, { recursive: true });
  for (const file of readdirSync(dest)) {
    if (/^aliabassi-blog(dawg|kit)-.+\.tgz$/.test(file) && file !== name) rmSync(join(dest, file));
  }
  if (existsSync(join(dest, name))) return;
  const packed = spawnSync("npm", ["pack", own.dir, "--pack-destination", dest, "--ignore-scripts", "--silent"], { encoding: "utf8" });
  if (packed.status !== 0 || !existsSync(join(dest, name))) throw new Error(`npm pack failed: ${(packed.stderr || packed.stdout || "").trim().slice(0, 400)}`);
}

function runPackageManager(project: string, manager: PackageManager, args: string[], json: boolean): { ok: boolean; output: string } {
  const result = spawnSync(manager, args, { cwd: project, encoding: "utf8", stdio: json ? "pipe" : "inherit", env: process.env });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  return { ok: result.status === 0, output: output.slice(-2000) };
}

interface Verification { ok: boolean; ran: string; checks: { file: string; ok: boolean }[]; output: string }

function verify(project: string, host: HostInfo, blogDir: string, json: boolean): Verification {
  const script = host.buildScript ?? "build";
  const run = runPackageManager(project, host.packageManager, ["run", script], json);
  const out = join(project, host.outDir!), config = loadConfig(join(project, blogDir));
  const urls = [canonicalPath(config, config.basePath || "/"), `${config.basePath}/sitemap.xml`, `${config.basePath}/404.html`, `${config.basePath}/llms.txt`];
  const checks = urls.map(url => {
    const file = outputFile(out, url, config.trailingSlash);
    return { file: toPosix(relative(project, file)), ok: existsSync(file) };
  });
  const check = spawnSync(process.execPath, [fileURLToPath(new URL("../cli.js", import.meta.url)), "check", "--root", join(project, blogDir), "--json"], { encoding: "utf8" });
  let checked = false;
  try { checked = JSON.parse(check.stdout).ok === true; } catch { checked = false; }
  checks.push({ file: `blogdawg check --root ${blogDir}`, ok: checked });
  return { ok: run.ok && checks.every(item => item.ok), ran: `${host.packageManager} run ${script}`, checks, output: run.output };
}

function hostingWarnings(hosting: Hosting[]): string[] {
  return hosting.flatMap(item => item.notes.map(note => `${item.config}: ${note}`));
}

function report(json: boolean, host: HostInfo, pub: Publication, blogDir: string, changes: Change[], warnings: string[], dryRun: boolean): void {
  say(json, `Blog Dawg ${dryRun ? "plan" : "added"}: ${host.label} project, blog at ${pub.origin}${pub.basePath}/`);
  say(json, `  source ${blogDir}/  ->  output ${host.outDir}${pub.basePath}/  (after ${host.buildScript ? `npm run ${host.buildScript}` : "your build"})`);
  for (const change of changes) if (change.action !== "keep") say(json, `  ${change.action.padEnd(6)} ${change.path}  ${change.summary}`);
  for (const warning of warnings) say(json, `  warning ${warning}`);
}

export function runAdd(positional: string[], flags: Flags, json: boolean): Envelope {
  commandFlags(flags, "add", ["dir", "out", "script", "origin", "site", "theme", "base-path", "install"], ["dry-run", "verify", "skip-robots"]);
  if (flags.values.has("root")) throw new UsageError("add takes the project folder as its argument (blogdawg add ./my-app); --dir names the blog folder inside it.");
  if (positional.length > 1) throw new UsageError("add takes one project folder.");
  const project = resolve(positional[0] ?? process.cwd());
  if (!existsSync(project) || !statSync(project).isDirectory()) throw new UsageError(`${project} is not a folder.`);
  const install = flag(flags, "install", "vendor");
  if (!["vendor", "skip"].includes(install)) throw new UsageError("--install is vendor (keep a copy of Blog Dawg in the project, the default) or skip (use a blogdawg already on PATH).");
  const dryRun = hasFlag(flags, "dry-run"), out = envelope("add");
  const host = detectHost(project, { out: flag(flags, "out") || undefined, script: flag(flags, "script") || undefined });
  const stop = host.blocked ?? (host.unsupported && `${host.unsupported} If the site does produce a static folder, pass --out <folder>.`);
  if (stop) {
    out.ok = false;
    out.errors.push({ code: "UNSUPPORTED-HOST", message: stop, path: project });
    out.data = { host };
    say(json, `blogdawg: ${out.errors[0]!.message}`);
    return out;
  }
  if (!host.outDir) throw new UsageError(`Could not tell where ${basename(project)} writes its built site. Pass --out <folder> (for example --out dist).`);
  const blogDir = toPosix(flag(flags, "dir", "blog")), blogRoot = join(project, blogDir);
  const warnings: string[] = [];
  const pub = publication(project, blogRoot, flags, host, warnings);
  const own = ownPackageDir();
  const changes: Change[] = [];
  if (!pub.exists) changes.push({ path: `${blogDir}/`, action: "create", summary: `new publication "${pub.site}" (${pub.theme} theme) at ${pub.basePath}/` });
  const pkg = planPackage(project, host, blogDir, host.hasPackageJson ? install : "skip", own.version);
  if (pkg) changes.push(...pkg.changes);
  else warnings.push(`There is no package.json, so nothing runs the blog build for you. After your site builds, run: blogdawg build --root ${blogDir} --out ${host.outDir}`);
  if (install === "skip" && pkg) warnings.push("--install skip: the scripts call blogdawg from PATH, so every machine that builds this project needs Blog Dawg installed.");
  const robots = hasFlag(flags, "skip-robots") ? null : planRobots(project, host.publicDir, pub.origin, pub.basePath, [blogDir, host.outDir]);
  if (robots?.path && robots.after !== robots.before) changes.push({ path: robots.path, action: robots.before === null ? "create" : "update", summary: `adds Sitemap: ${pub.origin}${pub.basePath}/sitemap.xml` });
  warnings.push(...(robots?.notes ?? []));
  const ignoreFile = join(blogRoot, ".gitignore"), ignoreBefore = readText(ignoreFile);
  const ignored = ignoreBefore !== null && ignoreBefore.split(/\r?\n/).some(line => /^\/?\.blogdawg\/?$/.test(line.trim()));
  if (!ignored) changes.push({ path: `${blogDir}/.gitignore`, action: ignoreBefore === null ? "create" : "update", summary: "keeps .blogdawg/ (local results, Search Console data, autopilot runs, build state) out of git" });
  // Eleventy and Jekyll render every Markdown file in the project, which would publish the
  // blog's drafts and raw sources next to the built blog.
  const skipFile = join(project, ".eleventyignore"), skipBefore = readText(skipFile);
  const skip = host.framework === "eleventy" && !(skipBefore ?? "").split(/\r?\n/).some(line => line.trim().replace(/^\.\/|\/$/g, "") === blogDir);
  if (skip) changes.push({ path: ".eleventyignore", action: skipBefore === null ? "create" : "update", summary: `keeps Eleventy from publishing ${blogDir}/ sources and drafts` });
  if (host.framework === "jekyll" && !/^exclude:/m.test(readText(join(project, "_config.yml")) ?? "")) warnings.push(`Jekyll would publish the files in ${blogDir}/, drafts included. Add this line to _config.yml: exclude: [${blogDir}]`);
  else if (host.framework === "jekyll") warnings.push(`Jekyll would publish the files in ${blogDir}/, drafts included. Make sure the exclude list in _config.yml names ${blogDir}.`);
  const collision = hostCollision(project, host.publicDir, pub.basePath);
  if (collision) warnings.push(collision);
  const hosting = detectHosting(project, host.outDir, pub.basePath, pub.trailingSlash);
  warnings.push(...hostingWarnings(hosting));
  out.data = {
    project, dryRun, host, hosting,
    blog: { dir: blogDir, origin: pub.origin, basePath: pub.basePath, scaffolded: !pub.exists && !dryRun, site: pub.site },
    install: { mode: pkg ? install : "skip", package: pkg?.vendored ?? null, version: own.version },
    changes,
  };
  out.warnings = warnings;
  if (dryRun) { report(json, host, pub, blogDir, changes, warnings, true); return out; }

  if (!pub.exists) writeScaffold(blogRoot, pub.site, pub.origin, false, pub.basePath, pub.theme);
  if (pkg) {
    if (pkg.vendored) vendor(project, own);
    writeFileSync(join(project, "package.json"), `${JSON.stringify(pkg.json, null, pkg.indent)}\n`);
  }
  if (!ignored) writeFileSync(ignoreFile, `${ignoreBefore === null ? "" : `${ignoreBefore.replace(/\s*$/, "")}\n`}.blogdawg/\n`);
  if (skip) writeFileSync(skipFile, `${skipBefore === null ? "" : `${skipBefore.replace(/\s*$/, "")}\n`}${blogDir}/\n`);
  if (robots?.path && robots.after !== null && robots.after !== robots.before) {
    mkdirSync(join(project, host.publicDir!), { recursive: true });
    writeFileSync(join(project, robots.path), robots.after);
  }
  report(json, host, pub, blogDir, changes, warnings, false);
  if (pkg?.vendored) {
    say(json, `  installing with ${host.packageManager}...`);
    const installed = runPackageManager(project, host.packageManager, ["install"], json);
    (out.data.install as Record<string, unknown>).installed = installed.ok;
    if (!installed.ok) {
      out.ok = false;
      out.errors.push({ code: "INSTALL", message: `${host.packageManager} install failed. The files are in place; fix the error and run ${host.packageManager} install again.\n${installed.output}`, path: project });
      return out;
    }
  }
  if (hasFlag(flags, "verify")) {
    say(json, `  verifying with ${host.packageManager} run ${host.buildScript ?? "build"}...`);
    const result = verify(project, host, blogDir, json);
    out.data.verify = result;
    for (const item of result.checks) say(json, `  ${item.ok ? "ok    " : "MISSING"} ${item.file}`);
    if (!result.ok) {
      out.ok = false;
      out.errors.push({ code: "VERIFY", message: `The build did not produce the blog. ${result.output.split("\n").slice(-12).join("\n")}`, path: project });
      return out;
    }
  }
  say(json, `Next: write a post with blogdawg new post --root ${blogDir} --title "..." and run ${host.packageManager} run blog:check.`);
  return out;
}
