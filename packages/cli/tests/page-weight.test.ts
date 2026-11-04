import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { renderAll } from "../src/core/build.js";
import { extraPaths, writeBuild } from "../src/core/emit.js";
import { loadSite } from "../src/core/site.js";

it("keeps showcase page HTML and shared CSS and JavaScript within byte budgets", async () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-weight-"));
  try {
    cpSync(resolve("../../examples/showcase-blog"), root, { recursive: true, preserveTimestamps: true, filter: path => !/\/(?:dist|dist-preview|node_modules)(?:\/|$)/.test(path) });
    for (const name of readdirSync(join(root, "content/posts"))) utimesSync(join(root, "content/posts", name), new Date("2026-10-21"), new Date("2026-10-21"));
    const site = loadSite(root), rendered = renderAll(site, extraPaths(site)), output = join(root, "out");
    expect(rendered.report.errors).toEqual([]);
    await writeBuild(rendered.kept, rendered, output);
    const limits: Record<string, number> = {
      "index.html": 64 * 1024,
      "publishing-checklist/index.html": 64 * 1024,
      "practices/index.html": 64 * 1024,
      "practices/harbor-dental-example/index.html": 64 * 1024,
      "blog.css": 64 * 1024,
      "directory.css": 20 * 1024,
      "directory.js": 20 * 1024,
      "article-tools.js": 20 * 1024,
    };
    for (const [file, budget] of Object.entries(limits)) {
      const size = readFileSync(join(output, "blog", file)).byteLength;
      expect(size, `${file}: ${size} bytes exceeds ${budget}`).toBeLessThanOrEqual(budget);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 30_000);
