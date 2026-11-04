import { afterEach, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { runCloudflare } from "../src/commands/cloudflare.js";
import { parseArgs } from "../src/commands/shared.js";
import { planCloudflare, writeCloudflare } from "../src/core/cloudflare.js";

const roots: string[] = [];
function temporary(): string { const root = mkdtempSync(join(tmpdir(), "blogdawg-cloudflare-")); roots.push(root); return root; }
function fixture(): { root: string; out: string } {
  const root = temporary(), out = join(root, "site");
  cpSync(resolve("tests/fixtures/site"), root, { recursive: true });
  mkdirSync(join(out, "blog/alpha"), { recursive: true });
  mkdirSync(join(out, "blog/downloads"), { recursive: true });
  writeFileSync(join(out, "index.html"), "Host homepage");
  writeFileSync(join(out, "blog/index.html"), "Blog homepage");
  writeFileSync(join(out, "blog/alpha/index.html"), '<link rel="canonical" href="https://fixture.test/blog/alpha/">');
  writeFileSync(join(out, "blog/downloads/alpha.pdf"), "%PDF-1.4");
  return { root, out };
}
function command(root: string, out: string, extra: string[] = []) {
  const parsed = parseArgs(["init", "--root", root, "--out", out, "--name", "example-blog", ...extra]);
  return runCloudflare(parsed.positional, parsed.flags, true);
}
function directories(root: string, out: string, entries: { family: string; search: "off" | "client" }[]): void {
  const file = join(root, "blog.config.json"), config = JSON.parse(readFileSync(file, "utf8"));
  config.families = entries.map(entry => ({ name: entry.family, urlPattern: `${entry.family}/{slug}`, template: "family-directory.html", titleCompose: "{title}", descriptionCompose: "{description}", minimums: { minWords: 80, minExamples: 0, uniqueDataRatio: 0 } }));
  config.directories = entries.map(entry => ({ ...entry, title: `${entry.family} directory`, description: "A researched collection of local services.", categories: [], pageSize: 12 }));
  writeFileSync(file, JSON.stringify(config));
  writeFileSync(join(out, "blog/search.json"), "[]");
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it("prepares a portable assets-only Worker with 404s, PDF canonicals and private-file exclusions", () => {
  const { root, out } = fixture();
  const result = command(root, out);
  expect(result.ok).toBe(true);
  expect(result.data.dryRun).toBe(false);
  expect(JSON.parse(readFileSync(join(root, "wrangler.jsonc"), "utf8"))).toEqual({ name: "example-blog", compatibility_date: "2026-10-13", assets: { directory: "./site", html_handling: "auto-trailing-slash", not_found_handling: "404-page" } });
  const headers = readFileSync(join(out, "_headers"), "utf8");
  expect(headers).toContain('/blog/downloads/alpha.pdf\n  Link: <https://fixture.test/blog/alpha/>; rel="canonical"');
  expect(headers).toContain("X-Robots-Tag: noindex");
  expect(headers).toContain("X-Content-Type-Options: nosniff");
  expect(headers).toContain("/blog/*.md\n  Content-Type: text/markdown; charset=utf-8\n  X-Robots-Tag: noindex");
  expect(headers).not.toContain("Cache-Control:");
  expect(headers).not.toContain("immutable");
  expect(readFileSync(join(out, ".assetsignore"), "utf8")).toContain("**/blogdawg-build-manifest.json");
  expect(readFileSync(join(out, "index.html"), "utf8")).toBe("Host homepage");
  expect(command(root, out).data.files).toEqual(expect.arrayContaining([expect.objectContaining({ changed: false })]));
});

it("shows every proposed file in dry-run without creating configuration or ownership metadata", () => {
  const { root, out } = fixture();
  expect(command(root, out, ["--dry-run"]).data).toMatchObject({ dryRun: true, files: expect.arrayContaining([expect.objectContaining({ path: join(root, "wrangler.jsonc"), content: expect.stringContaining('"404-page"') })]) });
  for (const file of [join(root, "wrangler.jsonc"), planCloudflare(root, out, "example-blog").state, join(out, "_headers"), join(out, ".assetsignore")]) expect(existsSync(file)).toBe(false);
});

it("preserves unrelated configuration and headers before making any changes", () => {
  const { root, out } = fixture();
  writeFileSync(join(out, "_headers"), "/*\n  X-Owner: Existing\n");
  expect(() => command(root, out)).toThrow("unrelated or edited");
  expect(existsSync(join(root, "wrangler.jsonc"))).toBe(false);
  expect(readFileSync(join(out, "_headers"), "utf8")).toContain("X-Owner");
  rmSync(join(out, "_headers"));
  writeFileSync(join(root, "wrangler.jsonc"), '{"main":"worker.ts"}');
  expect(() => command(root, out)).toThrow("unrelated or edited");
  expect(existsSync(join(out, "_headers"))).toBe(false);
});

it("refreshes its owned headers from the actual build, including custom canonical URLs", () => {
  const { root, out } = fixture();
  command(root, out);
  writeFileSync(join(out, "blog/alpha/index.html"), '<link rel="canonical" href="https://original.test/research/?edition=2&amp;lang=en">');
  command(root, out);
  expect(readFileSync(join(out, "_headers"), "utf8")).toContain('<https://original.test/research/?edition=2&lang=en>; rel="canonical"');
  const before = readFileSync(join(root, "wrangler.jsonc"), "utf8");
  writeFileSync(join(out, "_headers"), "Edited by host");
  expect(() => command(root, out, ["--name", "another-name"])).toThrow("unrelated or edited");
  expect(readFileSync(join(root, "wrangler.jsonc"), "utf8")).toBe(before);
});

it("validates names, flags, output and configuration boundaries before mutation", () => {
  const { root, out } = fixture();
  for (const name of ["UpperCase", "bad name", "a".repeat(64), "-start"]) expect(() => command(root, out, ["--name", name])).toThrow("name");
  expect(() => command(root, out, ["--unknown", "x"])).toThrow("Unsupported");
  expect(() => command(root, join(root, "missing"))).toThrow("existing built site");
  expect(() => command(root, root)).toThrow("blog source");
  expect(() => command(root, out, ["--config", join(out, "wrangler.jsonc")])).toThrow("configuration");
  expect(() => command(root, out, ["--config", join(root, "content/wrangler.jsonc")])).toThrow("authored");
  expect(() => command(root, out, ["--config", join(root, "wrangler.toml")])).toThrow(".json");
  expect(existsSync(join(out, "_headers"))).toBe(false);
});

it("rejects symlinks, missing built canonicals and changes after validation", () => {
  const { root, out } = fixture(), outside = temporary();
  symlinkSync(outside, join(root, "linked"));
  expect(() => command(root, out, ["--config", join(root, "linked/wrangler.jsonc")])).toThrow("symlink");
  writeFileSync(join(out, "blog/alpha/index.html"), "Missing canonical");
  expect(() => command(root, out)).toThrow("canonical");
  writeFileSync(join(out, "blog/alpha/index.html"), '<link rel="canonical" href="https://fixture.test/blog/alpha/">');
  const plan = planCloudflare(root, out, "example-blog");
  writeFileSync(join(out, "_headers"), "Concurrent host configuration");
  expect(() => writeCloudflare(plan)).toThrow("changed after validation");
  expect(existsSync(plan.config)).toBe(false);
});

it("resolves a custom configuration relative to its own directory and allows a workers.dev production origin", () => {
  const { root, out } = fixture(), config = join(root, "deployment/wrangler.jsonc");
  const source = join(root, "blog.config.json"), settings = JSON.parse(readFileSync(source, "utf8"));
  settings.origin = "https://example.account.workers.dev";
  writeFileSync(source, JSON.stringify(settings));
  command(root, out, ["--config", config]);
  const wrangler = JSON.parse(readFileSync(config, "utf8"));
  expect(resolve(dirname(config), wrangler.assets.directory)).toBe(out);
  expect(readFileSync(join(out, "_headers"), "utf8")).not.toContain(".workers.dev/*");
});

it("keeps large PDF libraries deployable within Cloudflare's header-rule limit", () => {
  const { root, out } = fixture(), source = readFileSync(join(root, "content/posts/alpha.md"), "utf8");
  for (let index = 0; index < 100; index++) {
    const slug = `article-${index}`;
    writeFileSync(join(root, `content/posts/${slug}.md`), source);
    mkdirSync(join(out, `blog/${slug}`));
    writeFileSync(join(out, `blog/${slug}/index.html`), `<link rel="canonical" href="https://fixture.test/blog/${slug}/">`);
    writeFileSync(join(out, `blog/downloads/${slug}.pdf`), "%PDF-1.4");
  }
  const result = command(root, out);
  expect(result.warnings).toContainEqual(expect.stringContaining("100-rule limit"));
  const headers = readFileSync(join(out, "_headers"), "utf8");
  expect(headers).toContain("/blog/downloads/*\n  X-Robots-Tag: noindex");
  expect(headers).not.toContain("rel=\"canonical\"");
  expect(headers.split("\n").filter(line => line.startsWith("/") || line.startsWith("https://"))).toHaveLength(5);
});

it("rejects corrupt ownership metadata and authored asset destinations without touching the build", () => {
  const { root, out } = fixture();
  command(root, out);
  const plan = planCloudflare(root, out, "example-blog"), original = readFileSync(join(out, "_headers"), "utf8");
  writeFileSync(plan.state, '{"version":1,"files":[null]}');
  expect(() => command(root, out)).toThrow("ownership record");
  expect(readFileSync(join(out, "_headers"), "utf8")).toBe(original);
  expect(() => command(root, join(root, "static"))).toThrow("authored static");
});

it("creates a disabled directory WAF proposal without changing authored configuration or adding a runtime", () => {
  const { root, out } = fixture();
  directories(root, out, [{ family: "dentists", search: "off" }, { family: "law-firms", search: "off" }]);
  const original = readFileSync(join(root, "blog.config.json"), "utf8");
  const result = command(root, out, ["--protect-directories"]), path = join(root, "wrangler.directory-protection.json");
  expect(result.data.protection).toMatchObject({ proposal: path, applied: false, status: "review-required", clientSearch: [], bulkIndexPaths: ["/blog/directory-index/dentists.json", "/blog/directory-index/law-firms.json"] });
  const proposal = JSON.parse(readFileSync(path, "utf8"));
  expect(proposal.rule).toMatchObject({ enabled: false, action: "block", ratelimit: { period: 10, requests_per_period: 30, mitigation_timeout: 10, characteristics: ["cf.colo.id", "ip.src"] } });
  expect(proposal.rule.expression).toContain('starts_with(http.request.uri.path, "/blog/dentists/")');
  expect(proposal.rule.expression).toContain('http.request.uri.path eq "/blog/law-firms.html"');
  expect(proposal.rule.expression).toContain('http.request.uri.path eq "/blog/law-firms.md"');
  expect(proposal.rule.expression).toContain('http.request.uri.path eq "/blog/directory-index/dentists.json"');
  expect(proposal.rule.expression).toContain("not cf.client.bot");
  expect(proposal.rule.expression).not.toContain("user_agent");
  expect(proposal.rule.expression).not.toContain("http.host");
  expect(proposal.hostScope).toMatchObject({ minimumZonePlan: "pro", applied: false, hostname: "fixture.test" });
  expect(proposal.hostScope.expression).toContain('http.host eq "fixture.test"');
  expect(proposal.hostScope.expression).toContain("not cf.client.bot");
  expect(proposal.planReview.accountVerified).toBe(false);
  expect(readFileSync(join(out, ".assetsignore"), "utf8")).toContain("/blog/directory-index/dentists.json");
  const config = JSON.parse(readFileSync(join(root, "wrangler.jsonc"), "utf8"));
  expect(config).not.toHaveProperty("main"); expect(config.assets).not.toHaveProperty("binding");
  expect(readFileSync(join(root, "blog.config.json"), "utf8")).toBe(original);
});

it("warns about exposed client-search indexes and dry-runs the entire protection proposal", () => {
  const { root, out } = fixture();
  directories(root, out, [{ family: "dentists", search: "off" }, { family: "law-firms", search: "client" }]);
  const result = command(root, out, ["--protect-directories", "--dry-run"]);
  expect(result.warnings).toContainEqual(expect.stringContaining("Client search still exposes downloadable directory data for: law-firms"));
  expect(result.data.bulkIndexExclusions).toEqual(["/blog/directory-index/dentists.json"]);
  expect(result.data.files).toContainEqual(expect.objectContaining({ path: join(root, "wrangler.directory-protection.json"), content: expect.stringContaining('"applied": false') }));
  expect(existsSync(join(root, "wrangler.directory-protection.json"))).toBe(false);
  expect(existsSync(join(out, ".assetsignore"))).toBe(false);
});

it("keeps off-index exclusions without requesting a WAF proposal and rejects stale bulk search output", () => {
  const { root, out } = fixture(); directories(root, out, [{ family: "dentists", search: "off" }]);
  writeFileSync(join(out, "blog/search.json"), JSON.stringify([{ url: "https://fixture.test/blog/dentists/clinic/" }]));
  expect(() => command(root, out, ["--protect-directories"])).toThrow("still exposes");
  expect(existsSync(join(root, "wrangler.jsonc"))).toBe(false);
  writeFileSync(join(out, "blog/search.json"), "[]");
  const result = command(root, out);
  expect(result.data.protection).toBeNull();
  expect(readFileSync(join(out, ".assetsignore"), "utf8")).toContain("/blog/directory-index/dentists.json");
});

it("checks a deployable large global search index for disabled directories", () => {
  const { root, out } = fixture();
  directories(root, out, [{ family: "dentists", search: "off" }, { family: "providers", search: "client" }]);
  const path = join(out, "blog/search.json");
  const rows = Array.from({ length: 10000 }, (_, index) => ({ url: `https://fixture.test/blog/providers/provider-${index}/`, description: "x".repeat(1700) }));
  writeFileSync(path, JSON.stringify(rows));
  expect(command(root, out, ["--dry-run"]).ok).toBe(true);
  rows.push({ url: "https://fixture.test/blog/dentists/clinic/", description: "" });
  writeFileSync(path, JSON.stringify(rows));
  expect(() => command(root, out, ["--dry-run"])).toThrow("still exposes");
});

it("preserves edited proposals and retains ownership when protection generation is temporarily omitted", () => {
  const { root, out } = fixture(); directories(root, out, [{ family: "dentists", search: "off" }]);
  command(root, out, ["--protect-directories"]);
  const path = join(root, "wrangler.directory-protection.json");
  command(root, out);
  directories(root, out, [{ family: "dentists", search: "off" }, { family: "law-firms", search: "off" }]);
  command(root, out, ["--protect-directories"]);
  expect(JSON.parse(readFileSync(path, "utf8")).collections).toHaveLength(2);
  writeFileSync(path, "Owner-edited proposal");
  expect(() => command(root, out, ["--protect-directories"])).toThrow("unrelated or edited");
  expect(readFileSync(path, "utf8")).toBe("Owner-edited proposal");
});

it("rejects directory protection when no collection is configured", () => {
  const { root, out } = fixture();
  expect(() => command(root, out, ["--protect-directories"])).toThrow("at least one");
  expect(existsSync(join(root, "wrangler.jsonc"))).toBe(false);
});

it("reads canonical URLs from valid HTML regardless of attribute order and quoting", () => {
  const { root, out } = fixture();
  writeFileSync(join(out, "blog/alpha/index.html"), "<html><head><link href='https://original.test/article/?x=1&amp;y=2' data-purpose='seo' rel='CANONICAL'></head><body></body></html>");
  expect(command(root, out).ok).toBe(true);
  expect(readFileSync(join(out, "_headers"), "utf8")).toContain('<https://original.test/article/?x=1&y=2>; rel="canonical"');
});

it("rejects ambiguous or unsafe PDF canonicals without writing Cloudflare files", () => {
  for (const html of [
    '<head><link rel="canonical" href="https://one.test/"><link rel="canonical" href="https://two.test/"></head>',
    '<head><link rel="canonical" href="https://user:password@example.test/"></head>',
    '<head><template><link rel="canonical" href="https://fake.test/"></template></head><body><link rel="canonical" href="https://wrong.test/"></body>',
  ]) {
    const { root, out } = fixture();
    writeFileSync(join(out, "blog/alpha/index.html"), html);
    expect(() => command(root, out)).toThrow(/canonical/);
    expect(existsSync(join(root, "wrangler.jsonc"))).toBe(false);
    expect(existsSync(join(out, "_headers"))).toBe(false);
  }
});
