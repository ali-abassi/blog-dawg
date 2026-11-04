import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, watch, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(repo, "packages/cli/dist/cli.js");
const root = mkdtempSync(join(tmpdir(), "blogdawg-interrupted-build-"));
const slashless = process.argv.includes("--slashless");
const out = join(root, "out"), source = join(repo, slashless ? "packages/cli/tests/fixtures/site" : "examples/showcase-blog");
cpSync(source, root, { recursive: true, filter: path => path !== join(source, "dist-preview") });
for (const name of readdirSync(join(root, "content/posts"))) utimesSync(join(root, "content/posts", name), new Date("2020-01-01"), new Date("2020-01-01"));
mkdirSync(out); writeFileSync(join(out, "host.txt"), "unrelated host file");
const args = [cli, "build", "--root", root, "--out", out, "--json"];
const fresh = process.argv.includes("--fresh-output");
const configPath = join(root, "blog.config.json"), config = JSON.parse(readFileSync(configPath, "utf8"));
if (slashless) { config.trailingSlash = false; writeFileSync(configPath, JSON.stringify(config)); }
if (!fresh) {
  const initial = spawnSync(process.execPath, args, { encoding: "utf8" });
  if (initial.status !== 0) throw new Error(`Initial build failed: ${initial.stdout} ${initial.stderr}`);
}
config.siteName += " revised"; writeFileSync(configPath, JSON.stringify(config));
const child = spawn(process.execPath, args, { stdio: "ignore" });
let killed = false;
const target = join(out, slashless ? "blog.html" : "blog/index.html");
const watcher = fresh ? null : watch(target, () => { if (!killed) killed = child.kill("SIGKILL"); });
const poll = fresh ? setInterval(() => { if (!killed && existsSync(target)) killed = child.kill("SIGKILL"); }, 1) : null;
const timer = setTimeout(() => child.kill("SIGKILL"), 30000);
const result = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", (code, signal) => resolve({ code, signal })); });
clearTimeout(timer); watcher?.close(); if (poll) clearInterval(poll);
if (!killed || result.signal !== "SIGKILL") throw new Error(`Failed to interrupt during output: ${JSON.stringify(result)}. Fixture: ${root}`);
const edited = process.argv.includes("--edited-output");
const protectedFile = target, edit = "A manually edited page after interruption";
if (edited) writeFileSync(protectedFile, edit);
const retry = spawnSync(process.execPath, args, { encoding: "utf8" });
const hostIntact = readFileSync(join(out, "host.txt"), "utf8") === "unrelated host file";
const editIntact = !edited || readFileSync(protectedFile, "utf8") === edit;
const passed = hostIntact && editIntact && (edited ? retry.status !== 0 && /output changed after the interrupted build/.test(retry.stdout) : retry.status === 0);
if (!passed) {
  console.error(JSON.stringify({ ok: false, hostIntact, editIntact, retryStatus: retry.status, response: retry.stdout.trim(), fixture: root }));
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({ ok: true, hostIntact, editIntact, retryStatus: retry.status, edited, fresh, slashless }));
  rmSync(root, { recursive: true, force: true });
}
