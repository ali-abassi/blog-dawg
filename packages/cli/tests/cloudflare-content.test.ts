import { afterEach, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { runCloudflare } from "../src/commands/cloudflare.js";
import { parseArgs } from "../src/commands/shared.js";
import { contentProtection } from "../src/core/cloudflare-content.js";
import { planCloudflare, writeCloudflare } from "../src/core/cloudflare.js";
import { loadSite } from "../src/core/site.js";

const roots: string[] = [];
const options = { requestsPerMinute: 10, bulkPerMinute: 2 };
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-content-")); roots.push(root);
  cpSync(resolve("tests/fixtures/site"), root, { recursive: true });
  const out = join(root, "site");
  mkdirSync(join(out, "blog/alpha"), { recursive: true });
  mkdirSync(join(out, "blog/downloads"), { recursive: true });
  writeFileSync(join(out, "blog/index.html"), "Blog homepage");
  writeFileSync(join(out, "blog/alpha/index.html"), '<link rel="canonical" href="https://fixture.test/blog/alpha/">');
  writeFileSync(join(out, "blog/downloads/alpha.pdf"), "%PDF-1.4");
  writeFileSync(join(out, "blog/search.json"), "[]");
  return { root, out };
}
function plan(root: string, out: string, config?: string) {
  return planCloudflare(root, out, "example-blog", config, false, "free", options);
}
function directories(root: string, search: "off" | "client", searchProvider?: "json" | "pagefind") {
  const file = join(root, "blog.config.json"), config = JSON.parse(readFileSync(file, "utf8"));
  config.families = [{ name: "dentists", urlPattern: "dentists/{slug}", template: "family-directory.html", titleCompose: "{title}", descriptionCompose: "{description}", minimums: { minWords: 80, minExamples: 0, uniqueDataRatio: 0 } }];
  config.directories = [{ family: "dentists", search, ...(searchProvider ? { searchProvider } : {}), title: "Dentists", description: "A researched collection of local services.", categories: [], pageSize: 12 }];
  writeFileSync(file, JSON.stringify(config));
}
function invoke(root: string, out: string, extra: string[]) {
  const args = parseArgs(["init", "--root", root, "--out", out, "--name", "example-blog", ...extra]);
  return runCloudflare(args.positional, args.flags, true);
}
async function handler(root: string) {
  const source = contentProtection(loadSite(root).config, "example-blog", join(root, "wrangler.jsonc"), options).content;
  // Import the actual generated module. These mocked bindings do not establish provider behavior.
  const url = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
  return (await import(/* @vite-ignore */ url)).default as { fetch: (request: Request, env: unknown) => Promise<Response> };
}
function harness(overrides: { content?: number; bulk?: number; throws?: "content" | "bulk" } = {}) {
  const calls: { content: string[]; bulk: string[]; assets: Request[] } = { content: [], bulk: [], assets: [] };
  const counters = { content: new Map<string, number>(), bulk: new Map<string, number>() };
  const limiter = (kind: "content" | "bulk", max: number) => ({ limit: async ({ key }: { key: string }) => {
    calls[kind].push(key);
    if (overrides.throws === kind) throw new Error("binding unavailable");
    const n = (counters[kind].get(key) ?? 0) + 1; counters[kind].set(key, n);
    return { success: n <= max };
  } });
  const env = {
    CONTENT_READS: limiter("content", overrides.content ?? 10), BULK_READS: limiter("bulk", overrides.bulk ?? 2),
    ASSETS: { fetch: async (request: Request) => { calls.assets.push(request); return new Response("missing", { status: 404, headers: { "x-original": "kept", "cache-control": "public, max-age=100" } }); } },
  };
  return { calls, env };
}
function request(path: string, init: RequestInit = {}, verified = false) {
  const headers = new Headers(init.headers); if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", "192.0.2.1");
  const req = new Request(`https://fixture.test${path}`, { ...init, headers });
  if (verified) Object.assign(req, { cf: { botManagement: { verifiedBot: true } } });
  return req;
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it("keeps the default assets-only configuration and generates an owned Worker relative to a nested config", () => {
  const { root, out } = fixture();
  const plain = planCloudflare(root, out, "example-blog");
  const plainConfig = JSON.parse(plain.files.find(file => file.path === plain.config)!.content);
  expect(plainConfig).not.toHaveProperty("main"); expect(plainConfig.assets).not.toHaveProperty("run_worker_first");
  const config = join(root, "deploy/wrangler.jsonc"), prepared = plan(root, out, config);
  const cfg = JSON.parse(prepared.files.find(file => file.path === config)!.content);
  expect(cfg.assets).toMatchObject({ binding: "ASSETS", run_worker_first: true });
  expect(resolve(dirname(config), cfg.assets.directory)).toBe(out);
  const worker = resolve(dirname(config), cfg.main);
  expect(prepared.files.some(file => file.path === worker)).toBe(true);
  expect(cfg.ratelimits).toEqual(expect.arrayContaining([expect.objectContaining({ name: "CONTENT_READS", simple: { limit: 10, period: 60 } }), expect.objectContaining({ name: "BULK_READS", simple: { limit: 2, period: 60 } })]));
  expect(existsSync(worker)).toBe(false);
  writeCloudflare(prepared);
  expect(JSON.parse(readFileSync(prepared.state, "utf8")).files).toEqual(expect.arrayContaining([expect.objectContaining({ path: worker, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) })]));
  expect(plan(root, out, config).files.every(file => file.content === file.previous)).toBe(true);
  expect(() => planCloudflare(root, out, "example-blog", config)).toThrow(/protect-content/i);
});

it("preflights unowned and edited Workers even for CLI dry runs", () => {
  const { root, out } = fixture(), worker = join(root, "wrangler.content-worker.mjs");
  writeFileSync(worker, "owner's existing worker");
  expect(() => invoke(root, out, ["--protect-content", "--dry-run"])).toThrow(/unrelated or edited/i);
  expect(existsSync(join(root, "wrangler.jsonc"))).toBe(false);
  rmSync(worker); writeCloudflare(plan(root, out)); writeFileSync(worker, "owner edited worker");
  expect(() => invoke(root, out, ["--protect-content", "--dry-run"])).toThrow(/unrelated or edited/i);
  expect(readFileSync(worker, "utf8")).toBe("owner edited worker");
});

it("requires Pagefind or search off and refuses a stale directory dump in global search", () => {
  const { root, out } = fixture(); directories(root, "client", "json");
  expect(() => plan(root, out)).toThrow(/segmented search or search off/i);
  directories(root, "client", "pagefind");
  writeFileSync(join(out, "blog/search.json"), JSON.stringify([{ url: "https://fixture.test/blog/%64entists/clinic/" }]));
  expect(() => plan(root, out)).toThrow(/still exposes directory/i);
  writeFileSync(join(out, "blog/search.json"), "[]"); expect(plan(root, out).contentProtection).toBeTruthy();
  directories(root, "off"); expect(plan(root, out).contentProtection).toBeTruthy();
});

it("rejects malformed global-search URLs and directory root aliases", () => {
  const { root, out } = fixture(); directories(root, "client", "pagefind");
  for (const rows of [[{}], [{ url: "/blog/dentists" }]]) {
    writeFileSync(join(out, "blog/search.json"), JSON.stringify(rows));
    expect(() => plan(root, out)).toThrow(/search.json/i);
  }
});

it("accepts a valid global search index larger than the configuration-file size limit", () => {
  const { root, out } = fixture();
  writeFileSync(join(out, "blog/search.json"), JSON.stringify([{ url: "/blog/alpha/", description: "x".repeat(2 * 1024 * 1024) }]));
  expect(plan(root, out).contentProtection).toBeTruthy();
});

it("counts normal and aliased paths, queries, methods and caching headers against one IP budget, regardless of spoofed bot headers", async () => {
  const { root } = fixture(), worker = await handler(root), { calls, env } = harness({ content: 4 });
  const cases = [
    request("/blog/alpha/?a=1", { headers: { "user-agent": "Googlebot", "cf-verified-bot": "true" } }),
    request("/blog/%61lpha/?a=2", { method: "HEAD", headers: { "user-agent": "GPTBot", "x-forwarded-for": "198.51.100.2" } }),
    request("/blog/alpha/", { headers: { range: "bytes=0-20" } }),
    request("/blog/alpha/?a=3", { headers: { "if-none-match": '"cached"' } }),
    request("/blog/elsewhere/"),
  ];
  const responses: Response[] = [];
  for (const req of cases) responses.push(await worker.fetch(req, env));
  expect(responses.map(r => r.status)).toEqual([404, 404, 404, 404, 429]);
  expect(new Set(calls.content).size).toBe(1); expect(calls.assets).toHaveLength(4);
  expect(responses[4]!.headers.get("cache-control")).toBe("no-store"); expect(responses[4]!.headers.get("retry-after")).toBe("60");
  const other = request("/blog/alpha/", { headers: { "cf-connecting-ip": "192.0.2.2" } });
  expect((await worker.fetch(other, env)).status).toBe(404); expect(new Set(calls.content).size).toBe(2);
});

it("allows edge-verified bots through the ordinary budget but still bounds bulk requests", async () => {
  const { root } = fixture(), worker = await handler(root), { calls, env } = harness({ content: 0, bulk: 1 });
  expect((await worker.fetch(request("/blog/alpha/", {}, true), env)).status).toBe(404);
  expect((await worker.fetch(request("/blog/search.json?x=1", {}, true), env)).status).toBe(404);
  const blocked = await worker.fetch(request("/blog/%73earch.json?x=2", {}, true), env);
  expect(blocked.status).toBe(429); expect(blocked.headers.get("cache-control")).toBe("no-store");
  expect(calls.content).toHaveLength(0); expect(calls.bulk).toHaveLength(2); expect(new Set(calls.bulk).size).toBe(1); expect(calls.assets).toHaveLength(2);
});

it("fails closed when IP or rate-limit bindings are unavailable and preserves asset response status and headers", async () => {
  const { root } = fixture(), worker = await handler(root), unavailable = harness({ throws: "content" });
  const missing = new Request("https://fixture.test/blog/alpha/");
  expect((await worker.fetch(missing, unavailable.env)).status).toBe(503);
  const error = await worker.fetch(request("/blog/alpha/"), unavailable.env);
  expect(error.status).toBe(503); expect(error.headers.get("cache-control")).toBe("no-store"); expect(unavailable.calls.assets).toHaveLength(0);
  const bulkError = harness({ throws: "bulk" });
  expect((await worker.fetch(request("/blog/search.json"), bulkError.env)).status).toBe(503); expect(bulkError.calls.assets).toHaveLength(0);
  const normal = harness(); const response = await worker.fetch(request("/blog/missing/"), normal.env);
  expect(response.status).toBe(404); expect(response.headers.get("x-original")).toBe("kept"); expect(response.headers.get("cache-control")).toBe("public, max-age=100"); expect(await response.text()).toBe("missing");
});

it("denies private paths and nested encodings without exposing assets or relaxing existing security headers", async () => {
  const { root } = fixture(), worker = await handler(root), { calls, env } = harness();
  for (const path of ["/blog/.env", "/blog/%2eblogkit/leads.jsonl", "/wrangler.content-worker.mjs"]) expect((await worker.fetch(request(path), env)).status).toBe(404);
  expect((await worker.fetch(request("/blog/%252Eenv"), env)).status).toBe(400);
  expect(calls.assets).toHaveLength(0);
  const secured = { ...env, ASSETS: { fetch: async () => new Response("public", { headers: { "content-security-policy": "script-src 'none'", "referrer-policy": "no-referrer", "permissions-policy": "camera=()" } }) } };
  const response = await worker.fetch(request("/blog/alpha/"), secured);
  expect(response.headers.get("content-security-policy")).toContain("script-src 'none'");
  expect(response.headers.get("content-security-policy")).toContain("base-uri 'self'");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("permissions-policy")).toBe("camera=()");
  expect((await worker.fetch(request("/blog/alpha/", {}, true), { ...env, CONTENT_READS: undefined })).status).toBe(503);
});
