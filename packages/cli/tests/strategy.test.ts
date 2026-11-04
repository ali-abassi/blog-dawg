import { afterEach, expect, it, vi } from "vitest";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { loadSite } from "../src/core/site.js";
import { renderAll } from "../src/core/build.js";
import { extraPaths, staticFiles } from "../src/core/emit.js";
import { auditStrategy, emptyStrategyTopic, normalizeStrategyQuery, readStrategy, seedStrategy, strategyBrief, validateStrategy } from "../src/core/strategy.js";
import { runStrategy, STRATEGY_ARTIFACT_BYTES, writePrivateStrategyArtifact } from "../src/commands/strategy.js";
import { renderStrategyReport } from "../src/core/strategy-report.js";
import { parseArgs } from "../src/commands/shared.js";
import { makePost } from "./helpers.js";
const fixture = new URL("./fixtures/site", import.meta.url).pathname, roots: string[] = [];
function temporary(): string { const root = mkdtempSync(join(tmpdir(), "blogdawg-strategy-")); roots.push(root); return root; }
function copyFixture(): string { const root = temporary(); cpSync(fixture, root, { recursive: true }); return root; }
function command(root: string, argv: string[]) { const parsed = parseArgs([...argv, "--root", root]); return runStrategy(parsed.positional, parsed.flags, true); }
function site() { const site = loadSite(fixture); for (const post of site.posts) post.mtime = post.updated; return site; }
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it("seeds existing article references while leaving query, audience, angle and evidence research gaps explicit", () => {
  const current = site(), plan = seedStrategy(current);
  expect(plan.topics.map((topic) => topic.post).sort()).toEqual(current.posts.map((post) => post.slug).sort());
  for (const topic of plan.topics) { expect(topic.query).toBe(""); expect(topic.angle).toBe(""); expect(topic.audience).toBe(""); expect(topic.evidence).toEqual([]); }
  expect(validateStrategy(plan, current)).toEqual(plan);
  current.posts.push(makePost({ slug: "long-".repeat(30).replace(/-$/, "") }));
  const long = seedStrategy(current).topics.at(-1)!; expect(long.id.length).toBeLessThanOrEqual(80); expect(long.post.length).toBeGreaterThan(80); expect(validateStrategy(seedStrategy(current), current).topics).toHaveLength(3);
});
it("validates references and bounded shapes, rejecting unknown properties, duplicates and unsafe source URLs", () => {
  const current = site(), good = { ...emptyStrategyTopic("research"), post: "alpha", hub: "category/news", format: "how-to", intent: "informational", sources: ["https://example.test/original"] };
  for (const patch of [{ id: "../escape" }, { query: "x".repeat(301) }, { intent: "viral" }, { post: "missing" }, { hub: "category/missing" }, { format: "unknown" }, { questions: [3] }, { sources: ["javascript:alert(1)"] }, { sources: ["https://user:password@example.test/"] }, { typo: true }]) expect(() => validateStrategy({ version: 1, topics: [{ ...good, ...patch }] }, current)).toThrow();
  expect(() => validateStrategy({ version: 1, topics: [good, good] }, current)).toThrow("unique");
  expect(() => validateStrategy({ version: 1, topics: [], extra: true }, current)).toThrow("unknown");
  expect(() => validateStrategy({ version: 1, topics: Array(1001).fill(good) }, current)).toThrow("1000");
  expect(validateStrategy({ version: 1, topics: [emptyStrategyTopic("draft-gap")] }, current).topics[0]?.query).toBe("");
});
it("classifies actual retained pages separately from planned, draft, noindex and gate-blocked articles", () => {
  const current = site();
  current.posts.push(makePost({ slug: "draft-example", title: "A draft example", draft: true, noindex: true }));
  current.posts.push(makePost({ slug: "private-example", title: "An intentionally noindex example", noindex: true }));
  current.posts.push(makePost({ slug: "blocked-example", title: "A deliberately thin article", description: "This distinct article is too thin to pass publication checks.", html: "<p>Thin.</p>", source: "Thin.", words: 1 }));
  const plan = seedStrategy(current); plan.topics.push({ ...emptyStrategyTopic("future-guide"), hub: "category/news" });
  const rendered = renderAll(current, extraPaths(current)), audit = auditStrategy(current, plan, rendered);
  expect(rendered.pages.has("/blog/alpha/")).toBe(true);
  expect(audit.topics.find((topic) => topic.post === "alpha")?.state).toBe("published");
  expect(audit.topics.find((topic) => topic.post === "draft-example")?.state).toBe("draft");
  expect(audit.topics.find((topic) => topic.post === "private-example")?.state).toBe("noindex");
  expect(audit.topics.find((topic) => topic.post === "blocked-example")?.state).toBe("blocked");
  expect(audit.topics.find((topic) => topic.id === "future-guide")?.state).toBe("planned");
  expect(audit.nextSteps[0]?.priority).toBe(1); expect(audit.findings.some((finding) => finding.code === "BLOCKED-ARTICLE")).toBe(true);
});
it("flags normalized same-query/intent overlap, unmapped posts and exact hub coverage without pretending to measure demand", () => {
  const current = site(), plan = seedStrategy(current);
  plan.topics[0]!.query = "Publishing CHECKLIST?"; plan.topics[0]!.intent = "informational";
  plan.topics[1]!.query = "publishing checklist"; plan.topics[1]!.intent = "informational";
  const audit = auditStrategy(current, plan);
  expect(normalizeStrategyQuery("  Ｐublishing—checklist! ")).toBe("publishing checklist");
  expect(audit.overlaps).toHaveLength(1); expect(audit.overlaps[0]?.posts.sort()).toEqual(["alpha", "beta"]);
  expect(audit.topics[0]?.missing).toContain("resource"); expect(audit.findings.some((finding) => finding.code === "MISSING-EVIDENCE")).toBe(true);
  expect(audit.hubs.find((hub) => hub.hub === "category/news")?.publishedPosts).toBe(2);
  expect(audit.limitations.join(" ")).toContain("not verified search demand");
  plan.topics.pop(); const unmapped = auditStrategy(current, plan); expect(unmapped.unmappedPosts).toHaveLength(1); expect(unmapped.findings.some((finding) => finding.code === "UNMAPPED-ARTICLE")).toBe(true);
  plan.topics[0]!.post = ""; expect(auditStrategy(current, plan).topics[0]?.state).toBe("planned");
});
it("reviews planned/existing target overlap before commissioning but treats repeated mappings to one article as one target", () => {
  const current = site(), existing = { ...emptyStrategyTopic("existing"), query: "publishing checklist", intent: "informational" as const, post: "alpha" };
  const repeated = { ...existing, id: "same-article" }, planned = { ...existing, id: "future-checklist", post: "" };
  expect(auditStrategy(current, { version: 1, topics: [existing, repeated] }).overlaps).toEqual([]);
  const mixedPlan = { version: 1 as const, topics: [existing, repeated, planned] }, mixed = auditStrategy(current, mixedPlan);
  expect(mixed.overlaps).toEqual([{ query: "publishing checklist", intent: "informational", topics: ["existing", "same-article", "future-checklist"], posts: ["alpha"] }]);
  expect(mixed.findings.find((finding) => finding.code === "QUERY-OVERLAP")?.message).toContain("planned topic future-checklist");
  expect(strategyBrief(current, mixedPlan, "future-checklist", mixed)).toContain("article alpha, planned topic future-checklist");
  const secondPlanned = { ...planned, id: "another-checklist" }, allPlanned = auditStrategy(current, { version: 1, topics: [planned, secondPlanned] });
  expect(allPlanned.overlaps).toEqual([{ query: "publishing checklist", intent: "informational", topics: ["future-checklist", "another-checklist"], posts: [] }]);
  expect(allPlanned.limitations.join(" ")).toContain("before commissioning");
  expect(auditStrategy(current, { version: 1, topics: [planned, { ...secondPlanned, intent: "commercial" }] }).overlaps).toEqual([]);
});
it("gives fully planned topics an explicit research-and-draft action without calling the plan an SEO success", () => {
  const current = site(), topic = { ...emptyStrategyTopic("new-guide"), query: "publishing checklist", intent: "informational" as const, hub: "category/news", format: "how-to", audience: "Editors", angle: "Verify source claims before drafting", questions: ["What must be checked?"], evidence: ["Review the primary source."], sources: ["https://example.test/primary"], resource: "A checklist" };
  const audit = auditStrategy(current, { version: 1, topics: [topic] });
  expect(audit.topics[0]?.missing).toEqual([]);
  expect(audit.nextSteps).toContainEqual(expect.objectContaining({ code: "DRAFT-PLANNED-TOPIC", topic: "new-guide", action: expect.stringContaining("blogdawg strategy brief new-guide") }));
  const root = copyFixture(); command(root, ["init"]); const output = command(root, ["audit"]);
  expect(output.data).not.toHaveProperty("ready"); expect(output.data).toHaveProperty("planningComplete"); expect(output.data.planningMeaning).toEqual(expect.stringContaining("not certified"));
});
it("plain links output includes its real source excerpt instead of only an anchor recommendation", () => {
  const root = copyFixture();
  const path = join(root, "content/posts/alpha.md"), original = readFileSync(path, "utf8");
  const today = new Date().toISOString().slice(0, 10);
  writeFileSync(path, original.replace("updated: 2026-01-03", `updated: ${today}`).replace("The alpha release fixes", "The beta edition release notes are a useful reference for source review. The beta edition release notes cover another release context and its evidence.\n\nThe alpha release fixes"));
  const betaPath = join(root, "content/posts/beta.md"); writeFileSync(betaPath, readFileSync(betaPath, "utf8").replace("date: 2026-02-04", `date: 2026-02-04\nupdated: ${today}`));
  command(root, ["init"]); command(root, ["set", "beta", "--query", "beta edition release notes"]);
  const logger = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const parsed = parseArgs(["links", "--root", root]), result = runStrategy(parsed.positional, parsed.flags, false);
    const links = result.data.suggestions as { excerpt: string }[];
    expect(links.length).toBeGreaterThan(0);
    const printed = logger.mock.calls.map((call) => String(call[0])).join("\n");
    expect(printed).toContain(`Source excerpt: ${links[0]!.excerpt}`);
  } finally { logger.mockRestore(); }
});
it("writes private plans atomically, requires explicit import replacement, supports dry runs and rejects unknown flags/symlinks", () => {
  const root = copyFixture(); command(root, ["init"]); const file = join(root, "strategy.json"), original = readFileSync(file, "utf8");
  expect(lstatSync(file).mode & 0o777).toBe(0o600); expect(() => command(root, ["init"])).toThrow("--replace");
  command(root, ["set", "alpha", "--query", "publishing checklist", "--dry-run"]); expect(readFileSync(file, "utf8")).toBe(original);
  expect(() => command(root, ["set", "alpha", "--qurey", "Wrong"])).toThrow("Unsupported");
  expect(() => command(root, ["set", "alpha", "--data", '{"typo":true}'])).toThrow("unknown"); expect(readFileSync(file, "utf8")).toBe(original);
  command(root, ["set", "alpha", "--query", "publishing checklist", "--intent", "informational", "--audience", "Editors", "--questions", '["What must be verified?"]']);
  expect(readStrategy(root).topics.find((topic) => topic.id === "alpha")?.query).toBe("publishing checklist");
  const replacement = join(root, "replacement.json"); writeFileSync(replacement, JSON.stringify({ version: 1, topics: [] }));
  expect(() => command(root, ["import", "--file", replacement])).toThrow("--replace"); command(root, ["import", "--file", replacement, "--replace"]); expect(readStrategy(root).topics).toEqual([]);
  rmSync(file); symlinkSync(replacement, file); expect(() => command(root, ["init", "--replace"])).toThrow("symlink");
});
it("produces deterministic supplied-input briefs and keeps exported briefs/reports outside publication paths", () => {
  const root = copyFixture(), privateDir = temporary(); command(root, ["init"]);
  command(root, ["set", "alpha", "--data", JSON.stringify({ query: "publishing checklist", audience: "Small editorial teams", angle: "Verify the original claim before distribution", intent: "informational", questions: ["What counts as original evidence?"], evidence: ["Confirm the primary source's date and denominator."], sources: ["https://example.test/primary"], resource: "A printable source-review checklist" })]);
  const current = loadSite(root), plan = readStrategy(root, current), one = strategyBrief(current, plan, "alpha"), two = strategyBrief(current, plan, "alpha");
  expect(one).toBe(two); expect(one).toContain("supplied and unverified"); expect(one).toContain("A printable source-review checklist"); expect(one).toContain("not a finished article");
  expect(() => command(root, ["brief", "alpha", "--out", join(root, "static/brief.md")])).toThrow("outside"); expect(existsSync(join(root, "static/brief.md"))).toBe(false);
  const file = join(privateDir, "brief.md"); command(root, ["brief", "alpha", "--out", file]); expect(readFileSync(file, "utf8")).toBe(one); expect(lstatSync(file).mode & 0o777).toBe(0o600);
  expect(() => command(root, ["brief", "alpha", "--out", file])).toThrow("--replace");
  const linked = join(privateDir, "linked"); symlinkSync(root, linked); expect(() => command(root, ["brief", "alpha", "--out", join(linked, "brief.md")])).toThrow("symlink");
  const published = temporary(); mkdirSync(join(published, "blog")); writeFileSync(join(published, "blog/blog.css"), ""); writeFileSync(join(published, "blog/sitemap.xml"), "");
  expect(() => command(root, ["brief", "alpha", "--out", join(published, "private.md")])).toThrow("publishing output");
  const report = join(privateDir, "report.html"); command(root, ["report", "--out", report]); expect(lstatSync(report).mode & 0o777).toBe(0o600); expect(readFileSync(report, "utf8")).toContain("<!");
  expect(staticFiles(root)).not.toContain("strategy.json");
});
it("rejects external private destinations reachable through existing static directory or file aliases", () => {
  const root = copyFixture(), privateDir = temporary(), current = loadSite(root), output = join(privateDir, "report.html");
  const direct = join(root, "static/shared"); symlinkSync(privateDir, direct);
  for (const dryRun of [true, false]) expect(() => writePrivateStrategyArtifact(root, current, output, "Private strategy", false, dryRun)).toThrow("publishable static");
  expect(existsSync(output)).toBe(false); rmSync(direct);
  mkdirSync(join(root, "static/nested")); const nested = join(root, "static/nested/shared"); symlinkSync(privateDir, nested);
  expect(() => writePrivateStrategyArtifact(root, current, output, "Private strategy")).toThrow("publishable static"); expect(existsSync(output)).toBe(false); rmSync(nested);
  writeFileSync(output, "Original private strategy"); symlinkSync(output, join(root, "static/report.html"));
  expect(() => writePrivateStrategyArtifact(root, current, output, "Revised private strategy", true)).toThrow("file alias"); expect(readFileSync(output, "utf8")).toBe("Original private strategy");
});
it("accepts normal relative sibling private outputs while rejecting paths that resolve into the blog", () => {
  const root = copyFixture(), privateDir = temporary(), current = loadSite(root), output = join(privateDir, "relative-report.html");
  const relativeOutput = relative(process.cwd(), output);
  expect(relativeOutput.split("/")).toContain("..");
  expect(writePrivateStrategyArtifact(root, current, relativeOutput, "Private report")).toBe(output);
  expect(readFileSync(output, "utf8")).toBe("Private report"); expect(lstatSync(output).mode & 0o777).toBe(0o600);
  const publicOutput = join(root, "static/relative-report.html");
  expect(() => writePrivateStrategyArtifact(root, current, relative(process.cwd(), publicOutput), "Must stay private")).toThrow("outside the blog root");
  expect(existsSync(publicOutput)).toBe(false);
});
it("uses filesystem identities for casing variants on case-insensitive temporary volumes", (context) => {
  const folder = temporary(), root = join(folder, "blog"), privateDir = join(folder, "editorial-private");
  cpSync(fixture, root, { recursive: true }); mkdirSync(privateDir);
  const probe = join(folder, "case-probe"); writeFileSync(probe, "probe");
  if (!existsSync(join(folder, "CASE-PROBE"))) context.skip();
  const current = loadSite(root), sourceVariant = join(folder, "BLOG/static/private-report.html");
  expect(() => writePrivateStrategyArtifact(root, current, sourceVariant, "Must stay private")).toThrow(/blog root/);
  expect(existsSync(join(root, "static/private-report.html"))).toBe(false);
  const shared = join(root, "static/shared"); symlinkSync(privateDir, shared);
  const externalVariant = join(folder, "EDITORIAL-PRIVATE/private-report.html");
  expect(() => writePrivateStrategyArtifact(root, current, externalVariant, "Must stay private")).toThrow("publishable static");
  expect(existsSync(join(privateDir, "private-report.html"))).toBe(false); rmSync(shared);
  const existing = join(privateDir, "private-report.html"); writeFileSync(existing, "Original private report");
  symlinkSync(existing, join(root, "static/shared-report.html"));
  expect(() => writePrivateStrategyArtifact(root, current, join(folder, "EDITORIAL-PRIVATE/PRIVATE-REPORT.HTML"), "Must stay private", true)).toThrow("file alias");
  expect(readFileSync(existing, "utf8")).toBe("Original private report");
});
it("fails closed when broken or cyclic static aliases prevent establishing private export safety", () => {
  const root = copyFixture(), privateDir = temporary(), current = loadSite(root), output = join(privateDir, "report.html");
  const broken = join(root, "static/broken"); symlinkSync(join(privateDir, "missing"), broken);
  expect(() => writePrivateStrategyArtifact(root, current, output, "Private strategy")).toThrow("Cannot establish private output safety"); expect(existsSync(output)).toBe(false); rmSync(broken);
  symlinkSync(join(root, "static"), join(root, "static/cycle"));
  expect(() => writePrivateStrategyArtifact(root, current, output, "Private strategy")).toThrow("alias cycle"); expect(existsSync(output)).toBe(false);
});
it("replaces a real generated report larger than the plan limit using a separate bounded artifact limit", () => {
  const root = copyFixture(), privateDir = temporary(), current = loadSite(root);
  const plan = { version: 1 as const, topics: Array.from({ length: 280 }, (_, index) => ({ ...emptyStrategyTopic(`topic-${index}`), angle: "<".repeat(2000) })) };
  expect(Buffer.byteLength(JSON.stringify(plan))).toBeLessThan(2 * 1024 * 1024);
  const report = renderStrategyReport(current, plan, auditStrategy(current, plan), { coverage: [], suggestions: [], limitations: [] });
  expect(Buffer.byteLength(report)).toBeGreaterThan(2 * 1024 * 1024); expect(Buffer.byteLength(report)).toBeLessThan(STRATEGY_ARTIFACT_BYTES);
  const output = join(privateDir, "large.html"); writePrivateStrategyArtifact(root, current, output, report); writePrivateStrategyArtifact(root, current, output, `${report}\n`, true);
  expect(readFileSync(output, "utf8")).toBe(`${report}\n`); expect(lstatSync(output).mode & 0o777).toBe(0o600);
  truncateSync(output, STRATEGY_ARTIFACT_BYTES + 1);
  expect(() => writePrivateStrategyArtifact(root, current, output, "Replacement", true)).toThrow("64 MiB"); expect(lstatSync(output).size).toBe(STRATEGY_ARTIFACT_BYTES + 1);
});
it("uses actual render states and nested links in the audit command, and keeps Search Console input metadata explicit", () => {
  const root = copyFixture(); command(root, ["init"]); const current = loadSite(root), rendered = renderAll(current, extraPaths(current));
  const report = command(root, ["audit"]); const topics = report.data.topics as { post: string; state: string }[];
  for (const topic of topics) expect(topic.state).toBe(rendered.pages.has(`/blog/${topic.post}/`) ? "published" : "blocked");
  expect(report.data.links).toHaveProperty("coverage"); expect(command(root, ["audit", "--strict"]).ok).toBe(false);
  const csv = join(root, "current.csv"); writeFileSync(csv, "Top pages,Clicks,Impressions,CTR,Position\nhttps://fixture.test/blog/alpha/,2,100,2%,8\n");
  const performance = command(root, ["performance", "--file", csv, "--search-type", "web", "--current-start", "2026-10-01", "--current-end", "2026-10-10"]);
  expect(performance.data.provenance).toMatchObject({ current: { searchType: "web", window: { start: "2026-10-01", end: "2026-10-10" } } });
  expect(performance.data.comparison).toMatchObject({ enabled: false });
});
