import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it } from "vitest";
import { imageSize } from "../src/core/cover.js";
import { loadSite } from "../src/core/site.js";
import { thumbnailPages } from "../src/core/thumbs.js";

const dir = mkdtempSync(join(tmpdir(), "blogdawg-thumbs-"));
const site = loadSite(new URL("./fixtures/site", import.meta.url).pathname);
site.root = join(dir, "site");
let hits = 0;
let origin = "";
const server = createServer((request, response) => {
  hits += 1;
  if (request.url === "/missing.png") {
    response.writeHead(404).end();
    return;
  }
  void sharp({ create: { width: 1600, height: 1000, channels: 3, background: "#c33" } }).png().toBuffer().then((png) => response.writeHead(200).end(png));
});

beforeAll(async () => {
  mkdirSync(join(site.root, "static"), { recursive: true });
  const local = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#39c" } }).png().toBuffer();
  writeFileSync(join(site.root, "static", "local.png"), local);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  origin = typeof address === "object" && address ? `http://127.0.0.1:${address.port}` : "";
});
afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const tag = (src: string, extra = ""): string => `<img src="${src}" alt="x" data-thumb="240"${extra} loading="lazy" decoding="async">`;

it("serves 2x WebP thumbs with real dimensions from local and remote sources", async () => {
  const pages = new Map([["/blog/", `${tag("/blog/local.png")}${tag(`${origin}/a.png?x=1&amp;y=2`)}${tag("/blog/local.png", ' width="900" height="600"')}`]]);
  const out = join(dir, "out");
  const result = await thumbnailPages(site, pages, out);
  const html = result.pages.get("/blog/") ?? "";
  expect(result.warnings).toEqual([]);
  expect(html).not.toContain("data-thumb");
  expect(html).not.toContain(origin);
  expect(html).toContain('width="480" height="320"');
  expect(html).toContain('width="480" height="300"');
  expect(html).toContain('loading="lazy" decoding="async"');
  const written = readdirSync(join(out, "blog", "thumbs"));
  expect(written).toHaveLength(2);
  expect(imageSize(readFileSync(join(out, "blog", "thumbs", written[0] ?? "")))?.width).toBe(480);
  expect(result.files).toHaveLength(2);
});

it("fetches a remote source once, then rebuilds from the cache", async () => {
  const pages = new Map([["/blog/", tag(`${origin}/cached.png`)]]);
  const before = hits;
  await thumbnailPages(site, pages, join(dir, "out2"));
  await thumbnailPages(site, pages, join(dir, "out3"));
  expect(hits - before).toBe(1);
});

it("falls back to the original with a warning when a source cannot be read", async () => {
  const remote = `${origin}/missing.png`;
  const pages = new Map([["/blog/", `${tag(remote)}${tag("/blog/nope.png")}`]]);
  const result = await thumbnailPages(site, pages, join(dir, "out4"));
  const html = result.pages.get("/blog/") ?? "";
  expect(html).toContain(`src="${remote}"`);
  expect(html).toContain('src="/blog/nope.png"');
  expect(html).not.toContain("data-thumb");
  expect(result.warnings).toHaveLength(2);
  expect(result.warnings.join("\n")).toContain("HTTP 404");
});

it("leaves untagged images alone", async () => {
  const html = '<img src="/blog/logo.svg" alt="">';
  const result = await thumbnailPages(site, new Map([["/blog/", html]]), join(dir, "out5"));
  expect(result.pages.get("/blog/")).toBe(html);
});
