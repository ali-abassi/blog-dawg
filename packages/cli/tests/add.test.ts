import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { detectHost, detectHosting, parseJsonc, planRobots } from "../src/core/host.js";

const CLI = new URL("../dist/cli.js", import.meta.url).pathname;
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-add-"));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const pkg = (value: object) => `${JSON.stringify(value, null, 2)}\n`;

it("finds the Vite root, its output and the script that builds it", () => {
  const root = project({ "package.json": pkg({ devDependencies: { vite: "^8" }, scripts: { build: "tsc", "web:build": "vite build web && node after.mjs" } }) });
  const host = detectHost(root);
  expect(host).toMatchObject({ framework: "vite", outDir: "web/dist", publicDir: "web/public", buildScript: "web:build", packageManager: "npm" });
  const custom = project({ "package.json": pkg({ devDependencies: { vite: "^8" }, scripts: { build: "vite build" } }), "vite.config.ts": "export default { build: { outDir: 'site-out' }, publicDir: 'assets' }", "pnpm-lock.yaml": "" });
  expect(detectHost(custom)).toMatchObject({ outDir: "site-out", publicDir: "assets", buildScript: "build", packageManager: "pnpm" });
});

it("explains server-rendered hosts instead of guessing a folder", () => {
  const server = project({ "package.json": pkg({ dependencies: { next: "15" }, scripts: { build: "next build" } }), "next.config.mjs": "export default {}" });
  expect(detectHost(server).unsupported).toContain("output: \"export\"");
  const exported = project({ "package.json": pkg({ dependencies: { next: "15" }, scripts: { build: "next build" } }), "next.config.mjs": "export default { output: 'export' }" });
  expect(detectHost(exported)).toMatchObject({ outDir: "out", unsupported: null });
  expect(detectHost(server, { out: "out" })).toMatchObject({ outDir: "out", unsupported: null });
  const astro = project({ "package.json": pkg({ dependencies: { astro: "5" }, scripts: { build: "astro build" } }), "astro.config.mjs": "export default { outDir: './www' }" });
  expect(detectHost(astro).outDir).toBe("www");
});

it("reads wrangler JSONC with comments, URLs and trailing commas", () => {
  expect(parseJsonc('{\n  // comment\n  "a": "https://x.test/y", /* block */ "b": [1, 2,],\n}')).toEqual({ a: "https://x.test/y", b: [1, 2] });
});

it("warns when the deploy serves another folder or routes the blog through the app", () => {
  const root = project({ "cloud/wrangler.jsonc": '{ "assets": { "directory": "../dist", "run_worker_first": true, "not_found_handling": "single-page-application" } }' });
  const [cloudflare] = detectHosting(root, "dist-blog", "/blog", true);
  expect(cloudflare).toMatchObject({ provider: "cloudflare", config: "cloud/wrangler.jsonc", servesDir: "dist" });
  const notes = cloudflare!.notes.join("\n");
  expect(notes).toContain("would not be deployed");
  expect(notes).toContain("run_worker_first is true");
  expect(notes).toContain("soft 404");
  const ok = project({ "wrangler.jsonc": '{ "assets": { "directory": "./dist", "run_worker_first": ["/api/*"] } }' });
  expect(detectHosting(ok, "dist", "/blog", true)[0]!.notes).toEqual([]);
});

it("adds the sitemap to robots.txt once and defers to a robots generator", () => {
  const root = project({ "public/robots.txt": "User-agent: *\nDisallow: /blog/\n" });
  const plan = planRobots(root, "public", "https://example.com", "/blog");
  expect(plan.after).toBe("User-agent: *\nDisallow: /blog/\n\nSitemap: https://example.com/blog/sitemap.xml\n");
  expect(plan.notes.join(" ")).toContain("blocks /blog/");
  writeFileSync(join(root, "public/robots.txt"), plan.after!);
  expect(planRobots(root, "public", "https://example.com", "/blog").after).toBe(plan.after);
  const generated = project({ "src/site/crawl.ts": "export const robots = ['User-agent: *', 'Sitemap: https://example.com/sitemap.xml'].join('\\n');" });
  const deferred = planRobots(generated, "public", "https://example.com", "/blog");
  expect(deferred.path).toBeNull();
  expect(deferred.notes[0]).toContain("src/site/crawl.ts generates robots.txt");
});

function shim(): string {
  const bin = project({});
  writeFileSync(join(bin, "blogdawg"), `#!/bin/sh\nexec "${process.execPath}" "${CLI}" "$@"\n`);
  chmodSync(join(bin, "blogdawg"), 0o755);
  return bin;
}

it("wires a fresh blog into a host build, verifies it and stays idempotent", () => {
  const root = project({
    "package.json": pkg({ name: "harbor-app", devDependencies: { vite: "^8" }, scripts: { build: "node make.mjs", "blog:old": "node \"$HOME/blogkit/packages/cli/dist/cli.js\" check --root blog" } }),
    "make.mjs": "import { mkdirSync, rmSync, writeFileSync } from 'node:fs'; rmSync('dist', { recursive: true, force: true }); mkdirSync('dist'); writeFileSync('dist/index.html', '<h1>app</h1>');\n",
  });
  const env = { ...process.env, PATH: `${shim()}${delimiter}${process.env.PATH ?? ""}` };
  const before = readFileSync(join(root, "package.json"), "utf8");
  const dry = spawnSync(process.execPath, [CLI, "add", root, "--origin", "https://harbor.test", "--install", "skip", "--dry-run", "--json"], { encoding: "utf8", env });
  expect(dry.status, dry.stdout + dry.stderr).toBe(0);
  expect(readFileSync(join(root, "package.json"), "utf8")).toBe(before);
  expect(existsSync(join(root, "blog"))).toBe(false);

  const run = spawnSync(process.execPath, [CLI, "add", root, "--origin", "https://harbor.test", "--install", "skip", "--verify", "--json"], { encoding: "utf8", env });
  const result = JSON.parse(run.stdout);
  expect(run.status, run.stdout + run.stderr).toBe(0);
  expect(result.data.verify.checks.every((check: { ok: boolean }) => check.ok)).toBe(true);
  const scripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts;
  expect(scripts.build).toBe("node make.mjs && blogdawg build --root blog --out dist");
  expect(scripts["blog:old"]).toBe("blogdawg check --root blog");
  expect(readFileSync(join(root, "public/robots.txt"), "utf8")).toContain("Sitemap: https://harbor.test/blog/sitemap.xml");
  expect(readFileSync(join(root, "dist/index.html"), "utf8")).toBe("<h1>app</h1>");
  expect(existsSync(join(root, "dist/blog/index.html"))).toBe(true);
  expect(readFileSync(join(root, "blog/.gitignore"), "utf8")).toBe(".blogdawg/\n");
  expect(JSON.parse(readFileSync(join(root, "blog/blog.config.json"), "utf8"))).toMatchObject({ siteName: "Harbor App", origin: "https://harbor.test", basePath: "/blog" });

  const again = spawnSync(process.execPath, [CLI, "add", root, "--install", "skip", "--json"], { encoding: "utf8", env });
  expect(again.status, again.stdout).toBe(0);
  expect(JSON.parse(again.stdout).data.changes.filter((change: { action: string }) => change.action !== "keep")).toEqual([]);
  expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts.build).toBe(scripts.build);
}, 120_000);

it("refuses to guess when the output folder is unknown", () => {
  const root = project({ "index.html": "<h1>site</h1>" });
  const run = spawnSync(process.execPath, [CLI, "add", root, "--origin", "https://x.test", "--json"], { encoding: "utf8" });
  expect(run.status).toBe(2);
  expect(JSON.parse(run.stdout).errors[0].message).toContain("--out");
});

it("keeps the built CLI executable for npm link and global installs", () => {
  expect(statSync(CLI).mode & 0o111).not.toBe(0);
});

it("does not add a second blog build when the host builds the blog through its own script", () => {
  const root = project({ "package.json": pkg({ devDependencies: { vite: "^8" }, scripts: { "web:build": "vite build web && node scripts/build-blog.mjs --out web/dist" } }), "blog/blog.config.json": JSON.stringify({ siteName: "Own", description: "Own pipeline", origin: "https://own.test", basePath: "/blog" }) });
  const run = spawnSync(process.execPath, [CLI, "add", root, "--install", "skip", "--json"], { encoding: "utf8" });
  expect(run.status, run.stdout).toBe(0);
  const scripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts;
  expect(scripts["blog:build"]).toBeUndefined();
  expect(scripts["web:build"]).toBe("vite build web && node scripts/build-blog.mjs --out web/dist");
  expect(scripts["blog:check"]).toBe("blogdawg check --root blog");
});

it("keeps Eleventy from publishing the blog's drafts and source files", () => {
  const root = project({ "package.json": pkg({ devDependencies: { "@11ty/eleventy": "^3" }, scripts: { build: "eleventy" } }), ".eleventyignore": "drafts/\n" });
  const run = () => spawnSync(process.execPath, [CLI, "add", root, "--origin", "https://demo.test", "--install", "skip"], { encoding: "utf8" });
  expect(run().status).toBe(0);
  expect(readFileSync(join(root, ".eleventyignore"), "utf8")).toBe("drafts/\nblog/\n");
  expect(run().status).toBe(0);
  expect(readFileSync(join(root, ".eleventyignore"), "utf8")).toBe("drafts/\nblog/\n");
});

it("warns a Jekyll site to exclude the blog source folder", () => {
  const root = project({ "_config.yml": "title: x\n", "Gemfile": "gem 'jekyll'\n" });
  const run = spawnSync(process.execPath, [CLI, "add", root, "--origin", "https://demo.test", "--dry-run", "--json"], { encoding: "utf8" });
  expect((JSON.parse(run.stdout) as { warnings: string[] }).warnings.join("\n")).toContain("exclude: [blog]");
});
