import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { withBuildLock } from "../src/core/build-lock.js";

const lockPath = (out: string) => join(resolve(out, ".."), `.blogdawg-build-${createHash("sha256").update(resolve(out)).digest("hex").slice(0, 24)}`);

it("excludes concurrent builds to the same output and releases the lock after completion", async () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-lock-")), source = join(root, "source"), out = join(root, "out");
  try {
    mkdirSync(source); let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const running = withBuildLock(source, out, "/blog", async stage => { expect(existsSync(stage)).toBe(true); await pending; });
    await expect(withBuildLock(source, out, "/blog", async () => {})).rejects.toThrow("in use");
    release(); await running;
    expect(existsSync(lockPath(out))).toBe(false);
    await withBuildLock(source, out, "/blog", async () => {});
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it("reclaims an abandoned staged build without touching unrelated output", async () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-lock-")), source = join(root, "source"), out = join(root, "out"), lock = lockPath(out);
  try {
    mkdirSync(source); mkdirSync(out); mkdirSync(join(lock, "stage"), { recursive: true });
    writeFileSync(join(out, "host.txt"), "host"); writeFileSync(join(lock, "stage/partial"), "generated partial");
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ version: 1, pid: 2147483647, source, output: out, basePath: "/blog" }));
    await withBuildLock(source, out, "/blog", async stage => { expect(existsSync(join(stage, "partial"))).toBe(false); });
    expect(existsSync(join(out, "host.txt"))).toBe(true); expect(existsSync(lock)).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it("fails closed for an incomplete or already-claimed lock", async () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-lock-")), source = join(root, "source"), out = join(root, "out"), lock = lockPath(out);
  try {
    mkdirSync(source); mkdirSync(lock);
    await expect(withBuildLock(source, out, "/blog", async () => {})).rejects.toThrow("incomplete");
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ version: 1, pid: 2147483647, source, output: out, basePath: "/blog" })); mkdirSync(join(lock, "recovering"));
    await expect(withBuildLock(source, out, "/blog", async () => {})).rejects.toThrow("already claimed");
    expect(existsSync(lock)).toBe(true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
