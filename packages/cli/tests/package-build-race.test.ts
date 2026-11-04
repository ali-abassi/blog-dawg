import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "vitest";

const exec = promisify(execFile);
const cliRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(cliRoot, "../..");

function digest(dir: string): string {
  const hash = createHash("sha256");
  function visit(path: string) {
    for (const entry of readdirSync(join(dir, path), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const relative = join(path, entry.name);
      hash.update(relative);
      if (entry.isDirectory()) visit(relative);
      else hash.update(readFileSync(join(dir, relative)));
    }
  }
  visit("");
  return hash.digest("hex");
}

test("failed builds preserve dist and concurrent packs leave the CLI usable", async () => {
  const temp = mkdtempSync(join(tmpdir(), "blogdawg-package-build-"));
  const root = join(temp, "packages", "cli");
  try {
    mkdirSync(root, { recursive: true });
    for (const path of ["scripts", "src", "dist", "package.json", "tsconfig.json"]) {
      cpSync(join(cliRoot, path), join(root, path), { recursive: true });
    }
    symlinkSync(join(cliRoot, "node_modules"), join(root, "node_modules"), "dir");
    for (const path of ["docs", "skills/blogdawg"]) {
      const destination = join(temp, path);
      mkdirSync(dirname(destination), { recursive: true });
      cpSync(join(repoRoot, path), destination, { recursive: true });
    }
    const staleFile = join(root, "dist", "commands", "removed-module.js"), staleFolder = join(root, "dist", "removed-runtime");
    mkdirSync(staleFolder); writeFileSync(join(staleFolder, "data.json"), "{}");
    writeFileSync(staleFile, "export const removed = true;\n");
    await exec(process.execPath, [join(root, "scripts", "build.mjs")], { cwd: root });
    expect(existsSync(staleFile)).toBe(false);
    expect(existsSync(staleFolder)).toBe(false);
    const entry = join(root, "dist", "cli.js");
    const original = digest(join(root, "dist"));
    const broken = join(root, "src", "broken-build-test.ts");
    writeFileSync(broken, "const broken: string = 42;\n");
    await expect(exec(process.execPath, [join(root, "scripts", "build.mjs")], { cwd: root })).rejects.toThrow();
    expect(digest(join(root, "dist"))).toEqual(original);
    rmSync(broken);

    const packs = ["a", "b"].map((name) => {
      const destination = join(temp, name);
      mkdirSync(destination);
      const process = spawn("npm", ["pack", "--silent", "--pack-destination", destination, "--cache", join(temp, "cache")], { cwd: root, stdio: "pipe" });
      return new Promise<number | null>((resolvePromise, reject) => {
        process.once("error", reject);
        process.once("close", resolvePromise);
      });
    });
    for (let i = 0; i < 20; i++) {
      const result = await exec(process.execPath, [entry, "help", "agent"], { cwd: root });
      expect(result.stdout).toContain("agent");
    }
    expect(await Promise.all(packs)).toEqual([0, 0]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}, 120_000);
