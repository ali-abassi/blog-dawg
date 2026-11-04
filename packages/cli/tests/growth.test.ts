import { afterEach, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Server } from "node:http";
import { createPreviewServer } from "../src/commands/serve.js";
import { parseArgs } from "../src/commands/shared.js";
import { runCampaign } from "../src/commands/campaign.js";
import { runOptin } from "../src/commands/optin.js";
import { runLeads } from "../src/commands/leads.js";
import { exportLeads, leadMetadata } from "../src/core/lead-server.js";
import { readGrowth, writeGrowth, renderCampaign, renderOptin, resolveCampaign, resolveOptin, safeGrowthUrl, growthIssues } from "../src/core/growth.js";
import { loadSite } from "../src/core/site.js";
const roots: string[] = [], servers: Server[] = [];
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-growth-")); roots.push(root);
  cpSync(resolve("tests/fixtures/site"), root, { recursive: true });
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist/index.html"), "<h1>preview</h1>");
  writeFileSync(join(root, "static/guide.pdf"), "%PDF-1.4 test resource");
  mkdirSync(join(root, "dist/blog"), { recursive: true });
  cpSync(join(root, "static/guide.pdf"), join(root, "dist/blog/guide.pdf"));
  return root;
}
function command(root: string, runner: typeof runCampaign | typeof runOptin | typeof runLeads, args: string[]) {
  const parsed = parseArgs([...args, "--root", root]); return runner(parsed.positional, parsed.flags, true);
}
function campaign(root: string, id = "guide", extra: string[] = []) {
  return command(root, runCampaign, ["set", id, "--title", "A useful guide", "--body", "Keep this checklist.", "--href", "/blog/guide.pdf", "--label", "Get the guide", "--slot", "after-intro", ...extra]);
}
function optin(root: string, extra: string[] = []) {
  return command(root, runOptin, ["set", "--title", "Get the checklist", "--body", "Practical steps for this article.", "--button", "Send me the guide", "--privacy", "/privacy/", "--endpoint", "/__blogdawg/leads", "--resource", "/blog/guide.pdf", ...extra]);
}
async function preview(root: string, enabled = true): Promise<string> {
  const server = createPreviewServer(root, join(root, "dist"), true, enabled); servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address(); if (!address || typeof address === "string") throw new Error("missing address");
  return `http://127.0.0.1:${address.port}`;
}
async function post(url: string, body = "email=reader%40example.com&post=alpha&consent=yes", headers: Record<string, string> = {}) {
  return fetch(`${url}/__blogdawg/leads`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", ...headers }, body });
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); })));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("central campaign management", () => {
  it("resolves post > category > site, with disabled specifics suppressing fallback", () => {
    const root = fixture(), post = loadSite(root).posts.find((item) => item.slug === "alpha")!;
    campaign(root); campaign(root, "news", ["--category", "category/news"]); campaign(root, "alpha", ["--post", "alpha"]);
    expect(resolveCampaign(readGrowth(root), post, "after-intro")?.id).toBe("alpha");
    command(root, runCampaign, ["disable", "alpha", "--post", "alpha", "--slot", "after-intro"]);
    expect(resolveCampaign(readGrowth(root), post, "after-intro")).toBeNull();
    const growth = readGrowth(root); growth.placements = growth.placements.filter((item) => item.scope !== "post"); writeGrowth(root, growth);
    expect(resolveCampaign(readGrowth(root), post, "after-intro")?.id).toBe("news");
    command(root, runCampaign, ["disable", "news", "--category", "category/news", "--slot", "after-intro"]);
    expect(resolveCampaign(readGrowth(root), post, "after-intro")).toBeNull();
  });
  it("updates shared copy for multiple article renders and removes disabled placements", () => {
    const root = fixture(), site = loadSite(root); campaign(root);
    command(root, runCampaign, ["set", "guide", "--title", "New central campaign <updated>"]);
    for (const post of site.posts) expect(renderCampaign(root, site.config, post, "after-intro")).toContain("New central campaign &lt;updated&gt;");
    expect(readGrowth(root).placements).toHaveLength(1);
    command(root, runCampaign, ["disable", "guide"]);
    for (const post of site.posts) expect(renderCampaign(root, site.config, post, "after-intro")).toBe("");
  });
  it("rejects unsafe URLs, malformed configuration, unknown properties, and missing assets", () => {
    for (const url of ["javascript:alert(1)", "//example.com", "/../secret", "/%2e%2e/secret", "/%252e%252e/secret", "https://user:pass@example.com", "/x\\y"]) expect(() => safeGrowthUrl(url)).toThrow();
    const root = fixture(); writeFileSync(join(root, "growth.json"), "{"); expect(() => readGrowth(root)).toThrow("cannot parse JSON");
    writeFileSync(join(root, "growth.json"), '{"version":1,"campaigns":[],"placements":[],"optins":[],"unexpected":true}'); expect(() => readGrowth(root)).toThrow("unknown");
    rmSync(join(root, "growth.json")); campaign(root, "guide", ["--image", "/blog/missing.png"]);
    expect(growthIssues(root, loadSite(root).config).map((item) => item.code)).toContain("growth-asset");
  });
});

describe("CLI opt-in forms", () => {
  it("renders accessible native validation, endpoint and consent without false subscription claims", () => {
    const root = fixture(), site = loadSite(root), post = site.posts.find((item) => item.slug === "alpha")!; optin(root);
    const html = renderOptin(root, site.config, post);
    expect(html).toContain('method="post" action="/__blogdawg/leads"'); expect(html).toContain('type="email"');
    expect(html).toContain('name="consent" value="yes" required'); expect(html).toContain('aria-describedby="bk-optin-alpha-status"'); expect(html).toContain("No email is sent");
    command(root, runOptin, ["disable", "--post", "alpha"]);
    expect(resolveOptin(readGrowth(root), post)).toBeNull(); expect(renderOptin(root, site.config, post)).toBe("");
    expect(readGrowth(root).optins.find((entry) => entry.scope === "site")?.enabled).toBe(true);
  });
  it("persists an actual consented local HTTP submission and deduplicates without printing email", async () => {
    const root = fixture(); optin(root); const url = await preview(root);
    const response = await post(url); expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, subscribed: false, emailSent: false, duplicate: false, resource: "/blog/guide.pdf" });
    const resource = await fetch(`${url}/blog/guide.pdf`); expect(resource.status).toBe(200); expect(await resource.text()).toBe("%PDF-1.4 test resource");
    const duplicate = await post(url); expect(await duplicate.json()).toMatchObject({ ok: true, duplicate: true });
    expect(readFileSync(join(root, ".blogdawg/leads.jsonl"), "utf8").trim().split("\n")).toHaveLength(1);
    expect(statSync(join(root, ".blogdawg/leads.jsonl")).mode & 0o777).toBe(0o600);
    expect(leadMetadata(root).count).toBe(1);
    expect(JSON.stringify(command(root, runLeads, ["list"]))).not.toContain("reader@example.com");
    const metadata = await fetch(`${url}/__blogdawg/leads`); expect(JSON.stringify(await metadata.json())).not.toContain("reader@example.com");
    const html = await post(url, "email=second%40example.com&post=alpha&consent=yes", { accept: "text/html" });
    expect(await html.text()).toContain('<a href="/blog/guide.pdf">Open your resource</a>');
  });
  it("never accepts a request without consent, malformed JSON, a known post or a live form", async () => {
    const root = fixture(); optin(root); const url = await preview(root);
    for (const body of ["email=reader%40example.com&post=alpha", "email=invalid&post=alpha&consent=yes", "email=reader%40example.com&post=missing&consent=yes", "email=reader%40example.com&post=alpha&consent=yes&consent=no"]) expect((await post(url, body)).status).toBe(400);
    expect((await post(url, "{", { "content-type": "application/json" })).status).toBe(400);
    command(root, runOptin, ["disable"]); expect((await post(url)).status).toBe(400);
    expect(leadMetadata(root).count).toBe(0); expect(existsSync(join(root, ".blogdawg/leads.jsonl"))).toBe(false);
  });
  it("does not collect a request when its promised local resource is missing", async () => {
    const root = fixture(); optin(root); rmSync(join(root, "static/guide.pdf"));
    const response = await post(await preview(root));
    expect(response.status).toBe(503); expect(await response.json()).toMatchObject({ ok: false });
    expect(existsSync(join(root, ".blogdawg/leads.jsonl"))).toBe(false);
  });
  it("refuses a promised resource absent from the actual served output, even when its source exists", async () => {
    const root = fixture(); optin(root); rmSync(join(root, "dist/blog/guide.pdf"));
    expect(existsSync(join(root, "static/guide.pdf"))).toBe(true);
    const url = await preview(root), response = await post(url);
    expect((await fetch(`${url}/blog/guide.pdf`)).status).toBe(404);
    expect(response.status).toBe(503); expect(await response.json()).toMatchObject({ ok: false });
    expect(existsSync(join(root, ".blogdawg/leads.jsonl"))).toBe(false);
  });
  it("refuses a served-resource symlink that escapes the actual output directory", async () => {
    const root = fixture(); optin(root); rmSync(join(root, "dist/blog/guide.pdf"));
    symlinkSync(join(root, "static/guide.pdf"), join(root, "dist/blog/guide.pdf"));
    const response = await post(await preview(root));
    expect(response.status).toBe(503); expect(await response.json()).toMatchObject({ ok: false });
    expect(existsSync(join(root, ".blogdawg/leads.jsonl"))).toBe(false);
  });
  it("requires explicit collection mode and refuses cross-site submissions", async () => {
    const root = fixture(); optin(root);
    expect((await post(await preview(root, false))).status).toBe(503);
    const url = await preview(root); expect((await post(url, undefined, { origin: "https://other.example" })).status).toBe(403);
    expect(existsSync(join(root, ".blogdawg/leads.jsonl"))).toBe(false);
  });
  it("does not claim success when storage is unavailable or configured for an external provider", async () => {
    const root = fixture(); optin(root); const url = await preview(root);
    mkdirSync(join(root, ".blogdawg"), { recursive: true }); mkdirSync(join(root, ".blogdawg/leads.jsonl"));
    const response = await post(url); expect(response.status).toBe(500); expect(await response.json()).toMatchObject({ ok: false });
    command(root, runOptin, ["set", "--endpoint", "https://provider.example/subscribe"]);
    expect((await post(url)).status).toBe(400);
  });
  it("exports only to an explicit private new file and blocks published and symlink destinations", async () => {
    const root = fixture(); optin(root); await post(await preview(root));
    mkdirSync(join(root, ".blogdawg/exports"), { recursive: true });
    const destination = join(root, ".blogdawg/exports/private-export.csv"); expect(exportLeads(root, destination)).toBe(1);
    expect(readFileSync(destination, "utf8")).toContain("reader@example.com"); expect(statSync(destination).mode & 0o777).toBe(0o600);
    expect(() => exportLeads(root, destination)).toThrow("already exists");
    expect(() => exportLeads(root, join(root, "static/leads.csv"))).toThrow("outside");
    mkdirSync(join(root, "dist-preview"));
    expect(() => exportLeads(root, join(root, "dist-preview/leads.csv"))).toThrow("outside");
    symlinkSync(join(root, "static"), join(root, "published-link")); expect(() => exportLeads(root, join(root, "published-link/leads.csv"))).toThrow(/symlink|outside/);
  });
  it("keeps malformed URLs and symlinked files out of preview assets", async () => {
    const root = fixture(), secret = join(root, "private.txt"); writeFileSync(secret, "private contents");
    symlinkSync(secret, join(root, "dist/private.txt")); const url = await preview(root);
    expect((await fetch(`${url}/private.txt`)).status).toBe(404);
    expect((await fetch(`${url}/%ZZ`)).status).toBe(400);
    expect((await fetch(url)).status).toBe(200);
  });
});
it("redirects successful browser submissions to refreshable receipts without replaying POST", async () => {
  const root=fixture(); optin(root);const url=await preview(root);
  const response=await fetch(`${url}/__blogdawg/leads`,{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded",accept:"text/html"},body:"email=receipt%40example.test&post=alpha&consent=yes",redirect:"manual"});
  expect(response.status).toBe(303);const location=response.headers.get("location")!;expect(location).toMatch(/^\/__blogdawg\/receipt\//);expect(location).not.toContain("@");
  for(let i=0;i<2;i++){const page=await fetch(url+location);expect(page.status).toBe(200);expect(await page.text()).toContain("Open your resource");}
  expect(leadMetadata(root).count).toBe(1);
  expect((await fetch(url+"/__blogdawg/receipt/missing")).status).toBe(410);
});

it("keeps a verified theme-preview edition in its refreshable receipt and resource links", async () => {
  const root = fixture(); optin(root);
  mkdirSync(join(root, "dist/guide/alpha"), { recursive: true });
  cpSync(join(root, "static/guide.pdf"), join(root, "dist/guide/guide.pdf"));
  const site = loadSite(root), alpha = site.posts.find(post => post.slug === "alpha")!;
  writeFileSync(join(root, "dist/guide/alpha/index.html"), `<main>${renderOptin(root, site.config, alpha)}</main>`);
  const url = await preview(root);
  async function submit(referer: string, email: string): Promise<string> {
    const response = await fetch(`${url}/__blogdawg/leads`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "text/html", referer }, body: new URLSearchParams({ email, post: "alpha", consent: "yes" }), redirect: "manual" });
    expect(response.status).toBe(303); return response.headers.get("location")!;
  }
  const location = await submit(`${url}/guide/alpha/?from=gallery#reader-resource`, "edition@example.test");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const receipt = await fetch(url + location), html = await receipt.text(); expect(receipt.status).toBe(200);
    expect(html).toContain('href="/guide/alpha/">Return to the article'); expect(html).toContain('href="/guide/guide.pdf">Open your resource');
  }
  expect((await fetch(`${url}/guide/guide.pdf`)).status).toBe(200);
  for (const referer of ["https://outside.example/guide/alpha/", `${url}/unemitted/alpha/`]) {
    const response = await fetch(url + await submit(referer, `fallback${referer.length}@example.test`));
    expect(await response.text()).toContain('href="/blog/alpha/">Return to the article');
  }
  rmSync(join(root, "dist/guide/guide.pdf"));
  const missing = await post(url, "email=missing-edition%40example.test&post=alpha&consent=yes", { referer: `${url}/guide/alpha/` });
  expect(missing.status).toBe(503); expect(leadMetadata(root).count).toBe(3);
});
