import { afterEach, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

const cliRoot = new URL("../", import.meta.url).pathname;
const executable = join(cliRoot, "dist/cli.js");
const fixture = new URL("./fixtures/site", import.meta.url).pathname;
const temporary: string[] = [];
const today = new Date().toISOString().slice(0, 10);
interface Result { status: number | null; data: any; stdout: string; stderr: string }
function cli(root: string, args: string[], expected = 0): Result {
  const result = spawnSync(process.execPath, [executable, ...args, "--root", root, "--json"], { cwd: root, encoding: "utf8", timeout: 20000, maxBuffer: 8 * 1024 * 1024 });
  expect(result.error, `${args.join(" ")}: ${result.error}`).toBeUndefined();
  expect(result.status, `${args.join(" ")}\n${result.stdout}\n${result.stderr}`).toBe(expected);
  const parsed = JSON.parse(result.stdout);
  expect(parsed.ok).toBe(expected === 0);
  return { status: result.status, data: parsed.data, stdout: result.stdout, stderr: result.stderr };
}
function setup(): { folder: string; root: string } {
  const folder = mkdtempSync(join(tmpdir(), "blogdawg-editorial-journey-")); temporary.push(folder);
  const root = join(folder, "blog"); cpSync(fixture, root, { recursive: true });
  for (const file of readdirSync(join(root, "content/posts"))) {
    const path = join(root, "content/posts", file);
    writeFileSync(path, readFileSync(path, "utf8").replace(/\nupdated: [^\n]*/, "").replace(/\ndate: [^\n]*/, match => `${match}\nupdated: ${today}`));
  }
  return { folder, root };
}
function post(root: string, slug: string, title: string, body: string, extra = ""): void {
  writeFileSync(join(root, "content/posts", `${slug}.md`), `---\ntitle: ${title}\ndescription: A practical editorial example about ${title.toLowerCase()} and its limits.\ndate: 2026-01-02\nupdated: ${today}\nauthor: ann\nhubs: category/news\n${extra}---\n\n${body}\n`);
}
function files(directory: string, prefix = ""): string[] {
  return readdirSync(directory).flatMap(name => {
    const path = join(directory, name), rel = join(prefix, name);
    return lstatSync(path).isDirectory() ? files(path, rel) : [rel];
  });
}
afterEach(() => { for (const folder of temporary.splice(0)) rmSync(folder, { recursive: true, force: true }); });

it("J08: an editor reviews a rich-text link opportunity, adds a relative link through the CLI, and verifies retained-only coverage", () => {
  const { folder, root } = setup();
  rmSync(join(root, "content/posts"), { recursive: true }); mkdirSync(join(root, "content/posts"));
  const body = `A supervisor can inherit an apparently tidy room while missing the evidence left by the previous team. Our handoff begins with a short conversation about unfinished cleaning tasks and equipment that needs attention.\n\nThe **caf&eacute; checklist** helps supervisors record temperatures &amp; unfinished cleaning tasks before responsibility changes hands. Read the practical instructions together, name the person handling each unresolved item, and leave a written note for the next team.\n\n## Keep the handoff useful\n\nAsk the incoming supervisor to explain the next action in their own words. If the response is vague, clarify the note before the previous team leaves. This process supports a conversation; it does not replace professional food safety advice.`;
  post(root, "shift-handoff", "A shift handoff that catches missed cleaning tasks", body);
  post(root, "cafe-checklist", "Café checklist for supervisors", "Before the doors open, inspect the refrigerator display, wash station supplies and cleaning log. Write the actual observation beside each task rather than ticking every box from memory.\n\n## Record exceptions clearly\n\nIf an item needs attention, identify who will resolve it and when the room can be used safely. Keep the completed record available to the next supervisor. Adapt the document to local requirements and seek qualified advice when the condition is unclear.");
  post(root, "unreleased-menu", "Café checklist for a future menu", "The chef is still drafting the allergen handover and has not verified the suppliers. This private working document needs a qualified review before it is shared.", "draft: true\n");
  post(root, "staff-memo", "Café checklist for staff training", "A private staff memo records attendance and explains where completed records belong. It supports internal instruction while the supervisor reviews training materials and confirms that the next task is clear.", "noindex: true\n");
  post(root, "unfinished-note", "Café checklist awaiting evidence", "Needs evidence.");
  post(root, "syndicated-guide", "Café checklist from another publication", "This syndicated reference belongs to a separate publication. The original publisher describes equipment inspection, safe storage and the responsibilities of the supervising team. Readers should consult the original version for its full context and limitations.", "canonicalUrl: https://publisher.example.test/original-guide/\n");
  cli(root, ["strategy", "init"]);
  cli(root, ["strategy", "set", "cafe-checklist", "--query", "café checklist"]);
  const before = cli(root, ["strategy", "links"]).data;
  expect(before.coverage.map((row: any) => row.slug).sort()).toEqual(["cafe-checklist", "shift-handoff"]);
  const chosen = before.suggestions.find((row: any) => row.from === "shift-handoff" && row.to === "cafe-checklist");
  expect(chosen, "The editor must see the opportunity supported by the visible café checklist phrase.").toBeDefined();
  expect(chosen.excerpt).toContain("café checklist"); expect(chosen.excerpt).toContain("temperatures & unfinished");
  expect(chosen.excerpt).not.toMatch(/&(?:eacute|amp);|<strong>/);
  expect(chosen.sharedTerms).toEqual(expect.arrayContaining(["café", "checklist"]));
  const edited = join(folder, "revised-handoff.md");
  writeFileSync(edited, body.replace("**caf&eacute; checklist**", "[**caf&eacute; checklist**](../cafe-checklist/?source=handoff&amp;review=weekly#record-exceptions-clearly)"));
  cli(root, ["post", "update", "shift-handoff", "--body-file", edited, "--updated", today]);
  expect(readFileSync(join(root, "content/posts/shift-handoff.md"), "utf8")).toContain("../cafe-checklist/?source=handoff&amp;review=weekly#record-exceptions-clearly");
  const after = cli(root, ["strategy", "links"]).data;
  expect(after.suggestions.some((row: any) => row.from === chosen.from && row.to === chosen.to)).toBe(false);
  expect(after.coverage).toEqual(expect.arrayContaining([
    expect.objectContaining({ slug: "shift-handoff", incoming: 0, outgoing: 1 }),
    expect.objectContaining({ slug: "cafe-checklist", incoming: 1, outgoing: 0 }),
  ]));
  expect(after.coverage).toHaveLength(2);
}, 30000);

it("J09: an owner regenerates private briefs and reports without leaking plans, leads or rejected exports into an emitted site", () => {
  const { folder, root } = setup(), privateDir = join(folder, "editorial-private"), publicAssets = join(folder, "shared-assets"), output = join(folder, "published");
  mkdirSync(privateDir); mkdirSync(publicAssets); mkdirSync(join(root, ".blogdawg"), { mode: 0o700, recursive: true });
  const leadFile = join(root, ".blogdawg/leads.jsonl"), lead = `${JSON.stringify({ email: "private-owner@example.test", post: "alpha", created: new Date().toISOString(), consent: true, scope: "post", key: "alpha-resource" })}\n`;
  writeFileSync(leadFile, lead, { mode: 0o600 });
  cli(root, ["strategy", "init"]);
  cli(root, ["strategy", "set", "alpha", "--query", "PRIVATE-EDITORIAL-TARGET", "--angle", "PRIVATE-EDITORIAL-ORIGINAL"]);
  const brief = join(privateDir, "alpha-brief.md"), report = join(privateDir, "strategy-report.html");
  cli(root, ["strategy", "brief", "alpha", "--out", relative(root, brief)]);
  cli(root, ["strategy", "report", "--out", relative(root, report)]);
  const originalBrief = readFileSync(brief, "utf8"), originalReport = readFileSync(report, "utf8");
  for (const args of [["brief", "alpha", "--out", brief], ["report", "--out", report]]) cli(root, ["strategy", ...args], 2);
  expect(readFileSync(brief, "utf8")).toBe(originalBrief); expect(readFileSync(report, "utf8")).toBe(originalReport);
  cli(root, ["strategy", "set", "alpha", "--angle", "PRIVATE-EDITORIAL-REVISED"]);
  cli(root, ["strategy", "brief", "alpha", "--out", brief, "--replace"]);
  cli(root, ["strategy", "report", "--out", report, "--replace"]);
  for (const path of [brief, report]) {
    const contents = readFileSync(path, "utf8"); expect(contents).toContain("PRIVATE-EDITORIAL-REVISED"); expect(contents).not.toContain("PRIVATE-EDITORIAL-ORIGINAL");
    expect(lstatSync(path).mode & 0o777).toBe(0o600);
  }
  expect(readFileSync(report, "utf8")).toContain("No Search Console export was used");
  const plan = readFileSync(join(root, "strategy.json"), "utf8");
  const safeAsset = join(publicAssets, "keep.txt"); writeFileSync(safeAsset, "Shared public asset, keep unchanged.");
  symlinkSync(publicAssets, join(root, "static/shared-assets")); symlinkSync(safeAsset, join(root, "static/public-file.txt"));
  cli(root, ["strategy", "report", "--out", join(publicAssets, "rejected-private.html")], 2);
  cli(root, ["strategy", "report", "--out", safeAsset, "--replace"], 2);
  if (existsSync(join(folder, "BLOG"))) {
    cli(root, ["strategy", "report", "--out", join(folder, "BLOG/static/rejected-private.html")], 2);
    cli(root, ["strategy", "report", "--out", join(folder, "SHARED-ASSETS/rejected-private.html")], 2);
    cli(root, ["strategy", "report", "--out", join(folder, "SHARED-ASSETS/KEEP.TXT"), "--replace"], 2);
  }
  expect(existsSync(join(root, "static/rejected-private.html"))).toBe(false); expect(existsSync(join(publicAssets, "rejected-private.html"))).toBe(false);
  expect(readFileSync(safeAsset, "utf8")).toBe("Shared public asset, keep unchanged.");
  expect(cli(root, ["build", "--out", output], 1).stdout).toContain("symlinks");
  // Linked public assets now fail closed; ordinary copies preserve the intended publication.
  rmSync(join(root, "static/shared-assets")); rmSync(join(root, "static/public-file.txt"));
  cpSync(publicAssets, join(root, "static/shared-assets"), { recursive: true });
  cpSync(safeAsset, join(root, "static/public-file.txt"));
  const build = cli(root, ["build", "--out", output]); expect(build.data.pages).toBeGreaterThan(0);
  expect(existsSync(join(output, "blog/alpha/index.html"))).toBe(true); expect(existsSync(join(output, "blog/feed.xml"))).toBe(true);
  expect(readFileSync(join(output, "blog/shared-assets/keep.txt"), "utf8")).toBe("Shared public asset, keep unchanged.");
  const emitted = files(output);
  expect(emitted.some(path => /strategy\.json|leads\.jsonl|strategy-report|alpha-brief|rejected-private|\.blogdawg|\.blogkit/.test(path))).toBe(false);
  for (const path of emitted) {
    const contents = readFileSync(join(output, path));
    for (const secret of ["PRIVATE-EDITORIAL-TARGET", "PRIVATE-EDITORIAL-REVISED", "private-owner@example.test", "Private editorial snapshot"]) expect(contents.includes(Buffer.from(secret)), `${path} leaked ${secret}`).toBe(false);
  }
  cli(root, ["strategy", "report", "--out", join(output, "private-report.html")], 2);
  expect(existsSync(join(output, "private-report.html"))).toBe(false);
  expect(readFileSync(join(root, "strategy.json"), "utf8")).toBe(plan); expect(readFileSync(leadFile, "utf8")).toBe(lead);
  expect(cli(root, ["leads", "list"]).data.count).toBe(1);
}, 30000);
