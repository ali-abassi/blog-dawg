import { withBuildLock } from "../core/build-lock.js";
import { createBuildJournal, completeBuildJournal } from "../core/build-recovery.js";
import { writeConfigText } from "../core/files.js";
import { pageMarkdownPaths } from "../core/page-markdown.js";
import { loadRedirects, validateRedirectTargets } from "../core/redirects.js";
import { extraPaths, robotsGuidance, themeAssetIssues, writeBuild } from "../core/emit.js";
import { renderAll } from "../core/build.js";
import { loadSite } from "../core/site.js";
import { growthIssues } from "../core/growth.js";
import { imageIssues } from "../core/images.js";
import { thumbnailPages } from "../core/thumbs.js";
import { UsageError, envelope, first, flag, hasFlag, resolveRoot, say, type Envelope, type Flags } from "./shared.js";

import { relative, resolve, sep } from "node:path";
import { commandFlags, outputSafety } from "./io.js";

export function buildOutputSafety(root: string, outDir: string): void {
  const source = resolve(root), target = resolve(outDir);
  if (source === target || source.startsWith(`${target}${sep}`)) throw new UsageError("Build output must not overwrite the source root or its parents.");
  for (const directory of ["content", "authors", "templates", "static", ".git", ".blogdawg", ".blogkit"]) {
    const protectedPath = resolve(source, directory);
    if (target === protectedPath || target.startsWith(`${protectedPath}${sep}`)) throw new UsageError(`Build output must not overwrite authored ${directory} inputs.`);
  }
  outputSafety(target, true);
}

function firstPositionalOut(positional: string[], flags: Flags): string {
  return first(positional, flag(flags, "out", ""));
}

function sayBuildLines(json: boolean, files: string[], outDir: string, pages: number, omitted: string[], fatal: { code: string; path: string; message: string }[]): void {
  say(json, `Blog Dawg: wrote ${files.length} files to ${outDir} (${pages} pages).`);
  for (const path of omitted) say(json, `  omitted ${path}`);
  for (const error of fatal) say(json, `  error ${error.code} ${error.path}: ${error.message}`);
}

export async function runBuild(positional: string[], flags: Flags, json: boolean): Promise<Envelope> {
  commandFlags(flags, "build", ["out"], ["emit-robots"]);
  if (positional.length > 1 || positional.length && flags.values.has("out")) throw new UsageError("build takes one output directory, positional or --out.");
  const root = resolveRoot(flags);
  const outDir = firstPositionalOut(positional, flags);
  if (outDir === "") throw new UsageError("build needs --out <dir> (the site output root).");
  buildOutputSafety(root, outDir);
  const site = loadSite(root);
  const globalErrors = [...growthIssues(root, site.config), ...imageIssues(root, site.config), ...themeAssetIssues(site)];
  if (globalErrors.length > 0) {
    const failed = envelope("build");
    failed.ok = false;
    failed.errors = globalErrors;
    failed.data = { out: outDir, pages: 0, files: 0, omitted: 0 };
    for (const error of globalErrors) say(json, `  error ${error.code}: ${error.message}`);
    return failed;
  }
  const rendered = renderAll(site, extraPaths(site));
  validateRedirectTargets(loadRedirects(root), new Set([...rendered.known, ...pageMarkdownPaths(rendered.kept, rendered.pages.keys())]));
  const attempted = new Set([...rendered.pages.keys(), ...rendered.omitted]);
  const fatal = rendered.report.errors.filter((error) => attempted.has(error.path));
  if (fatal.length > 0) {
    const failed = envelope("build");
    failed.ok = false;
    failed.data = { out: outDir, pages: 0, files: 0, omitted: rendered.omitted.length };
    failed.errors.push(...rendered.report.errors);
    failed.warnings.push(...rendered.report.warnings.map((warning) => `${warning.code} ${warning.path}: ${warning.message}`));
    say(json, "Blog Dawg: build failed; output was not written.");
    for (const error of fatal) say(json, `  error ${error.code} ${error.path}: ${error.message}`);
    return failed;
  }
  const { files, thumbs } = await withBuildLock(root, outDir, site.config.basePath, async (stage, journalPath) => {
    const thumbs = await thumbnailPages(site, rendered.pages, stage, true);
    const staged = [...new Set([...await writeBuild(rendered.kept, { ...rendered, pages: thumbs.pages }, stage, thumbs.files, thumbs.pending, false), ...thumbs.files])];
    const journal = createBuildJournal(root, outDir, stage, site.config.basePath);
    writeConfigText(journalPath, JSON.stringify(journal), 32 * 1024 * 1024);
    completeBuildJournal(journal, outDir, stage, site.config.basePath);
    return { files: staged.map(file => resolve(outDir, relative(stage, file))), thumbs };
  });
  const out = envelope("build");
  out.data = { out: outDir, pages: rendered.pages.size, files: files.length, omitted: rendered.omitted.length };
  out.errors.push(...rendered.report.errors);
  out.warnings.push(...rendered.report.warnings.map((warning) => `${warning.code} ${warning.path}: ${warning.message}`), ...thumbs.warnings);
  sayBuildLines(json, files, outDir, rendered.pages.size, rendered.omitted, fatal);
  for (const warning of thumbs.warnings) say(json, `  warning ${warning}`);
  if (hasFlag(flags, "emit-robots")) {
    out.data.robots = robotsGuidance(site);
    say(json, `\n${out.data.robots}`);
  }
  return out;
}
