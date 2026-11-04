import { expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

it.skipIf(process.platform === "win32")("does not expose a partial new file after a filesystem write failure", () => {
  const dir = mkdtempSync(join(tmpdir(), "blogdawg-write-failure-")), file = join(dir, "draft.md");
  try {
    const module = new URL("../dist/commands/io.js", import.meta.url).href;
    const script = `import { writeNewFile } from ${JSON.stringify(module)}; try { writeNewFile(process.argv[1], "x".repeat(8192)); process.exitCode = 2; } catch (error) { if (error.code !== "EFBIG") throw error; }`;
    const child = spawnSync("sh", ["-c", 'ulimit -f 1; exec "$1" --input-type=module -e "$2" "$3"', "test", process.execPath, script, file], { encoding: "utf8" });
    expect(child.status, child.stderr).toBe(0);
    expect(existsSync(file)).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
