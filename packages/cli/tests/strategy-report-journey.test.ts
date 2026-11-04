import { expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

it("J10: an editor exports a complete script-free brief review with direct links into its readable content", () => {
  const directory = mkdtempSync(join(tmpdir(), "blogdawg-report-journey-"));
  try {
    const root = resolve("../../examples/showcase-blog"), output = join(directory, "report.html");
    const result = spawnSync(process.execPath, [resolve("dist/cli.js"), "strategy", "report", "--root", root, "--out", output, "--json"], { encoding: "utf8", timeout: 15000 });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const html = readFileSync(output, "utf8");
    const brief = [...html.matchAll(/<details\b[^>]*>[\s\S]*?<\/details>/g)].map(match => match[0]).find(detail => detail.includes('id="topic-content-brief"')) ?? "";
    expect(brief).toContain("Article outline");
    expect(brief).toContain("Infographic brief");
    expect(brief).toContain("What you need before starting");
    expect(brief).toContain("Pinterest");
    expect(brief).toContain('<details class="brief" open>');
    expect(brief).toMatch(/<div[^>]+class="brief-body"[^>]+id="topic-content-brief"/);
    expect(html).toContain('href="#topic-content-brief"');
    expect(html).not.toContain("<script");
    expect(html).toContain('content="noindex,nofollow"');
  } finally { rmSync(directory, { recursive: true, force: true }); }
}, 20000);
