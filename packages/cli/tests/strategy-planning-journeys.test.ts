import { afterAll, afterEach, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

// Real CLI journeys against copied shipped content. No provider calls or publication.
const executable = resolve("dist/cli.js"), showcase = resolve("../../examples/showcase-blog"), roots: string[] = [];
const traces: { journey: string; args: string[]; status: number | null; result: unknown; stderr: string }[] = [];
let journey = "";
interface Reply { ok: boolean; data: Record<string, any>; errors: { code: string; message: string }[]; warnings: string[] }
function fixture() {
  const folder = mkdtempSync(join(tmpdir(), "blogdawg-planning-journey-")); roots.push(folder);
  const root = join(folder, "publication"), privateDir = join(folder, "editorial-private"); mkdirSync(privateDir);
  cpSync(showcase, root, { recursive: true, preserveTimestamps: true, filter: (path) => !["dist", "dist-preview", "strategy.json", ".blogdawg", ".blogkit"].includes(basename(path)) });
  // Reproduce the source's stated editorial snapshot instead of treating fixture-copy time as an article edit.
  for (const name of readdirSync(join(root, "content/posts"))) {
    if (!name.endsWith(".md")) continue;
    const file = join(root, "content/posts", name), text = readFileSync(file, "utf8"), day = /^updated: (\d{4}-\d{2}-\d{2})$/m.exec(text)?.[1] ?? /^date: (\d{4}-\d{2}-\d{2})$/m.exec(text)![1]!;
    const snapshot = new Date(`${day}T12:00:00Z`); utimesSync(file, snapshot, snapshot);
  }
  return { root, privateDir, folder };
}
function run(root: string, ...args: string[]): { status: number | null; reply: Reply } {
  const result = spawnSync(process.execPath, [executable, ...args, "--root", root, "--json"], { encoding: "utf8", timeout: 40000, maxBuffer: 8 * 1024 * 1024 });
  expect(result.error, `CLI process failed for ${args.join(" ")}`).toBeUndefined();
  let reply: Reply;
  try { reply = JSON.parse(result.stdout.trim()); } catch { throw new Error(`CLI did not emit JSON for ${args.join(" ")}: ${result.stdout} ${result.stderr}`); }
  traces.push({ journey, args, status: result.status, result: reply, stderr: result.stderr });
  return { status: result.status, reply };
}
function success(root: string, ...args: string[]): Reply {
  const result = run(root, ...args); expect(result.reply.errors, `${args.join(" ")}`).toEqual([]); expect(result.status, `${args.join(" ")}`).toBe(0); expect(result.reply.ok).toBe(true); return result.reply;
}
function complete(root: string, id = "source-review") {
  return success(root, "strategy", "set", id, "--data", JSON.stringify({ query: "how to verify sources before publishing", intent: "informational", hub: "category/writing", format: "how-to", audience: "Independent editors publishing a small research blog", angle: "Review the exact source claim, denominator and date before writing a public conclusion", questions: ["Does the source support the exact claim?", "Which denominator and date apply?"], evidence: ["Read the original source and record the supported claim and limitations."], sources: ["https://developers.google.com/search/docs/fundamentals/creating-helpful-content"], resource: "A printable source-review worksheet" }));
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
afterAll(() => { const evidence = process.env["BLOGKIT_JOURNEY_EVIDENCE"]; if (evidence) writeFileSync(evidence, JSON.stringify(traces, null, 2)); });

it("J01: a new editor initializes the real showcase, configures a useful topic, and an invalid update preserves the saved plan", () => {
  journey = "J01"; const { root } = fixture();
  const seeded = success(root, "strategy", "init"); expect(seeded.data.topics).toBe(3);
  const initial = success(root, "strategy", "list").data.topics; expect(initial.every((topic: any) => topic.query === "" && topic.angle === "" && topic.evidence.length === 0)).toBe(true);
  complete(root); const topic = success(root, "strategy", "get", "source-review").data.topic;
  expect(topic).toMatchObject({ query: "how to verify sources before publishing", hub: "category/writing", format: "how-to", post: "" });
  const before = readFileSync(join(root, "strategy.json"), "utf8"), rejected = run(root, "strategy", "set", "source-review", "--hub", "category/typo");
  expect(rejected.status).not.toBe(0); expect(rejected.reply.ok).toBe(false); expect(readFileSync(join(root, "strategy.json"), "utf8")).toBe(before);
  const audit = success(root, "strategy", "audit"); expect(audit.data.nextSteps).toContainEqual(expect.objectContaining({ topic: "source-review", code: "DRAFT-PLANNED-TOPIC" })); expect(audit.data).not.toHaveProperty("ready");
}, 40000);

it("J02: a complete topic becomes a private brief then a mapped draft, with a clear next editorial action and draft-safe public build", () => {
  journey = "J02"; const { root, privateDir, folder } = fixture(); success(root, "strategy", "init"); complete(root);
  const brief = join(privateDir, "source-review.md"); success(root, "strategy", "brief", "source-review", "--out", brief);
  const text = readFileSync(brief, "utf8"); expect(text).toContain("not a finished article"); expect(text).toContain("A printable source-review worksheet"); expect(text).toContain("supplied and unverified");
  success(root, "new", "post", "--title", "Verify the original source before publishing", "--slug", "verify-original-source", "--hub", "category/writing", "--author", "editors", "--template", "how-to");
  success(root, "strategy", "set", "source-review", "--post", "verify-original-source");
  const audit = success(root, "strategy", "audit"); expect(audit.data.topics).toContainEqual(expect.objectContaining({ id: "source-review", post: "verify-original-source", state: "draft" }));
  const output = join(folder, "public-build"), build = success(root, "build", "--out", output); expect(build.data.pages).toBeGreaterThan(0);
  expect(existsSync(join(output, "blog/verify-original-source/index.html"))).toBe(false);
  for (const file of ["feed.xml", "search.json", "sitemap-posts.xml"]) expect(readFileSync(join(output, "blog", file), "utf8")).not.toContain("verify-original-source");
  expect(existsSync(join(output, "blog/strategy.json"))).toBe(false); expect(existsSync(join(output, "blog/source-review.md"))).toBe(false);
  expect(audit.data.nextSteps.filter((step: any) => step.topic === "source-review").map((step: any) => step.action).join(" ")).toMatch(/draft|review|evidence|publish/i);
}, 40000);

it("J03: an owner can inspect and repair stale hub/article mappings through the CLI after reorganizing content without resetting the plan", () => {
  journey = "J03"; const { root } = fixture(); success(root, "strategy", "init"); complete(root);
  success(root, "strategy", "set", "source-review", "--post", "useful-article");
  const retained = success(root, "strategy", "get", "source-review").data.topic;
  success(root, "config", "set", "site", "hubs.0.key", JSON.stringify("category/editorial"));
  for (const slug of ["useful-article", "publishing-checklist", "shareable-diagram"]) success(root, "post", "update", slug, "--hubs", "category/editorial");
  // Another editor renames the authored article in the content checkout; the saved plan is deliberately untouched.
  renameSync(join(root, "content/posts/useful-article.md"), join(root, "content/posts/useful-article-renamed.md"));
  const inspected = success(root, "strategy", "get", "source-review"); expect(inspected.data.topic.angle).toBe(retained.angle);
  const stale = success(root, "strategy", "audit"); expect(stale.data.findings).toContainEqual(expect.objectContaining({ topic: "source-review", code: "STALE-HUB" })); expect(stale.data.findings).toContainEqual(expect.objectContaining({ topic: "source-review", code: "STALE-ARTICLE" }));
  const oldTopics = success(root, "strategy", "list").data.topics;
  for (const topic of oldTopics) if (topic.hub === "category/writing") success(root, "strategy", "set", topic.id, "--hub", "category/editorial");
  for (const topic of oldTopics) if (topic.post === "useful-article") success(root, "strategy", "set", topic.id, "--post", "useful-article-renamed");
  const repaired = success(root, "strategy", "get", "source-review").data.topic; expect(repaired).toMatchObject({ query: retained.query, angle: retained.angle, hub: "category/editorial", post: "useful-article-renamed" });
  expect(success(root, "strategy", "list").data.topics.length).toBe(oldTopics.length);
  expect(success(root, "strategy", "audit").data.findings.filter((step: any) => ["STALE-HUB", "STALE-ARTICLE"].includes(step.code))).toEqual([]);
}, 40000);

it("J04: an editor reviews planned/existing query overlap, chooses a distinct intent, and sees the audit update without deleting either topic", () => {
  journey = "J04"; const { root } = fixture(); success(root, "strategy", "init");
  success(root, "strategy", "set", "publishing-checklist", "--query", "blog post publishing checklist", "--intent", "informational");
  success(root, "strategy", "set", "worksheet-offer", "--query", "Blog post publishing checklist?", "--intent", "informational", "--hub", "category/writing", "--format", "comparison", "--audience", "Editors choosing a review worksheet");
  const before = success(root, "strategy", "audit"), overlap = before.data.overlaps.find((group: any) => group.topics.includes("worksheet-offer"));
  expect(overlap.topics).toEqual(expect.arrayContaining(["publishing-checklist", "worksheet-offer"])); expect(overlap.posts).toEqual(["publishing-checklist"]);
  expect(before.data.limitations.join(" ")).toContain("not proof of search cannibalization");
  success(root, "strategy", "set", "worksheet-offer", "--intent", "commercial", "--angle", "Compare which worksheet suits an editorial review process");
  const after = success(root, "strategy", "audit"); expect(after.data.overlaps.some((group: any) => group.topics.includes("worksheet-offer"))).toBe(false);
  const topics = success(root, "strategy", "list").data.topics; expect(topics.some((topic: any) => topic.id === "publishing-checklist")).toBe(true); expect(topics.some((topic: any) => topic.id === "worksheet-offer" && topic.intent === "commercial")).toBe(true);
}, 40000);
