import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, expect, it } from "vitest";
import { runDirectory } from "../src/commands/directory.js";
import { parseArgs } from "../src/commands/shared.js";
import type { DirectoryImportPlan } from "../src/core/directory-import.js";

const roots: string[] = [];
function command(root: string, argv: string[]) {
  const parsed = parseArgs([...argv, "--root", root]);
  return runDirectory(parsed.positional, parsed.flags, true);
}
function json(root: string, name: string, value: unknown): string {
  const path = join(root, name); writeFileSync(path, JSON.stringify(value)); return path;
}
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-directory-import-")); roots.push(root);
  cpSync(resolve("tests/fixtures/site"), root, { recursive: true });
  command(root, ["init", "providers", "--title", "Providers", "--description", "Useful provider research."]);
  return root;
}
function draft(slug: string) { return { slug, title: `About ${slug}`, description: `Useful research about ${slug}.`, body: "## Research\n\nCurated notes remain intact." }; }
function published(slug: string) {
  return { ...draft(slug), kind: "business", draft: false, noindex: false, snapshot: "2026-01-01", sources: ["https://example.com/docs"], body: "A documented observation explains the service and its useful limitations in enough detail to support a decision. ".repeat(6) };
}
function seed(root: string, entries: unknown[]): string {
  command(root, ["import", "providers", "--from", json(root, "initial.json", entries), "--replace"]);
  return join(root, "content/data/providers.json");
}
function merge(root: string, entries: unknown[], flags: string[] = []) {
  return command(root, ["import", "providers", "--mode", "merge", "--from", json(root, "incoming.json", entries), ...flags]);
}
function entries(root: string) { return command(root, ["get", "providers"]).data.entries; }
function plan(result: ReturnType<typeof command>): DirectoryImportPlan { return result.data.plan as DirectoryImportPlan; }
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it("preserves omitted editorial content, publication state and dates when merging researched fields", () => {
  const root = fixture(), original = { ...published("first"), phone: "+1 604 555 0100", tags: ["curated"] }, target = seed(root, [original]);
  const before = readFileSync(target, "utf8"), incoming = [{ slug: "first", phone: "+1 604 555 0111" }, draft("second")];
  const blocked = merge(root, incoming);
  expect(blocked.ok).toBe(false); expect(blocked.data.applied).toBe(false);
  expect(plan(blocked).items[0]).toMatchObject({ slug: "first", operation: "update", action: "conflict", changes: [{ field: "phone", before: original.phone, after: "+1 604 555 0111" }] });
  expect(readFileSync(target, "utf8")).toBe(before);
  const applied = merge(root, incoming, ["--on-conflict", "update"]);
  expect(applied.data).toMatchObject({ applied: true, rebuildRequired: true });
  expect(entries(root)).toEqual([{ ...original, phone: "+1 604 555 0111", draft: "false", noindex: "false" }, { ...draft("second"), kind: "resource", draft: "true", noindex: "false" }]);
});

it("adds missing fields without conflicts and does not rewrite unchanged datasets", () => {
  const root = fixture(), target = seed(root, [draft("first")]);
  expect(plan(merge(root, [{ slug: "first", phone: "+1 604 555 0100" }])).counts).toEqual({ creates: 0, updates: 1, unchanged: 0, skipped: 0, conflicts: 0 });
  const before = readFileSync(target, "utf8"), unchanged = merge(root, [{ slug: "first", phone: "+1 604 555 0100" }]);
  expect(unchanged.data).toMatchObject({ applied: false, rebuildRequired: false });
  expect(plan(unchanged).counts.unchanged).toBe(1); expect(readFileSync(target, "utf8")).toBe(before);
});

it("produces deterministic complete field plans without changing source in dry runs", () => {
  const root = fixture(), target = seed(root, [draft("existing")]), before = readFileSync(target, "utf8");
  const incoming = [draft("zulu"), { slug: "existing", title: "Changed title", tags: ["new"] }, draft("alpha")];
  const first = merge(root, incoming, ["--dry-run"]), second = merge(root, [...incoming].reverse(), ["--dry-run"]);
  expect(plan(first)).toEqual(plan(second)); expect(plan(first).items.map(item => item.slug)).toEqual(["alpha", "existing", "zulu"]);
  expect(plan(first).items[1]?.changes).toEqual([{ field: "tags", before: null, after: ["new"] }, { field: "title", before: "About existing", after: "Changed title" }]);
  expect(plan(first).counts).toEqual({ creates: 2, updates: 0, unchanged: 0, skipped: 0, conflicts: 1 });
  expect(readFileSync(target, "utf8")).toBe(before);
});

it("skips entire conflicting items while applying independent changes and rejects invalid batches atomically", () => {
  const root = fixture(), target = seed(root, [draft("first"), draft("second")]);
  const result = merge(root, [{ slug: "first", title: "Conflicting title", phone: "+1 604 555 0100" }, { slug: "second", tags: ["new"] }, draft("third")], ["--on-conflict", "skip"]);
  expect(plan(result).counts).toEqual({ creates: 1, updates: 1, unchanged: 0, skipped: 1, conflicts: 1 });
  expect(entries(root)).toEqual([expect.objectContaining({ title: "About first" }), expect.objectContaining({ tags: ["new"] }), expect.objectContaining({ slug: "third" })]);
  expect(entries(root)[0]).not.toHaveProperty("phone");
  const before = readFileSync(target, "utf8");
  for (const invalid of [{ slug: "first", title: "Change", website: "javascript:alert(1)" }, { slug: "first", category: "unknown" }, { slug: "first", body: "<script>attack()</script>" }, { slug: "first", unknownField: "never dropped" }]) {
    expect(() => merge(root, [draft("fourth"), invalid], ["--on-conflict", "skip"])).toThrow();
    expect(readFileSync(target, "utf8")).toBe(before);
  }
});

it("reports normalized website collisions while preserving slug identities", () => {
  const root = fixture(), target = seed(root, [{ ...draft("first"), website: "https://example.com/path" }]), before = readFileSync(target, "utf8");
  const incoming = [{ ...draft("second"), website: "https://www.EXAMPLE.com/path/?utm_source=research#top" }];
  const blocked = merge(root, incoming);
  expect(blocked.ok).toBe(false); expect(plan(blocked).items[0]?.conflicts).toEqual([expect.objectContaining({ code: "website", otherSlugs: ["first"] })]);
  expect(readFileSync(target, "utf8")).toBe(before);
  const skipped = merge(root, incoming, ["--on-conflict", "skip"]);
  expect(plan(skipped).counts.skipped).toBe(1); expect(readFileSync(target, "utf8")).toBe(before);
  const updated = merge(root, incoming, ["--on-conflict", "update"]);
  expect(entries(root)).toHaveLength(2); expect(updated.warnings).toEqual([expect.stringContaining("No records were combined")]);
  expect(merge(root, [{ ...draft("third"), website: "https://example.com/path?product=different" }]).ok).toBe(true);
});

it("skips both new duplicate identities and detects collisions restored by another skipped update", () => {
  const root = fixture(); seed(root, [{ ...draft("existing"), website: "https://example.com/original" }]);
  const duplicated = merge(root, [{ ...draft("alpha"), website: "https://example.com/new" }, { ...draft("bravo"), website: "https://www.example.com/new/" }], ["--on-conflict", "skip"]);
  expect(plan(duplicated).counts.skipped).toBe(2); expect(entries(root)).toHaveLength(1);
  const restored = merge(root, [{ slug: "existing", website: "https://example.com/changed" }, { ...draft("newcomer"), website: "https://example.com/original" }], ["--on-conflict", "skip"]);
  expect(plan(restored).counts.skipped).toBe(2); expect(entries(root)).toHaveLength(1);
});

it("writes a review plan without applying it and applies only the verified plan", () => {
  const root = fixture(), target = seed(root, [draft("first")]), before = readFileSync(target, "utf8"), path = join(root, "review/merge-plan.json");
  const prepared = merge(root, [{ slug: "first", title: "Reviewed title" }, draft("second")], ["--on-conflict", "update", "--plan-out", path]);
  expect(prepared.data).toMatchObject({ dryRun: true, applied: false, planOut: path });
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(plan(prepared)); expect(readFileSync(target, "utf8")).toBe(before);
  const preview = command(root, ["import", "providers", "--apply-plan", path, "--dry-run"]);
  expect(plan(preview)).toEqual(plan(prepared)); expect(readFileSync(target, "utf8")).toBe(before);
  expect(command(root, ["import", "providers", "--apply-plan", path]).data.applied).toBe(true);
  expect(entries(root)[0]).toMatchObject({ title: "Reviewed title", body: draft("first").body });
  expect(() => command(root, ["import", "providers", "--apply-plan", path])).toThrow("stale");
});

it("supports an absent base dataset and rejects stale dataset or configuration plans", () => {
  const root = fixture(), path = join(root, "new-plan.json"), target = join(root, "content/data/providers.json");
  const prepared = merge(root, [draft("first")], ["--plan-out", path]);
  expect(plan(prepared).baseDigest).toBeNull(); expect(existsSync(target)).toBe(false);
  command(root, ["import", "providers", "--apply-plan", path]);
  const staleBase = join(root, "stale-base.json"); merge(root, [draft("second")], ["--plan-out", staleBase]);
  writeFileSync(target, `${readFileSync(target, "utf8")}\n`);
  expect(() => command(root, ["import", "providers", "--apply-plan", staleBase])).toThrow("stale");
  const before = readFileSync(target, "utf8"), staleConfig = join(root, "stale-config.json"); merge(root, [draft("third")], ["--plan-out", staleConfig]);
  const configPath = join(root, "blog.config.json"), config = JSON.parse(readFileSync(configPath, "utf8"));
  config.directories[0].categories = [{ slug: "new-category", name: "New category", description: "A changed validation vocabulary." }];
  writeFileSync(configPath, JSON.stringify(config));
  expect(() => command(root, ["import", "providers", "--apply-plan", staleConfig])).toThrow("stale");
  expect(readFileSync(target, "utf8")).toBe(before);
});

it("rejects malformed, altered and foreign plans and cannot apply a blocked plan", () => {
  const root = fixture(), target = seed(root, [draft("first")]), before = readFileSync(target, "utf8"), path = join(root, "blocked-plan.json");
  const original = plan(merge(root, [{ slug: "first", title: "Conflicting title" }], ["--plan-out", path]));
  expect(command(root, ["import", "providers", "--apply-plan", path]).ok).toBe(false);
  for (const altered of [null, [], {}, { ...original, family: "other" }, { ...original, resultDigest: "tampered" }, { ...original, target: "/tmp/arbitrary.json" }, { ...original, blocked: false }, { ...original, input: [{ slug: "first", website: "javascript:alert(1)" }] }]) {
    const invalid = json(root, "altered.json", altered);
    expect(() => command(root, ["import", "providers", "--apply-plan", invalid])).toThrow();
    expect(readFileSync(target, "utf8")).toBe(before);
  }
  writeFileSync(join(root, "malformed.json"), "{");
  expect(() => command(root, ["import", "providers", "--apply-plan", join(root, "malformed.json")])).toThrow("valid JSON");
});

it("rejects symlink input, plan and dataset paths and never overwrites a plan destination", () => {
  const root = fixture(), external = fixture(), target = seed(root, [draft("first")]), before = readFileSync(target, "utf8"), path = join(root, "plan.json");
  merge(root, [draft("second")], ["--plan-out", path]);
  expect(() => merge(root, [draft("third")], ["--plan-out", path])).toThrow("new file");
  symlinkSync(path, join(root, "linked-plan.json"));
  expect(() => command(root, ["import", "providers", "--apply-plan", join(root, "linked-plan.json")])).toThrow("symlink");
  symlinkSync(join(root, "incoming.json"), join(root, "linked-input.json"));
  expect(() => command(root, ["import", "providers", "--mode", "merge", "--from", join(root, "linked-input.json")])).toThrow("symlink");
  symlinkSync(external, join(root, "linked-output"));
  expect(() => merge(root, [draft("third")], ["--plan-out", join(root, "linked-output/plan.json")])).toThrow("symlink");
  expect(existsSync(join(external, "plan.json"))).toBe(false); expect(readFileSync(target, "utf8")).toBe(before);
  const externalTarget = json(external, "external-dataset.json", [draft("outside")]);
  rmSync(target); symlinkSync(externalTarget, target);
  expect(() => command(root, ["import", "providers", "--apply-plan", path])).toThrow("symlink");
  expect(JSON.parse(readFileSync(externalTarget, "utf8"))).toEqual([draft("outside")]);
});

it("keeps full-replacement compatibility and rejects ambiguous merge flags before mutation", () => {
  const root = fixture(), target = seed(root, [draft("first")]), file = json(root, "replacement.json", [draft("second")]), before = readFileSync(target, "utf8");
  expect(() => command(root, ["import", "providers", "--from", file])).toThrow("--replace");
  for (const flags of [["--mode", "unknown"], ["--on-conflict", "skip"], ["--plan-out", join(root, "unwanted.json")], ["--mode", "merge", "--replace"], ["--mode", "merge", "--on-conflict", "unknown"], ["--apply-plan", file, "--from", file]]) {
    expect(() => command(root, ["import", "providers", "--from", file, ...flags])).toThrow();
    expect(readFileSync(target, "utf8")).toBe(before);
  }
  command(root, ["import", "providers", "--mode", "replace", "--from", file, "--replace"]);
  expect(entries(root)).toHaveLength(1); expect(entries(root)[0]).toMatchObject({ slug: "second" });
  writeFileSync(target, "{malformed");
  command(root, ["import", "providers", "--from", file, "--replace"]);
  expect(entries(root)[0]).toMatchObject({ slug: "second" });
});

it("replaces explicit arrays as complete fields and preserves omitted facet objects", () => {
  const root = fixture(), configPath = join(root, "blog.config.json"), config = JSON.parse(readFileSync(configPath, "utf8"));
  config.directories[0].facets = [{ key: "delivery", label: "Delivery", type: "enum", values: [{ slug: "online", label: "Online" }, { slug: "local", label: "Local" }] }];
  writeFileSync(configPath, JSON.stringify(config));
  seed(root, [{ ...draft("first"), tags: ["curated", "research"], facets: { delivery: ["online"] } }]);
  merge(root, [{ slug: "first", tags: ["updated"] }], ["--on-conflict", "update"]);
  expect(entries(root)[0]).toMatchObject({ tags: ["updated"], facets: { delivery: ["online"] } });
  const result = merge(root, [{ slug: "first", facets: { delivery: ["local"] } }]);
  expect(result.ok).toBe(false); expect(plan(result).items[0]?.conflicts).toContainEqual(expect.objectContaining({ code: "field", field: "facets" }));
});


it("imports, merges and exports a directory larger than 2 MiB while rejecting oversized input without mutation", () => {
  const root = fixture();
  const rows = Array.from({ length: 1200 }, (_, i) => ({ ...draft(`item-${i}`), body: `## Details\n\n${"Useful information. ".repeat(110)}` }));
  const path = json(root, "large.json", rows);
  expect(Buffer.byteLength(readFileSync(path))).toBeGreaterThan(2 * 1024 * 1024);
  command(root, ["import", "providers", "--from", path]);
  const target = join(root, "content/data/providers.json");
  expect((entries(root) as unknown[]).length).toBe(1200);
  expect(merge(root, [{ slug: "item-0", title: "Updated title" }], ["--on-conflict", "update"]).data.applied).toBe(true);
  const exported = join(root, "export.json");
  command(root, ["export", "providers", "--out", exported]);
  expect(JSON.parse(readFileSync(exported, "utf8"))).toHaveLength(1200);
  const before = readFileSync(target, "utf8"), oversized = join(root, "oversized.json");
  writeFileSync(oversized, "[]");
  truncateSync(oversized, 50 * 1024 * 1024 + 1);
  expect(() => command(root, ["import", "providers", "--from", oversized, "--replace"])).toThrow("52428800 bytes");
  expect(readFileSync(target, "utf8")).toBe(before);
}, 30000);
