import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { stripTypeScriptTypes } from "node:module";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const stage = mkdtempSync(join(root, ".build-"));
const dist = join(root, "dist");

function publish(source, target, expected = new Set()) {
  mkdirSync(target, { recursive: true });
  expected.add(target);
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name), to = join(target, entry.name);
    if (entry.isDirectory()) publish(from, to, expected);
    else { renameSync(from, to); expected.add(to); }
  }
  return expected;
}

function prune(target, expected) {
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    const path = join(target, entry.name);
    if (!expected.has(path)) rmSync(path, { recursive: true, force: true });
    else if (entry.isDirectory()) prune(path, expected);
  }
}

try {
  // Type errors stop the build wherever TypeScript is installed. Node removes the types itself, so a
  // plain `npm ci --omit=dev` can build too.
  const tsc = join(root, "node_modules/typescript/bin/tsc");
  if (existsSync(tsc)) execFileSync(process.execPath, [tsc, "-p", join(root, "tsconfig.json")], { stdio: "inherit" });
  for (const file of readdirSync(join(root, "src"), { recursive: true })) {
    if (!file.endsWith(".ts")) continue;
    const target = join(stage, file.replace(/\.ts$/, ".js"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, stripTypeScriptTypes(readFileSync(join(root, "src", file), "utf8")));
  }
  for (const folder of ["themes/default", "assets/fonts", "assets/licenses"]) {
    cpSync(join(root, "src", folder), join(stage, folder), { recursive: true });
  }
  const docs = join(stage, "docs");
  mkdirSync(docs, { recursive: true });
  for (const file of ["directories.md", "directory-growth.md", "cloudflare.md", "security.md", "integration.md", "cli.md", "cli-edition.md", "seo-aeo-readiness.md", "content-strategy.md", "search-performance.md", "comparisons.md", "ai-performance.md", "seo-inspect.md", "source-health.md", "results-loop.md", "autopilot.md", "brand.md"]) {
    cpSync(resolve(root, "../../docs", file), join(docs, file));
  }
  cpSync(resolve(root, "../../skills/blogdawg/SKILL.md"), join(docs, "agent.md"));
  const expected = publish(stage, dist);
  prune(dist, expected);
  // npm link and global installs run dist/cli.js directly, so it must stay executable.
  chmodSync(join(dist, "cli.js"), 0o755);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
