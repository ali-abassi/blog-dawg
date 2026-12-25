import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { hasFlag, flag, resolveRoot, envelope, say, UsageError, type Envelope, type Flags } from "./shared.js";
import { loadConfig } from "../core/config.js";
import { SAMPLE_DESCRIPTION } from "../core/blueprints.js";
import { localDate } from "../core/util.js";
import { commandFlags, outputSafety } from "./io.js";

function configFile(site: string, origin: string, basePath: string, theme: string): string {
  return `${JSON.stringify({
    siteName: site, origin, basePath, theme, description: `Notes on building ${site}.`,
    publisher: { type: "Organization", name: site }, nav: { homeLabel: site, homeUrl: "/" }, brand: {},
    hubs: [{ key: "category/guides", name: "Guides", blurb: `Step-by-step guides from the ${site} team.`, published: true }],
    authors: [{ id: "team", name: `${site} team`, type: "Organization", bio: `We build ${site}.` }],
    cta: { title: "", body: "", linkLabel: "", linkHref: "" },
  }, null, 2)}\n`;
}

function helloPost(today: string): string {
  return `---
title: Hello, world
description: ${SAMPLE_DESCRIPTION}
date: ${today}
author: team
hubs: category/guides
draft: true
---

Welcome. This post was scaffolded by \`blogdawg init\` — replace it with
something your readers will bookmark, then drop \`draft: true\`. A published
post needs at least 300 words; a shorter one stops the build.

## Frequently asked questions

### What is this blog built with?

Blog Dawg: Markdown in, static HTML out.
`;
}

function aboutPage(): string {
  return `---
title: About
description: Who runs this blog and why it exists.
draft: true
---

This blog is published by the team behind the site. Write two honest
paragraphs here: who you are, what you know first-hand, and how to reach you.
`;
}

function authorFile(site: string): string {
  return `---
name: ${site} team
---

We build and write about ${site}.
`;
}

function favicon(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#1d1d1f"/><text x="32" y="42" font-size="32" text-anchor="middle" fill="#fff" font-family="system-ui,sans-serif">B</text></svg>
`;
}

function targetDir(root: string, positional: string[], flags: Flags): { dir: string; target: string } {
  const first = positional[0];
  const dir = first === undefined ? flag(flags, "dir", "blog") : first;
  return { dir, target: isAbsolute(dir) ? dir : join(root, dir) };
}

function existsEnvelope(dir: string): Envelope {
  const out = envelope("init");
  out.ok = false;
  out.errors.push({ code: "EXISTS", message: `${dir}/blog.config.json already exists (use --force to overwrite).`, path: dir });
  return out;
}

function scaffoldedEnvelope(dir: string, target: string, site: string, written: string[], json: boolean): Envelope {
  const out = envelope("init");
  const root = resolve(target);
  out.data = { dir, files: written, root };
  say(json, `blogdawg: scaffolded ${dir}/ (${written.length} files).`);
  say(json, `Next: edit ${join(root, "blog.config.json")}, then run blogdawg check --root '${root.replace(/'/g, "'\\''")}'.`);
  if (site === "Example") out.warnings.push(`Update "siteName" and "origin" in ${dir}/blog.config.json.`);
  return out;
}

export function runInit(positional: string[], flags: Flags, json: boolean): Envelope {
  commandFlags(flags, "init", ["dir", "site", "origin", "theme", "base-path"], ["force"]);
  if (positional.length > 1 || (positional.length && flags.values.has("dir"))) throw new UsageError("init takes one destination: a positional directory or --dir.");
  const root = resolveRoot(flags);
  const { dir, target } = targetDir(root, positional, flags);
  if (existsSync(join(target, "blog.config.json")) && !hasFlag(flags, "force")) {
    const refused = existsEnvelope(dir);
    if (!json) process.stderr.write(`blogdawg: ${refused.errors[0]!.message}\n`);
    return refused;
  }
  const site = flag(flags, "site", "Example");
  const origin = flag(flags, "origin", "https://example.com");
  const written = writeScaffold(target, site, origin, hasFlag(flags, "force"), flag(flags, "base-path", "/blog"), flag(flags, "theme", "default"));
  return scaffoldedEnvelope(dir, target, site, written, json);
}

const SCAFFOLD_DIRS = ["content/posts", "content/pages", "content/data", "content/generated", "authors", "templates", "static"];

function scaffoldFiles(site: string, origin: string, basePath: string, theme: string): Record<string, string> {
  return {
    "blog.config.json": configFile(site, origin, basePath, theme),
    "content/posts/hello-world.md": helloPost(localDate()),
    "content/pages/about.md": aboutPage(),
    "authors/team.md": authorFile(site),
    "static/favicon.svg": favicon(),
  };
}

function writeScaffoldFiles(target: string, files: Record<string, string>, force: boolean): string[] {
  const written: string[] = [];
  for (const [rel, content] of Object.entries(files)) {
    if (existsSync(join(target, rel)) && !force) continue;
    outputSafety(join(target, rel));
    writeFileSync(join(target, rel), content, { flag: force ? "w" : "wx" });
    written.push(rel);
  }
  return written;
}

export function writeScaffold(target: string, site: string, origin: string, force: boolean, basePath = "/blog", theme = "default"): string[] {
  if (!site.trim() || /[\r\n\0]/.test(site)) throw new UsageError("--site must be a nonempty single-line publication name.");
  const files = scaffoldFiles(site, origin, basePath, theme), scratch = mkdtempSync(join(tmpdir(), "blogdawg-init-"));
  try { writeFileSync(join(scratch, "blog.config.json"), files["blog.config.json"]!); loadConfig(scratch); }
  finally { rmSync(scratch, { recursive: true, force: true }); }
  outputSafety(target, true);
  for (const dir of SCAFFOLD_DIRS) outputSafety(join(target, dir), true);
  for (const rel of Object.keys(files)) outputSafety(join(target, rel));
  for (const dir of SCAFFOLD_DIRS) mkdirSync(join(target, dir), { recursive: true });
  return writeScaffoldFiles(target, files, force);
}
