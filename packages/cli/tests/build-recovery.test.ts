import { expect, it } from "vitest";
import { planBuildRecovery, type RecoveryEntry } from "../src/core/build-recovery.js";

const old = "1".repeat(64), next = "2".repeat(64), edited = "3".repeat(64);
const entries: RecoveryEntry[] = [
  { path: "blog/post/index.html", before: old, after: next },
  { path: "blog/new.md", before: null, after: next },
  { path: "blog/removed.md", before: old, after: null },
];
const states = (first: string | null, second: string | null, third: string | null) => new Map([[entries[0]!.path, first], [entries[1]!.path, second], [entries[2]!.path, third]]);

it("plans only the writes and deletions not already completed", () => {
  expect(planBuildRecovery(entries, states(next, null, old), "/blog")).toEqual([
    { path: "blog/new.md", action: "write", expected: null, result: next },
    { path: "blog/removed.md", action: "delete", expected: old, result: null },
  ]);
  expect(planBuildRecovery(entries, states(next, next, null), "/blog")).toEqual([]);
});

it("fails before planning recovery if any file was edited or a new destination was occupied", () => {
  expect(() => planBuildRecovery(entries, states(next, edited, old), "/blog")).toThrow("blog/new.md");
  expect(() => planBuildRecovery(entries, states(edited, null, old), "/blog")).toThrow("blog/post/index.html");
  expect(() => planBuildRecovery(entries, states(next, null, edited), "/blog")).toThrow("blog/removed.md");
});

it("rejects unobserved, duplicated, escaping, manifest, and malformed recovery entries", () => {
  expect(() => planBuildRecovery(entries, new Map(), "/blog")).toThrow("observation");
  for (const path of ["../host", "/blog/file", "blog/../host", "host/file", "blog-other.html", "blog/blogdawg-build-manifest.json", "blog/%2e%2e/file"]) {
    expect(() => planBuildRecovery([{ path, before: old, after: next }], new Map([[path, old]]), "/blog")).toThrow("Invalid recovery path");
  }
  expect(() => planBuildRecovery([entries[0]!, entries[0]!], states(old, null, old), "/blog")).toThrow("Invalid recovery path");
  expect(() => planBuildRecovery([{ path: "blog/a", before: "bad", after: next }], new Map([["blog/a", "bad"]]), "/blog")).toThrow("digest");
});

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { applyBuildRecovery } from "../src/core/build-recovery.js";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

it("resumes a partially promoted build while preserving unrelated host files", () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-recovery-")), output = join(root, "out"), stage = join(root, "stage");
  try {
    mkdirSync(join(output, "blog"), { recursive: true }); mkdirSync(join(stage, "blog"), { recursive: true });
    writeFileSync(join(output, "blog/a"), "new a"); writeFileSync(join(output, "blog/old"), "old"); writeFileSync(join(output, "host"), "host");
    writeFileSync(join(stage, "blog/a"), "new a"); writeFileSync(join(stage, "blog/b"), "new b");
    const journal: RecoveryEntry[] = [{ path: "blog/a", before: hash("old a"), after: hash("new a") }, { path: "blog/b", before: null, after: hash("new b") }, { path: "blog/old", before: hash("old"), after: null }];
    expect(() => applyBuildRecovery(journal, output, output, "/blog")).toThrow("separate directories");
    applyBuildRecovery(journal, output, stage, "/blog");
    expect(readFileSync(join(output, "blog/b"), "utf8")).toBe("new b"); expect(existsSync(join(output, "blog/old"))).toBe(false);
    expect(readFileSync(join(output, "host"), "utf8")).toBe("host");
    applyBuildRecovery(journal, output, stage, "/blog");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it("does not touch any target if a staged file or output was modified, or a target is a symlink", () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-recovery-")), output = join(root, "out"), stage = join(root, "stage");
  try {
    mkdirSync(join(output, "blog"), { recursive: true }); mkdirSync(join(stage, "blog"), { recursive: true });
    writeFileSync(join(output, "blog/a"), "old a"); writeFileSync(join(output, "blog/b"), "edited");
    writeFileSync(join(stage, "blog/a"), "new a"); writeFileSync(join(stage, "blog/b"), "new b");
    const journal: RecoveryEntry[] = [{ path: "blog/a", before: hash("old a"), after: hash("new a") }, { path: "blog/b", before: hash("old b"), after: hash("new b") }];
    expect(() => applyBuildRecovery(journal, output, stage, "/blog")).toThrow("output changed");
    expect(readFileSync(join(output, "blog/a"), "utf8")).toBe("old a");
    writeFileSync(join(output, "blog/b"), "old b"); writeFileSync(join(stage, "blog/b"), "tampered");
    expect(() => applyBuildRecovery(journal, output, stage, "/blog")).toThrow("staged output");
    expect(readFileSync(join(output, "blog/a"), "utf8")).toBe("old a");
    rmSync(join(stage, "blog/b")); symlinkSync(join(stage, "blog/a"), join(stage, "blog/b"));
    expect(() => applyBuildRecovery(journal, output, stage, "/blog")).toThrow("symlink");
    expect(readFileSync(join(output, "blog/a"), "utf8")).toBe("old a");
    rmSync(join(output, "blog/b")); symlinkSync(join(output, "blog/a"), join(output, "blog/b"));
    expect(() => applyBuildRecovery(journal, output, stage, "/blog")).toThrow("symlink");
    expect(readFileSync(join(output, "blog/a"), "utf8")).toBe("old a");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

import { completeBuildJournal, createBuildJournal } from "../src/core/build-recovery.js";
const manifest = (files: Record<string, string>) => ({ version: 1, basePath: "/blog", files: Object.entries(files).map(([path, data]) => ({ path, sha256: hash(data) })) });

it("records ownership before promotion and completes an interrupted promotion without replacing unrelated files", () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-journal-")), source = join(root, "source"), output = join(root, "out"), stage = join(root, "stage");
  try {
    for (const path of [source, join(output, "blog"), join(stage, "blog")]) mkdirSync(path, { recursive: true });
    writeFileSync(join(output, "blog/a"), "old"); writeFileSync(join(output, "blog/remove"), "stale"); writeFileSync(join(output, "host"), "private host");
    writeFileSync(join(output, "blog/blogdawg-build-manifest.json"), JSON.stringify(manifest({ "blog/a": "old", "blog/remove": "stale" })));
    writeFileSync(join(stage, "blog/a"), "new"); writeFileSync(join(stage, "blog/b"), "new b");
    writeFileSync(join(stage, "blog/blogdawg-build-manifest.json"), JSON.stringify(manifest({ "blog/a": "new", "blog/b": "new b" })));
    const journal = createBuildJournal(source, output, stage, "/blog");
    writeFileSync(join(output, "blog/a"), "new"); rmSync(join(stage, "blog/a"));
    completeBuildJournal(journal, output, stage, "/blog");
    expect(readFileSync(join(output, "blog/a"), "utf8")).toBe("new"); expect(readFileSync(join(output, "blog/b"), "utf8")).toBe("new b");
    expect(existsSync(join(output, "blog/remove"))).toBe(false); expect(readFileSync(join(output, "host"), "utf8")).toBe("private host");
    expect(JSON.parse(readFileSync(join(output, "blog/blogdawg-build-manifest.json"), "utf8"))).toEqual(journal.next);
    completeBuildJournal(journal, output, stage, "/blog");
    const forged = { ...journal, previous: { ...journal.previous!, files: [...journal.previous!.files, { path: "blog/host", sha256: hash("private host") }] }, entries: [...journal.entries, { path: "blog/host", before: hash("private host"), after: null }] };
    writeFileSync(join(output, "blog/host"), "private host");
    expect(() => completeBuildJournal(forged, output, stage, "/blog")).toThrow("installed manifest has incomplete output");
    expect(readFileSync(join(output, "blog/host"), "utf8")).toBe("private host");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it("rejects unrelated destinations and manipulated recovery journals", () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-journal-")), source = join(root, "source"), output = join(root, "out"), stage = join(root, "stage");
  try {
    for (const path of [source, join(output, "blog"), join(stage, "blog")]) mkdirSync(path, { recursive: true });
    writeFileSync(join(output, "blog/a"), "old"); writeFileSync(join(output, "blog/host"), "unrelated");
    writeFileSync(join(output, "blog/blogdawg-build-manifest.json"), JSON.stringify(manifest({ "blog/a": "old" })));
    writeFileSync(join(stage, "blog/a"), "new"); writeFileSync(join(stage, "blog/blogdawg-build-manifest.json"), JSON.stringify(manifest({ "blog/a": "new" })));
    const journal = createBuildJournal(source, output, stage, "/blog");
    const altered = { ...journal, entries: [...journal.entries, { path: "blog/host", before: hash("unrelated"), after: null }] };
    expect(() => completeBuildJournal(altered, output, stage, "/blog")).toThrow("Invalid recovery journal entry");
    expect(readFileSync(join(output, "blog/a"), "utf8")).toBe("old"); expect(readFileSync(join(output, "blog/host"), "utf8")).toBe("unrelated");
    writeFileSync(join(stage, "blog/blogdawg-build-manifest.json"), JSON.stringify(manifest({ "blog/host": "new" })));
    expect(() => createBuildJournal(source, output, stage, "/blog")).toThrow("unrelated");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it("recovers a first build interrupted after creating a generated file", () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-first-journal-")), source = join(root, "source"), output = join(root, "out"), stage = join(root, "stage");
  try {
    for (const path of [source, join(output, "blog"), join(stage, "blog")]) mkdirSync(path, { recursive: true });
    writeFileSync(join(output, "host"), "host");
    writeFileSync(join(stage, "blog/a"), "new a"); writeFileSync(join(stage, "blog/b"), "new b");
    writeFileSync(join(stage, "blog/blogdawg-build-manifest.json"), JSON.stringify(manifest({ "blog/a": "new a", "blog/b": "new b" })));
    const journal = createBuildJournal(source, output, stage, "/blog");
    writeFileSync(join(output, "blog/a"), "new a"); rmSync(join(stage, "blog/a"));
    completeBuildJournal(journal, output, stage, "/blog");
    expect(readFileSync(join(output, "blog/b"), "utf8")).toBe("new b"); expect(readFileSync(join(output, "host"), "utf8")).toBe("host");
    expect(JSON.parse(readFileSync(join(output, "blog/blogdawg-build-manifest.json"), "utf8"))).toEqual(journal.next);
  } finally { rmSync(root, { recursive: true, force: true }); }
});


it.each([["/blog", "blog.html"], ["/articles/blog", "articles/blog.html"]])("allows only the slashless mount homepage during recovery for %s", (base, path) => {
  expect(planBuildRecovery([{ path, before: null, after: next }], new Map([[path, null]]), base)).toEqual([{ path, action: "write", expected: null, result: next }]);
  expect(() => planBuildRecovery([{ path, before: old, after: next }], new Map([[path, edited]]), base)).toThrow("output changed");
});
