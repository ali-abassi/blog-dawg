// What a first-time user reads when a command cannot do what was asked.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

const CLI = new URL("../dist/cli.js", import.meta.url).pathname;
const scratch = mkdtempSync(join(tmpdir(), "blogdawg-errors-"));
const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: scratch, encoding: "utf8" });

beforeAll(() => { expect(cli("init", "blog").status).toBe(0); });
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

it("says why init refused instead of exiting silently", () => {
  const run = cli("init", "blog");
  expect(run.status).toBe(1);
  expect(run.stdout + run.stderr).toContain("blog/blog.config.json already exists (use --force to overwrite).");
});

it("names the folder and the way out when there is no publication", () => {
  const run = cli("new", "post", "--title", "Hi");
  expect(run.stderr).toContain("No blog.config.json in");
  expect(run.stderr).toContain("--root");
});

it("names the file that holds bad JSON", () => {
  cli("init", "broken");
  writeFileSync(join(scratch, "broken", "blog.config.json"), "{ \"siteName\": \"x\", }");
  expect(cli("check", "--root", "broken").stderr).toContain("blog.config.json is not valid JSON");
});

it("points at --port when the port is taken", async () => {
  cli("build", "--root", "blog", "--out", "site");
  const blocker = createServer();
  await new Promise<void>(done => blocker.listen(0, "127.0.0.1", done));
  const { port } = blocker.address() as { port: number };
  const run = cli("serve", "--root", "blog", "--out", "site", "--port", String(port));
  blocker.close();
  expect(run.stderr).toContain(`Port ${port} is already in use. Pick another with --port.`);
});

it("asks for --slug when a title has no Latin letters to make one from", () => {
  expect(cli("new", "post", "--title", "日本語", "--root", "blog").stderr).toContain("pass --slug");
});

it("separates an unknown command from the help text", () => {
  expect(cli("lsit").stderr).toContain("unknown command \"lsit\".\n\n");
});
