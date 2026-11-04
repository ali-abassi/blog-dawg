import { afterEach, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkSources, classifyHttpStatus, makeSourceProbe, probeSource, sourcePlan, validatePrevious, type Probe } from "../src/core/source-health.js";
import { runSources } from "../src/commands/sources.js";
import { parseArgs } from "../src/commands/shared.js";
import type { RenderedSite } from "../src/core/build.js";
import type { Site } from "../src/core/site.js";
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const rows = [
    { family: "tools", slug: "alpha", draft: false, noindex: false, sources: ["https://example.com/pricing", "https://example.com/path?token=secret"] },
    { family: "tools", slug: "beta", draft: false, noindex: false, sources: ["https://example.com/pricing"] },
    { family: "tools", slug: "hidden", draft: true, noindex: false, sources: ["https://hidden.example/"] },
  ];
  const site = { config: { directories: [{ family: "tools" }] }, rows } as unknown as Site;
  return { site, rendered: { kept: site } as RenderedSite };
}
it("plans only retained entries, groups dependent slugs, bounds selection, and redacts queries", () => {
  const { site, rendered } = fixture(), plan = sourcePlan(site, rendered, "tools", 50);
  expect(plan.sources).toHaveLength(2); const shared = plan.sources.find(item => item.eligible)!; expect(shared.slugs).toEqual(["alpha", "beta"]);
  expect(JSON.stringify(plan)).not.toContain("secret"); expect(plan.sources.find(item => !item.eligible)?.url).toContain("[redacted]");
  expect(sourcePlan(site, rendered, "tools", 1).omitted).toBe(1);
});
it("compares valid previous receipts but marks content changes for human review", async () => {
  const { site, rendered } = fixture(), plan = sourcePlan(site, rendered, "tools", 50);
  const probe = vi.fn<Probe>(async url => ({ status: "available", httpStatus: 200, finalUrl: url, redirects: 0, sha256: "a".repeat(64), note: "response" }));
  const first = await checkSources("tools", "https://site.example", plan, 1000, undefined, probe);
  expect(probe).toHaveBeenCalledTimes(1); expect(first.results.find(row => !row.eligible)?.status).toBe("unknown");
  const previous = validatePrevious(first, "tools", "https://site.example");
  const changed = await checkSources("tools", "https://site.example", plan, 1000, previous, async url => ({ status: "available", httpStatus: 200, finalUrl: url, redirects: 1, sha256: "b".repeat(64), note: "response" }));
  expect(changed.results.find(row => row.eligible)?.change).toBe("changed-review");
  expect(changed.results.find(row => !row.eligible)?.change).toBe("not-comparable");
  expect(() => validatePrevious(first, "other", "https://site.example")).toThrow();
  expect(() => validatePrevious({ ...first, results: [{ ...first.results[0], id: "bad" }] }, "tools", "https://site.example")).toThrow();
  expect(classifyHttpStatus(403)).toBe("inaccessible"); expect(classifyHttpStatus(429)).toBe("inaccessible"); expect(classifyHttpStatus(404)).toBe("http-error");
});
it("does not contact private or credential-bearing destinations", async () => {
  expect((await probeSource("https://127.0.0.1/private", 100)).status).toBe("unknown");
  expect((await probeSource("https://example.com/?token=secret", 100)).status).toBe("unknown");
});
it("dry-run plans a real directory without network or output writes", async () => {
  const root = resolve("../../examples/showcase-blog"), folder = mkdtempSync(join(tmpdir(), "sources-plan-")); roots.push(folder);
  const file = join(folder, "receipt.json"), parsed = parseArgs(["check", "resources", "--root", root, "--out", file, "--dry-run", "--limit", "2"]);
  const result = await runSources(parsed.positional, parsed.flags, true); expect(result.data.networkRequests).toBe(0); expect(existsSync(file)).toBe(false);
});

it("follows bounded safe redirects and reports inaccessible responses without verifying claims", async () => {
  const transport = vi.fn(async (url: URL) => url.pathname === "/start" ? { status: 302, location: "/pricing", body: null } : { status: 200, location: "", body: Buffer.from("first version") });
  const probe = makeSourceProbe(transport); const result = await probe("https://example.com/start", 1000);
  expect(result).toMatchObject({ status: "available", httpStatus: 200, redirects: 1, finalUrl: "https://example.com/pricing" }); expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
  const blocked = await makeSourceProbe(async () => ({ status: 403, location: "", body: null }))("https://example.com/", 1000); expect(blocked.status).toBe("inaccessible");
  const loop = await makeSourceProbe(async () => ({ status: 302, location: "/start", body: null }))("https://example.com/start", 1000); expect(loop).toMatchObject({ status: "unknown", redirects: 3 });
  const query = await makeSourceProbe(async () => ({ status: 302, location: "/next?token=secret", body: null }))("https://example.com/", 1000); expect(query.status).toBe("unknown"); expect(JSON.stringify(query)).not.toContain("secret");
});
