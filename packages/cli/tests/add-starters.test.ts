// Small copies of what `sv create` and `create-next-app` generate.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { detectHost } from "../src/core/host.js";

const CLI = new URL("../dist/cli.js", import.meta.url).pathname;
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-starter-"));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function add(root: string, ...extra: string[]) {
  const run = spawnSync(process.execPath, [CLI, "add", root, "--origin", "https://demo.test", "--install", "skip", "--json", ...extra], { encoding: "utf8" });
  return { status: run.status, result: JSON.parse(run.stdout) as { errors: { code: string; message: string }[]; data: { host: { outDir: string } } } };
}

const sveltePkg = JSON.stringify({ scripts: { build: "vite build" }, devDependencies: { "@sveltejs/kit": "^3", vite: "^8" } });
const viteConfig = (adapter: string, call = "adapter()", more = "") => `import adapter from '@sveltejs/${adapter}';
import { sveltekit } from '@sveltejs/kit/vite';
export default { plugins: [${more}sveltekit({ adapter: ${call} })] };
`;

it("reads the SvelteKit adapter from vite.config", () => {
  const root = project({ "package.json": sveltePkg, "vite.config.ts": viteConfig("adapter-static") });
  const { status, result } = add(root, "--dry-run");
  expect(status).toBe(0);
  expect(result.data.host.outDir).toBe("build");
  const custom = project({ "package.json": sveltePkg, "vite.config.ts": viteConfig("adapter-static", "adapter({ pages: 'site' })", "other({ pages: 'src/pages' }), ") });
  expect(detectHost(custom).outDir).toBe("site");
  const unrelated = project({ "package.json": sveltePkg, "vite.config.ts": viteConfig("adapter-static", "adapter()", "other({ pages: 'src/pages' }), ") });
  expect(detectHost(unrelated).outDir).toBe("build");
});

it("asks for --out when the SvelteKit output folder is not written in the adapter call", () => {
  for (const call of ["adapter(out)", "adapter({ pages: out })", "adapter({ pages })"]) {
    const root = project({ "package.json": sveltePkg, "vite.config.ts": `const out = 'site', pages = out;\n${viteConfig("adapter-static", call)}` });
    expect(detectHost(root).outDir, call).toBe(null);
    expect(add(root, "--dry-run").result.errors[0]!.message).toContain("Pass --out <folder>");
  }
});

it("still reads the SvelteKit adapter from svelte.config", () => {
  const root = project({
    "package.json": sveltePkg,
    "svelte.config.js": "import adapter from '@sveltejs/adapter-static';\nexport default { kit: { adapter: adapter({ pages: 'docs' }) } };\n",
    "vite.config.ts": "import { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit()] };\n",
  });
  expect(detectHost(root)).toMatchObject({ outDir: "docs", unsupported: null });
});

it("refuses a SvelteKit server adapter, even beside a stale or commented-out static one", () => {
  const auto = project({ "package.json": sveltePkg, "vite.config.ts": `// import adapter from '@sveltejs/adapter-static';\n${viteConfig("adapter-auto")}` });
  expect(detectHost(auto).unsupported).toContain("adapter-static");
  const stale = project({ "package.json": sveltePkg, "vite.config.ts": viteConfig("adapter-node"), "svelte.config.js": "import adapter from '@sveltejs/adapter-static';\n" });
  expect(detectHost(stale).unsupported).toContain("adapter-static");
});

const nextPkg = JSON.stringify({ scripts: { build: "next build" }, dependencies: { next: "16" } });
const nextConfig = (body: string) => `import type { NextConfig } from "next";
const nextConfig: NextConfig = {
${body}
  turbopack: { rules: { "*.css": { loaders: ["x"], as: "*.css" } } },
};
export default nextConfig;
`;
const starter = "  cacheComponents: true,\n  partialPrefetching: true,";

it("stops at the Next.js starter's cacheComponents with one message and writes nothing", () => {
  const root = project({ "package.json": nextPkg, "next.config.ts": nextConfig(starter) });
  const { status, result } = add(root);
  expect(status).toBe(1);
  expect(result.errors).toHaveLength(1);
  const message = result.errors[0]!.message;
  for (const part of ["next.config.ts", "cacheComponents: false", "remove partialPrefetching", 'add output: "export"']) expect(message).toContain(part);
  expect(message).toContain("--out");
  expect(readFileSync(join(root, "next.config.ts"), "utf8")).toBe(nextConfig(starter));
  expect(readFileSync(join(root, "package.json"), "utf8")).toBe(nextPkg);
  expect(existsSync(join(root, "blog"))).toBe(false);
});

it("stops on a static export with cacheComponents, and --out says the setting is off in this build", () => {
  const root = project({ "package.json": nextPkg, "next.config.ts": nextConfig(`  output: "export",\n${starter}`) });
  const { status, result } = add(root);
  expect(status).toBe(1);
  expect(result.errors[0]!.message).not.toContain('add output: "export"');
  const either = project({ "package.json": nextPkg, "next.config.ts": nextConfig('  ...(process.env.STATIC === "1" ? { output: "export" } : { cacheComponents: true }),') });
  expect(detectHost(either).blocked).toContain("--out");
  expect(detectHost(either, { out: "out" })).toMatchObject({ outDir: "out", blocked: null, unsupported: null });
});

it("does not take a slash in a regular expression for the start of a comment", () => {
  for (const strip of [String.raw`.replace(/\/*$/, "")`, String.raw`.replace(/^https?:\/\//, "")`]) {
    const next = project({ "package.json": nextPkg, "next.config.ts": nextConfig(`  basePath: (process.env.BASE ?? "")${strip},\n  output: "export", distDir: "site",\n  /* more options */`) });
    expect(detectHost(next), strip).toMatchObject({ outDir: "site", unsupported: null });
    const svelte = project({ "package.json": sveltePkg, "svelte.config.js": `import adapter from '@sveltejs/adapter-static';\nexport default { kit: { paths: { base: (process.env.BASE ?? "")${strip} }, adapter: adapter({ pages: "site" }), /* links */ } };\n` });
    expect(detectHost(svelte), strip).toMatchObject({ outDir: "site", unsupported: null });
  }
});

it("ignores a commented-out output folder in vite.config", () => {
  const root = project({ "package.json": JSON.stringify({ scripts: { build: "vite build" }, devDependencies: { vite: "8" } }), "vite.config.ts": "export default {\n  // build: { outDir: 'old' },\n  build: { /* outDir: 'older', */ outDir: 'site' },\n};\n" });
  expect(detectHost(root).outDir).toBe("site");
});

it("accepts the fixed Next.js config and ignores a commented-out cacheComponents", () => {
  const root = project({ "package.json": nextPkg, "next.config.ts": nextConfig('  output: "export",\n  cacheComponents: false,\n  // cacheComponents: true,') });
  expect(detectHost(root)).toMatchObject({ outDir: "out", blocked: null, unsupported: null });
  const server = project({ "package.json": nextPkg, "next.config.ts": nextConfig(starter) });
  expect(detectHost(server, { out: "public" })).toMatchObject({ outDir: "public", blocked: null });
});
