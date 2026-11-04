import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { inspectSeo, robotsAllows } from "../src/core/seo-inspect.js";
import { buildSitemaps } from "../src/core/emit.js";
import { loadSite } from "../src/core/site.js";

let server: Server, target = "", mode = "good";
const origin = "https://publisher.example", pages = [{ path: "/blog/", canonical: `${origin}/blog/`, index: true }, { path: "/blog/resources/letter/a/", canonical: `${origin}/blog/resources/letter/a/`, index: false }];
beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? "/";
    if (path === "/robots.txt") { res.writeHead(200, { "content-type": "text/plain" }); res.end(mode === "blocked" ? "User-agent: *\nDisallow: /blog/\n" : mode === "query" ? "User-agent: *\nDisallow: /*?private=*$\n" : "User-agent: *\nAllow: /\n"); return; }
    if (path === "/blog/sitemap.xml") { res.writeHead(200, { "content-type": "application/xml" }); res.end(mode === "many-comments" ? `<urlset>${"<!--x-->".repeat(200000)}<url><loc><![CDATA[${origin}/blog/]]></loc></url></urlset>` : mode === "comment" ? `<urlset><!-- <url><loc>${origin}/blog/</loc></url> --></urlset>` : mode === "nested" ? `<urlset><other><url><loc>${origin}/blog/</loc></url></other></urlset>` : mode === "cdata" ? `<urlset><url><loc><![CDATA[${origin}/blog/?a=1&b=2]]></loc></url><url><loc><![CDATA[${origin}/blog/?a=1&amp;b=2]]></loc></url></urlset>` : mode === "doctype" ? `<!DOCTYPE urlset [<!ENTITY x "example">]><urlset></urlset>` : `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/blog/</loc></url></urlset>`); return; }
    if (path === "/blog/" || path === "/blog/?private=yes" || path === "/blog/resources/letter/a/") {
      if (mode === "redirect") { res.writeHead(302, { location: "https://unrelated.example/" }); res.end(); return; }
      if (mode === "query" && path === "/blog/") { res.writeHead(302, { location: "/blog/?private=yes" }); res.end(); return; }
      res.writeHead(200, { "content-type": "text/html", ...(mode === "headers" ? { "x-robots-tag": "googlebot: noindex" } : mode === "otherbot" ? { "x-robots-tag": "otherbot: noindex" } : {}) });
      const canonical = mode === "canonical" ? "https://wrong.example/" : `${origin}${path}`;
      res.end(`<!doctype html><html><head><title>Publication</title><link rel="canonical" href="${canonical}"><meta name="robots" content="${path.includes("letter") ? "noindex, follow" : "index, follow"}"></head><body><main>Useful content.</main></body></html>`); return;
    }
    res.writeHead(mode === "soft404" ? 200 : 404, { "content-type": "text/html" }); res.end("Missing");
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); if (address && typeof address !== "string") target = `http://127.0.0.1:${address.port}`;
});
afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });
async function run() { return inspectSeo({ target, origin, basePath: "/blog", pages, timeoutMs: 2000 }); }
it("lists infographic images only when generated and leaves sitemap-index freshness unspecified", () => {
  const site = loadSite(new URL("./fixtures/site", import.meta.url).pathname);
  const article = site.posts.find(post => post.slug === "alpha")!;
  site.posts = [article];
  const pages = new Map([[`${site.config.basePath}/${article.slug}${site.config.trailingSlash ? "/" : ""}`, ""]]);
  const rendered = { pages, kept: site, omitted: [], report: { errors: [], warnings: [] }, known: new Set<string>(), skip: new Set<string>() };
  const enabled = buildSitemaps(site, rendered);
  expect(enabled.posts).toContain(`/infographics/${article.slug}-pinterest.png`);
  expect(enabled.posts).toContain(`<lastmod>${article.updated}</lastmod>`);
  expect(enabled.index).not.toContain("<lastmod>");
  site.config.article = { contents: true, infographicPosition: "after-intro", infographic: false };
  const disabled = buildSitemaps(site, rendered);
  expect(disabled.posts).not.toContain(`/infographics/${article.slug}-pinterest.png`);
  expect(disabled.posts).toContain(`<lastmod>${article.updated}</lastmod>`);
});
describe("delivered SEO diagnostics", () => {
  it("checks actual HTTP, canonical, noindex utility and sitemap policy without claiming indexing", async () => {
    mode = "good"; const result = await run();
    expect(result.environment).toBe("preview");
    expect(result.checks.filter(check => check.status === "fail")).toEqual([]);
    expect(result.checks.find(check => check.check === "index-status")?.status).toBe("unknown");
    expect(result.checks.find(check => check.check === "field-performance")?.status).toBe("unknown");
    expect(result.requests).toBe(5);
  });
  it("reports actual canonical conflicts, headers, robots blocks and soft 404s", async () => {
    for (const [fixture, check] of [["canonical", "canonical"], ["headers", "index-policy"], ["blocked", "robots-policy:Googlebot"], ["soft404", "missing-page"]]) {
      mode = fixture!; const result = await run(); expect(result.checks.some(item => item.check === check && item.status === "fail")).toBe(true);
    }
  });
  it("keeps another bot's directives separate and refuses unrelated redirects", async () => {
    mode = "otherbot"; expect((await run()).checks.filter(check => check.status === "fail")).toEqual([]);
    mode = "redirect"; const result = await run(); expect(result.checks.some(check => check.check === "page-delivery" && check.message.includes("not followed"))).toBe(true);
    await expect(inspectSeo({ target: `${target}/blog`, origin, basePath: "/blog", pages })).rejects.toThrow("origin without a path");
  });
  it("interprets specific robots groups, wildcards and longest-match allow rules", () => {
    const rules = "User-agent: *\nDisallow: /blog/\nAllow: /blog/public/\nUser-agent: Googlebot\nDisallow: /*?private=*$\nAllow: /\n";
    expect(robotsAllows(rules, "bingbot", "/blog/post/")).toBe(false);
    expect(robotsAllows(rules, "bingbot", "/blog/public/post/")).toBe(true);
    expect(robotsAllows(rules, "Googlebot", "/blog/post/")).toBe(true);
    expect(robotsAllows(rules, "Googlebot", "/blog/?private=yes")).toBe(false);
    expect(robotsAllows(`User-agent: *\nDisallow: /${"*a".repeat(10)}b\n`, "Googlebot", `/${"a".repeat(70)}`)).toBe(true);
    expect(robotsAllows("User-agent: *\nDisallow: /a*b$\n", "Googlebot", "/axxb")).toBe(false);
    expect(robotsAllows("User-agent: *\nDisallow: /a*b$\n", "Googlebot", "/axxbc")).toBe(true);
  });
  it("does not count sitemap locations in comments or unrelated elements", async () => {
    for (mode of ["comment", "nested"]) {
      const result = await run();
      expect(result.checks.find(check => check.check === "sitemap-membership" && check.path === "/blog/")?.status).toBe("fail");
    }
  });
  it("checks robots rules against the final query string", async () => {
    mode = "query";
    const result = await inspectSeo({ target, origin, basePath: "/blog", pages: [{ path: "/blog/", canonical: `${origin}/blog/`, index: true }], timeoutMs: 2000 });
    expect(result.checks.find(check => check.check === "robots-policy:Googlebot")?.status).toBe("fail");
  });
  it("reads literal ampersands and entity-like text in CDATA locations", async () => {
    mode = "cdata";
    for (const query of ["a=1&b=2", "a=1&amp;b=2"]) {
      const result = await inspectSeo({ target, origin, basePath: "/blog", pages: [{ path: "/blog/", canonical: `${origin}/blog/?${query}`, index: true }], timeoutMs: 2000 });
      expect(result.checks.find(check => check.check === "sitemap-membership")?.status).toBe("pass");
    }
  });
  it("handles a near-limit sitemap containing many comments and CDATA", async () => {
    mode = "many-comments";
    const result = await run();
    expect(result.checks.find(check => check.check === "sitemap")?.status).toBe("pass");
    expect(result.checks.find(check => check.check === "sitemap-membership" && check.path === "/blog/")?.status).toBe("pass");
  }, 8000);
  it("checks local sitemap eligibility separately from canonical and robots policy", async () => {
    let locations: string[] = [];
    const samples = [
      { path: "/blog/search/", canonical: null, index: false, sitemap: false },
      { path: "/blog/letter/", canonical: `${origin}/blog/letter/`, index: false, sitemap: false },
      { path: "/blog/external/", canonical: "https://other.example/article/", index: true, sitemap: false },
      { path: "/blog/alternate/", canonical: `${origin}/blog/preferred/`, index: true, sitemap: false },
      { path: "/blog/self/", canonical: `${origin}/blog/self/`, index: true, sitemap: true },
    ];
    const local = createServer((req, res) => {
      if (req.url === "/robots.txt") { res.end("User-agent: *\nAllow: /\n"); return; }
      if (req.url === "/blog/sitemap.xml") { res.end(`<urlset>${locations.map(url => `<url><loc>${url}</loc></url>`).join("")}</urlset>`); return; }
      const page = samples.find(item => item.path === req.url);
      if (!page) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<html><head><title>Page</title>${page.canonical ? `<link rel="canonical" href="${page.canonical}">` : ""}<meta name="robots" content="${page.index ? "index,follow" : "noindex,follow"}"></head></html>`);
    });
    await new Promise<void>(resolve => local.listen(0, "127.0.0.1", resolve));
    const address = local.address(); if (!address || typeof address === "string") throw new Error("No local server address");
    const inspect = () => inspectSeo({ target: `http://127.0.0.1:${address.port}`, origin, basePath: "/blog", pages: samples, timeoutMs: 2000 });
    try {
      locations = [`${origin}/blog/self/`, `${origin}/blog/preferred/`];
      const valid = await inspect();
      expect(valid.checks.filter(item => item.check === "sitemap-membership").map(item => item.status)).toEqual(["pass", "pass", "pass", "pass", "pass"]);
      expect(valid.checks.filter(item => ["canonical", "index-policy"].includes(item.check) && item.status === "fail")).toEqual([]);
      locations = samples.filter(page => !page.sitemap).map(page => `${origin}${page.path}`);
      const invalid = await inspect();
      expect(invalid.checks.filter(item => item.check === "sitemap-membership").map(item => item.status)).toEqual(["fail", "fail", "fail", "fail", "fail"]);
    } finally { await new Promise<void>(resolve => local.close(() => resolve())); }
  });
  it("treats oversized sitemap coverage as unknown while retaining the response bound", async () => {
    const local = createServer((req, res) => {
      if (req.url === "/robots.txt") { res.end("User-agent: *\nAllow: /\n"); return; }
      if (req.url === "/blog/sitemap.xml") { res.end(`<urlset><!--${"x".repeat(2 * 1024 * 1024)}--></urlset>`); return; }
      if (req.url === "/blog/") { res.writeHead(200, { "content-type": "text/html" }); res.end(`<html><head><title>Home</title><link rel="canonical" href="${origin}/blog/"></head></html>`); return; }
      res.writeHead(404); res.end();
    });
    await new Promise<void>(resolve => local.listen(0, "127.0.0.1", resolve));
    const address = local.address(); if (!address || typeof address === "string") throw new Error("No local server address");
    try {
      const result = await inspectSeo({ target: `http://127.0.0.1:${address.port}`, origin, basePath: "/blog", pages: [pages[0]!], timeoutMs: 2000 });
      expect(result.checks.find(item => item.check === "sitemap")).toMatchObject({ status: "warning", message: expect.stringContaining("2 MiB") });
      expect(result.checks.find(item => item.check === "sitemap-membership")?.status).toBe("unknown");
    } finally { await new Promise<void>(resolve => local.close(() => resolve())); }
  });
  it("warns for deliberately blocked AI search crawlers while retaining search-engine failures", async () => {
    const local = createServer((req, res) => {
      if (req.url === "/robots.txt") { res.end("User-agent: *\nDisallow: /blog/\nUser-agent: OAI-SearchBot\nDisallow: /blog/\nUser-agent: Claude-SearchBot\nDisallow: /blog/\n"); return; }
      if (req.url === "/blog/sitemap.xml") { res.end(`<urlset><url><loc>${origin}/blog/</loc></url></urlset>`); return; }
      if (req.url === "/blog/") { res.writeHead(200, { "content-type": "text/html" }); res.end(`<html><head><title>Home</title><link rel="canonical" href="${origin}/blog/"></head></html>`); return; }
      res.writeHead(404); res.end();
    });
    await new Promise<void>(resolve => local.listen(0, "127.0.0.1", resolve));
    const address = local.address(); if (!address || typeof address === "string") throw new Error("No local server address");
    try {
      const result = await inspectSeo({ target: `http://127.0.0.1:${address.port}`, origin, basePath: "/blog", pages: [pages[0]!], timeoutMs: 2000 });
      for (const agent of ["Googlebot", "bingbot"]) expect(result.checks.find(item => item.check === `robots-policy:${agent}`)?.status).toBe("fail");
      for (const agent of ["OAI-SearchBot", "Claude-SearchBot"]) expect(result.checks.find(item => item.check === `robots-policy:${agent}`)).toMatchObject({ status: "warning", message: expect.stringContaining("owner's access choice") });
    } finally { await new Promise<void>(resolve => local.close(() => resolve())); }
  });
  it("reports unsupported sitemap XML and membership as unknown", async () => {
    mode = "doctype";
    const result = await run();
    expect(result.checks.find(check => check.check === "sitemap")?.status).toBe("unknown");
    expect(result.checks.find(check => check.check === "sitemap")?.message).toContain("DOCTYPE");
    expect(result.checks.filter(check => check.check === "sitemap-membership").map(check => check.status)).toEqual(["unknown", "unknown"]);
  });
  it("rejects malformed attributes instead of counting their sitemap locations", async () => {
    const local = createServer((req, res) => {
      if (req.url === "/robots.txt") { res.end("User-agent: *\nAllow: /\n"); return; }
      if (req.url === "/blog/sitemap.xml") { res.end(`<urlset invalid><url><loc>${origin}/blog/</loc></url></urlset>`); return; }
      if (req.url === "/blog/") { res.writeHead(200, { "content-type": "text/html" }); res.end(`<html><head><title>Publication</title><link rel="canonical" href="${origin}/blog/"></head></html>`); return; }
      res.writeHead(404); res.end();
    });
    await new Promise<void>(resolve => local.listen(0, "127.0.0.1", resolve));
    const address = local.address(); if (!address || typeof address === "string") throw new Error("No local server address");
    try {
      const result = await inspectSeo({ target: `http://127.0.0.1:${address.port}`, origin, basePath: "/blog", pages: [pages[0]!], timeoutMs: 2000 });
      expect(result.checks.find(check => check.check === "sitemap")?.status).toBe("fail");
      expect(result.checks.find(check => check.check === "sitemap-membership")?.status).toBe("unknown");
    } finally { await new Promise<void>(resolve => local.close(() => resolve())); }
  });
  it("does not apply preview robots rules to a page delivered by a different origin", async () => {
    const production = createServer((req, res) => {
      if (req.url === "/robots.txt") { res.end("User-agent: *\nDisallow: /blog/\n"); return; }
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<html><head><title>Publication</title><link rel="canonical" href="${productionOrigin}/blog/"></head></html>`);
    });
    await new Promise<void>(resolve => production.listen(0, "127.0.0.1", resolve));
    const addr = production.address(); if (!addr || typeof addr === "string") throw new Error("No local server address");
    const productionOrigin = `http://127.0.0.1:${addr.port}`;
    const preview = createServer((req, res) => {
      if (req.url === "/robots.txt") { res.end("User-agent: *\nAllow: /\n"); return; }
      if (req.url === "/blog/sitemap.xml") { res.end(`<urlset><url><loc>${productionOrigin}/blog/</loc></url></urlset>`); return; }
      if (req.url === "/blog/") { res.writeHead(302, { location: `${productionOrigin}/blog/` }); res.end(); return; }
      res.writeHead(404); res.end();
    });
    await new Promise<void>(resolve => preview.listen(0, "127.0.0.1", resolve));
    const address = preview.address(); if (!address || typeof address === "string") throw new Error("No local server address");
    try {
      const result = await inspectSeo({ target: `http://127.0.0.1:${address.port}`, origin: productionOrigin, basePath: "/blog", pages: [{ path: "/blog/", canonical: `${productionOrigin}/blog/`, index: true }], timeoutMs: 2000 });
      expect(result.checks.find(check => check.check === "robots-policy:Googlebot")?.status).toBe("unknown");
    } finally {
      await Promise.all([new Promise<void>(resolve => preview.close(() => resolve())), new Promise<void>(resolve => production.close(() => resolve()))]);
    }
  });
  it("bounds concurrent page requests and preserves report order and failures", async () => {
    const sample = Array.from({ length: 9 }, (_, index) => ({ path: `/blog/sample-${index}/`, canonical: `${origin}/blog/sample-${index}/`, index: true }));
    let active = 0, maximum = 0;
    const delivered: string[] = [];
    const local = createServer((req, res) => {
      if (req.url === "/robots.txt") { res.end("User-agent: *\nAllow: /\n"); return; }
      if (req.url === "/blog/sitemap.xml") { res.end(`<urlset>${sample.map(page => `<url><loc>${page.canonical}</loc></url>`).join("")}</urlset>`); return; }
      const index = sample.findIndex(page => page.path === req.url);
      if (index < 0) { res.writeHead(404); res.end(); return; }
      active++; maximum = Math.max(maximum, active);
      setTimeout(() => {
        active--; delivered.push(sample[index]!.path);
        res.writeHead(index === 3 ? 503 : 200, { "content-type": "text/html" });
        res.end(`<html><head><title>Sample ${index}</title><link rel="canonical" href="${sample[index]!.canonical}"></head></html>`);
      }, index % 4 === 0 ? 40 : 5);
    });
    await new Promise<void>(resolve => local.listen(0, "127.0.0.1", resolve));
    const address = local.address(); if (!address || typeof address === "string") throw new Error("No local server address");
    try {
      const result = await inspectSeo({ target: `http://127.0.0.1:${address.port}`, origin, basePath: "/blog", pages: sample, timeoutMs: 2000 });
      expect(maximum).toBeGreaterThan(1);
      expect(maximum).toBeLessThanOrEqual(4);
      expect(delivered[0]).not.toBe(sample[0]!.path);
      expect(result.requests).toBe(12);
      expect(result.checks.filter(check => check.check === "page-status").map(check => check.path)).toEqual(sample.map(page => page.path));
      expect(result.checks.filter(check => check.status === "fail")).toEqual([{ check: "page-status", status: "fail", path: sample[3]!.path, message: "HTTP 503." }]);
    } finally { await new Promise<void>(resolve => local.close(() => resolve())); }
  });
});
