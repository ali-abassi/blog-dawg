import { afterEach, expect, it, vi } from "vitest";
import { appendFileSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const hook = vi.hoisted(() => ({ afterRead: undefined as (() => void) | undefined }));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return { ...fs, readSync: (...args: Parameters<typeof fs.readSync>) => {
    const count = fs.readSync(...args);
    const callback = hook.afterRead; hook.afterRead = undefined; callback?.();
    return count;
  } };
});
import { readConfigText } from "../src/core/files.js";

const roots: string[] = [];
function file(): string { const root = mkdtempSync(join(tmpdir(), "blogdawg-files-")); roots.push(root); return join(root, "config.json"); }
afterEach(() => { hook.afterRead = undefined; for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it("reads empty and large Unicode files at the byte limit, rejecting oversized or invalid input", () => {
  const path = file(), value = "🐕 café\n".repeat(40_000), size = Buffer.byteLength(value);
  writeFileSync(path, ""); expect(readConfigText(path, 0)).toBe("");
  writeFileSync(path, value); expect(readConfigText(path, size)).toBe(value);
  expect(() => readConfigText(path, size - 1)).toThrow(/regular file under/);
  writeFileSync(path, Buffer.from([0xc3, 0x28])); expect(() => readConfigText(path)).toThrow(/UTF-8/);
  expect(readConfigText(`${path}.missing`)).toBeUndefined();
});

it("reads a file that grows within the limit and rejects growth beyond the limit", () => {
  const path = file(); writeFileSync(path, "a");
  hook.afterRead = () => appendFileSync(path, "🐕".repeat(3000));
  expect(readConfigText(path, 12_001)).toBe(`a${"🐕".repeat(3000)}`);
  writeFileSync(path, "a"); hook.afterRead = () => appendFileSync(path, "bcdef");
  expect(() => readConfigText(path, 5)).toThrow(/exceeds 5 bytes/);
});

it("rejects symlinks to files and missing targets", () => {
  const path = file(), link = `${path}.link`; writeFileSync(path, "value");
  symlinkSync(path, link); expect(() => readConfigText(link)).toThrow(/symlink/i);
  rmSync(link); symlinkSync(`${path}.missing`, link); expect(() => readConfigText(link)).toThrow(/symlink/i);
});
