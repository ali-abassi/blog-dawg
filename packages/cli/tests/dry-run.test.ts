// A --dry-run that is accepted and ignored writes files or spends money.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

const CLI = new URL("../dist/cli.js", import.meta.url).pathname;
const root = mkdtempSync(join(tmpdir(), "blogdawg-dry-"));
// No provider keys: nothing here may reach a paid service, even if the flag check regresses.
const env = { PATH: process.env.PATH ?? "", HOME: root };
const cli = (args: string[]) => spawnSync(process.execPath, [CLI, ...args, "--root", root], { encoding: "utf8", env });

beforeAll(() => { expect(cli(["init", "."]).status).toBe(0); });
afterAll(() => rmSync(root, { recursive: true, force: true }));

it.each([
  ["autopilot", "init"], ["autopilot", "ideas"], ["autopilot", "run"], ["autopilot", "status"],
  ["indexnow", "init"], ["brand", "capture"], ["brand", "compare"],
])("%s %s refuses --dry-run instead of ignoring it", (command, action) => {
  const run = cli([command, action, "--dry-run"]);
  expect(run.stderr).toContain(`Unsupported ${command} ${action} flag --dry-run.`);
  expect(run.status).toBe(2);
});

it("leaves nothing behind after the refusals", () => {
  expect(existsSync(join(root, "autopilot.json"))).toBe(false);
});
