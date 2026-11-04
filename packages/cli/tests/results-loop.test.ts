import { spawn } from "node:child_process";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { normalizeUrl } from "../src/core/citations.js";

const CLI = new URL("../dist/cli.js", import.meta.url).pathname;
const roots: string[] = [];
let server: Server, base = "";
const seen: { path: string; body: string; headers: IncomingMessage["headers"] }[] = [];
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
let indexNowKey = "";
const submittedSitemaps: string[] = [];

function reply(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "Content-Type": typeof body === "string" ? "text/plain" : "application/json", ...headers });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function route(req: IncomingMessage, res: ServerResponse, body: string): void {
  const path = req.url ?? "";
  if (path === "/v1/responses") return reply(res, 200, { output: [
    { type: "web_search_call", action: { sources: [{ url: "https://harbor.test/blog/first-post/" }, { url: "https://rival.test/guide" }] } },
    { type: "message", content: [{ type: "output_text", text: "Harbor Notes explains it well.", annotations: [{ type: "url_citation", url: "https://www.harbor.test/blog/first-post/?utm_source=openai" }, { type: "url_citation", url: "https://rival.test/guide" }] }] },
  ], usage: { input_tokens: 10, output_tokens: 5 } });
  if (path === "/v1/agent") return reply(res, 200, { status: "completed", output: [
    { type: "search_results", results: [{ id: 1, url: "https://rival.test/guide" }, { id: 2, url: "https://harbor.test/pricing" }] },
    { type: "message", content: [{ type: "output_text", text: "Use the rival guide [web:1]." }] },
  ], usage: { cost: { total_cost: 0.002 } } });
  if (path.startsWith("/gemini/models/")) return reply(res, 200, { candidates: [{ content: { parts: [{ text: "Grounded answer." }] }, groundingMetadata: {
    groundingChunks: [{ web: { uri: `${base}/grounding-api-redirect/abc`, title: "harbor.test" } }, { web: { uri: `${base}/grounding-api-redirect/broken`, title: "rival.test" } }],
    groundingSupports: [{ segment: { text: "Grounded" }, groundingChunkIndices: [0, 1] }],
  } }] });
  if (path === "/openrouter/chat/completions") return reply(res, 200, { choices: [{ message: { content: "Grounded via OpenRouter.", annotations: [
    { type: "url_citation", url_citation: { url: `${base}/grounding-api-redirect/abc`, title: "harbor.test" } },
    { type: "url_citation", url_citation: { url: `${base}/grounding-api-redirect/broken`, title: "rival.test" } },
  ] } }], usage: { prompt_tokens: 20, completion_tokens: 30, cost: 0.09 }, model: JSON.parse(body).model });
  if (path === "/grounding-api-redirect/abc") return reply(res, 302, "", { Location: "https://harbor.test/blog/first-post/" });
  if (path === "/grounding-api-redirect/broken") return reply(res, 500, "");
  if (path === `/blog/${indexNowKey}.txt`) return reply(res, 200, indexNowKey);
  if (path === "/blog/sitemap.xml") return reply(res, 200, `<?xml version="1.0"?><sitemapindex><sitemap><loc>https://harbor.test/blog/sitemap-posts.xml</loc></sitemap></sitemapindex>`);
  if (path === "/blog/sitemap-posts.xml") return reply(res, 200, `<urlset><url><loc>https://harbor.test/blog/</loc><lastmod>2026-11-01</lastmod></url><url><loc>https://harbor.test/blog/first-post/</loc><lastmod>2026-11-02</lastmod></url><url><loc>https://harbor.test/pricing</loc></url></urlset>`);
  if (path === "/indexnow") return reply(res, 200, "");
  if (path === "/token") {
    const assertion = new URLSearchParams(body).get("assertion") ?? "";
    const [header, claims, signature] = assertion.split(".");
    const valid = createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(publicKey, Buffer.from(signature ?? "", "base64url"));
    const scope = JSON.parse(Buffer.from(claims ?? "", "base64url").toString()).scope;
    return valid && /\/auth\/webmasters(\.readonly)?$/.test(scope) ? reply(res, 200, { access_token: "test-token" }) : reply(res, 401, { error: "invalid_grant" });
  }
  if (path === "/gsc/sites") return reply(res, 200, { siteEntry: [{ siteUrl: "sc-domain:harbor.test", permissionLevel: "siteOwner" }] });
  if (path === "/gsc/sites/sc-domain%3Aharbor.test/sitemaps") return reply(res, 200, submittedSitemaps.length ? { sitemap: submittedSitemaps.map(item => ({ path: item, lastSubmitted: "2026-11-03T00:00:00Z", isPending: true })) } : {});
  if (path.startsWith("/gsc/sites/sc-domain%3Aharbor.test/sitemaps/") && req.method === "PUT") { submittedSitemaps.push(decodeURIComponent(path.split("/sitemaps/")[1]!)); return reply(res, 200, ""); }
  if (path === "/inspect/urlInspection/index:inspect") return reply(res, 200, { inspectionResult: { indexStatusResult: { verdict: "NEUTRAL", coverageState: JSON.parse(body).inspectionUrl.includes("/blog") ? "URL is unknown to Google" : "Submitted and indexed" } } });
  if (path.startsWith("/gsc/sites/sc-domain%3Aharbor.test/searchAnalytics/query")) {
    const query = JSON.parse(body) as { startDate: string; dimensions?: string[] };
    if (!query.dimensions) return reply(res, 200, { rows: [{ keys: [], clicks: 1, impressions: 33, ctr: 0.03, position: 9 }] });
    if (query.startDate >= "2027-01-01") return reply(res, 200, {});
    const current = query.startDate >= "2026-10-01";
    const page = "https://harbor.test/blog/first-post/";
    return reply(res, 200, { rows: query.dimensions.length === 1
      ? [{ keys: [page], clicks: current ? 4 : 9, impressions: current ? 400 : 380, ctr: current ? 0.01 : 9 / 380, position: 6.2 }]
      : [{ keys: ["harbor guide, explained", page], clicks: 2, impressions: 120, ctr: 2 / 120, position: 5.1 }] });
  }
  reply(res, 404, { error: { message: `no route ${path}` } });
}

beforeAll(async () => {
  server = createServer((req, res) => { let body = ""; req.on("data", chunk => { body += chunk; }); req.on("end", () => { seen.push({ path: req.url ?? "", body, headers: req.headers }); route(req, res, body); }); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", () => done()));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});
afterAll(() => { server.close(); for (const root of roots) rmSync(root, { recursive: true, force: true }); });

function run(args: string[], env: Record<string, string> = {}): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise(done => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, OPENAI_API_KEY: "", PERPLEXITY_API_KEY: "", GEMINI_API_KEY: "", OPENROUTER_API_KEY: "", GOOGLE_CLOUD_QUOTA_PROJECT: "", ...env } });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("close", status => done({ status, stdout, stderr }));
  });
}

async function blog(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "blogdawg-results-")); roots.push(dir);
  const root = join(dir, "blog");
  expect((await run(["init", root, "--site", "Harbor Notes", "--origin", "https://harbor.test"])).status).toBe(0);
  writeFileSync(join(root, "content/posts/first-post.md"), "---\ntitle: First post\ndescription: A first post.\ndate: 2026-10-01\nauthor: team\nhubs: category/guides\n---\n\nBody.\n");
  return root;
}

const engines = () => ({ OPENAI_API_KEY: "o", PERPLEXITY_API_KEY: "p", GEMINI_API_KEY: "g", BLOGDAWG_OPENAI_BASE: `${base}/v1`, BLOGDAWG_PERPLEXITY_BASE: base, BLOGDAWG_GEMINI_BASE: `${base}/gemini` });

it("normalizes cited URLs for matching", () => {
  expect(normalizeUrl("https://WWW.Harbor.test/blog/post/?utm_source=openai&id=2#top")).toBe("https://harbor.test/blog/post?id=2");
  expect(normalizeUrl("mailto:x@y.z")).toBeNull();
});

it("checks citations on all three engines, saves the run and compares the next one", async () => {
  const root = await blog(), queries = join(root, "..", "queries.txt");
  writeFileSync(queries, "# targets\nbest harbor guide\tfirst-post\n");
  const first = await run(["citations", "check", "--root", root, "--queries", queries, "--json"], engines());
  expect(first.status, first.stdout + first.stderr).toBe(0);
  const data = JSON.parse(first.stdout).data;
  const by = Object.fromEntries(data.checks.map((check: { engine: string }) => [check.engine, check]));
  expect(by.openai).toMatchObject({ blogCited: ["https://harbor.test/blog/first-post"], expectedCited: true, mentioned: true, firstOursRank: 1, citedDomains: ["rival.test"], consultedOurs: true });
  expect(by.perplexity).toMatchObject({ blogCited: [], siteCited: [], citedDomains: ["rival.test"], consultedOurs: true, costUsd: 0.002 });
  expect(by.gemini.blogCited).toEqual(["https://harbor.test/blog/first-post"]);
  expect(by.gemini.citedDomains).toEqual(["rival.test"]);
  expect(data.summary).toMatchObject({ checks: 3, blogCited: 2, readNotCited: 1 });
  expect(data.summary.opportunities).toEqual([{ query: "best harbor guide", engine: "perplexity", citedInstead: ["rival.test"] }]);
  expect(existsSync(data.saved)).toBe(true);
  expect(first.stdout).not.toContain("\"o\"");
  const second = await run(["citations", "check", "--root", root, "--queries", queries, "--engines", "perplexity", "--json"], engines());
  expect(JSON.parse(second.stdout).data.comparison).toMatchObject({ gained: [], lost: [] });
  expect(readdirSync(join(root, ".blogdawg/results")).filter(name => name.startsWith("citations-"))).toHaveLength(2);
}, 60_000);

it("asks for a key or questions instead of guessing", async () => {
  const root = await blog();
  const none = await run(["citations", "check", "--root", root, "--from-posts", "--json"]);
  expect(none.status).toBe(2);
  expect(JSON.parse(none.stdout).errors[0].message).toContain("OPENAI_API_KEY");
  const empty = await run(["citations", "check", "--root", root, "--json"], engines());
  expect(JSON.parse(empty.stdout).errors[0].message).toContain("strategy.json");
}, 30_000);

it("submits only changed blog URLs to IndexNow once the key file is live", async () => {
  const root = await blog();
  const init = JSON.parse((await run(["indexnow", "init", "--root", root, "--json"])).stdout).data;
  indexNowKey = init.key;
  expect(readFileSync(join(root, "static", `${init.key}.txt`), "utf8")).toBe(init.key);
  expect(init.keyLocation).toBe(`https://harbor.test/blog/${init.key}.txt`);
  const env = { BLOGDAWG_FETCH_ORIGIN: base, BLOGDAWG_INDEXNOW_ENDPOINT: `${base}/indexnow` };
  const first = await run(["indexnow", "submit", "--root", root, "--json"], env);
  expect(first.status, first.stdout).toBe(0);
  const sent = JSON.parse(seen.filter(item => item.path === "/indexnow").at(-1)!.body);
  expect(sent).toEqual({ host: "harbor.test", key: init.key, keyLocation: init.keyLocation, urlList: ["https://harbor.test/blog/", "https://harbor.test/blog/first-post/"] });
  const again = JSON.parse((await run(["indexnow", "submit", "--root", root, "--json"], env)).stdout).data;
  expect(again.changed).toEqual([]);
  indexNowKey = "missing";
  const notLive = await run(["indexnow", "submit", "--root", root, "--json"], env);
  expect(notLive.status).toBe(1);
  expect(JSON.parse(notLive.stdout).errors[0].code).toBe("KEY-NOT-LIVE");
}, 60_000);

it("pulls Search Console data with a signed service-account token and reviews it", async () => {
  const root = await blog(), key = join(root, "..", "sa.json");
  writeFileSync(key, JSON.stringify({ type: "service_account", client_email: "blog@test.iam", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
  const env = { BLOGDAWG_GOOGLE_TOKEN_URL: `${base}/token`, BLOGDAWG_GSC_BASE: `${base}/gsc` };
  const pulled = await run(["search-console", "pull", "--root", root, "--credentials", key, "--days", "14", "--end", "2026-10-14", "--json"], env);
  expect(pulled.status, pulled.stdout + pulled.stderr).toBe(0);
  const data = JSON.parse(pulled.stdout).data;
  expect(data.property).toBe("sc-domain:harbor.test");
  expect(data.windows).toEqual({ current: { start: "2026-10-01", end: "2026-10-14" }, previous: { start: "2026-09-17", end: "2026-09-30" } });
  expect(readFileSync(data.files["current-queries"], "utf8")).toContain("\"harbor guide, explained\",https://harbor.test/blog/first-post/,2,120,1.67%,5.10");
  expect(data.pages.recommendations.find((item: { kind: string }) => item.kind === "click-decline-review")).toMatchObject({ page: "https://harbor.test/blog/first-post/", observed: { clicks: 4, impressions: 400 } });
  const query = seen.find(item => item.path.includes("searchAnalytics"))!;
  expect(query.headers.authorization).toBe("Bearer test-token");
  expect(JSON.parse(query.body).dimensionFilterGroups[0].filters[0]).toMatchObject({ dimension: "page", operator: "includingRegex" });
  expect(pulled.stdout).not.toContain("PRIVATE KEY");
}, 60_000);

it("joins the latest pull and citation run into review actions", async () => {
  const root = await blog(), key = join(root, "..", "sa.json"), queries = join(root, "..", "queries.txt");
  writeFileSync(key, JSON.stringify({ type: "service_account", client_email: "blog@test.iam", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
  writeFileSync(queries, "best harbor guide\tfirst-post\nfirst post checklist\n");
  expect((await run(["search-console", "pull", "--root", root, "--credentials", key, "--days", "14", "--end", "2026-10-14"], { BLOGDAWG_GOOGLE_TOKEN_URL: `${base}/token`, BLOGDAWG_GSC_BASE: `${base}/gsc` })).status).toBe(0);
  expect((await run(["citations", "check", "--root", root, "--queries", queries, "--engines", "perplexity"], engines())).status).toBe(0);
  const result = await run(["results", "--root", root, "--json"]);
  expect(result.status, result.stdout).toBe(0);
  const data = JSON.parse(result.stdout).data;
  const kinds = (kind: string) => data.actions.filter((action: { kind: string }) => action.kind === kind);
  expect(kinds("recover")[0]).toMatchObject({ target: "https://harbor.test/blog/first-post/" });
  expect(kinds("write").map((action: { action: string }) => action.action)).toEqual([
    expect.stringContaining("Strengthen first-post"),
    expect.stringContaining("Closest post: first-post"),
  ]);
  expect(data.pages[0]).toMatchObject({ slug: "first-post", search: { clicks: 4, impressions: 400, previousClicks: 9 } });
  expect(data.sources.searchConsole.property).toBe("sc-domain:harbor.test");
}, 60_000);

it("routes Gemini through OpenRouter native search when its key is set", async () => {
  const root = await blog(), queries = join(root, "..", "queries.txt");
  writeFileSync(queries, "best harbor guide\tfirst-post\n");
  const env = { OPENROUTER_API_KEY: "r", BLOGDAWG_OPENROUTER_BASE: `${base}/openrouter` };
  const result = await run(["citations", "check", "--root", root, "--queries", queries, "--engines", "gemini", "--json"], env);
  expect(result.status, result.stdout).toBe(0);
  const check = JSON.parse(result.stdout).data.checks[0];
  expect(check).toMatchObject({ engine: "gemini", model: "google/gemini-3.5-flash", blogCited: ["https://harbor.test/blog/first-post"], citedDomains: ["rival.test"], costUsd: 0.09, expectedCited: true });
  const sent = JSON.parse(seen.filter(item => item.path === "/openrouter/chat/completions").at(-1)!.body);
  expect(sent.tools).toEqual([{ type: "openrouter:web_search", parameters: { engine: "native" } }]);
  expect(seen.filter(item => item.path.startsWith("/gemini/")).length).toBe(1);
}, 30_000);

it("inspects index status, submits the blog sitemap and reports empty windows", async () => {
  const root = await blog(), key = join(root, "..", "sa.json");
  writeFileSync(key, JSON.stringify({ type: "service_account", client_email: "blog@test.iam", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
  const env = { BLOGDAWG_GOOGLE_TOKEN_URL: `${base}/token`, BLOGDAWG_GSC_BASE: `${base}/gsc`, BLOGDAWG_GSC_INSPECT_BASE: `${base}/inspect` };
  const inspected = JSON.parse((await run(["search-console", "inspect", "--root", root, "--credentials", key, "--json"], env)).stdout);
  expect(inspected.data.inspected.map((item: { url: string }) => item.url)).toEqual(["https://harbor.test/blog/", "https://harbor.test/blog/first-post/"]);
  expect(inspected.data.unknownToGoogle).toBe(2);
  const before = JSON.parse((await run(["search-console", "sitemaps", "--root", root, "--credentials", key, "--json"], env)).stdout);
  expect(before.data.blogSitemap).toBeNull();
  const after = JSON.parse((await run(["search-console", "sitemaps", "--root", root, "--credentials", key, "--submit", "--json"], env)).stdout);
  expect(after.data.blogSitemap).toMatchObject({ path: "https://harbor.test/blog/sitemap.xml", isPending: true });
  const empty = await run(["search-console", "pull", "--root", root, "--credentials", key, "--end", "2027-02-01", "--quota-project", "qp-1", "--json"], env);
  expect(empty.status, empty.stdout).toBe(0);
  const data = JSON.parse(empty.stdout).data;
  expect(data).toMatchObject({ site: { clicks: 1, impressions: 33 }, pages: null });
  expect(JSON.parse(empty.stdout).warnings.join(" ")).toContain("No blog page had a Google impression");
  expect(JSON.parse(readFileSync(join(data.files["current-pages"], "..", "pull.json"), "utf8")).rows).toEqual([]);
  expect(seen.filter(item => item.path.includes("searchAnalytics")).at(-1)!.headers["x-goog-user-project"]).toBe("qp-1");
}, 60_000);
