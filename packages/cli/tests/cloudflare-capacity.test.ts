import { afterEach, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertCloudflareCapacity, assertCloudflareRedirectCapacity, scanCloudflareAssets } from "../src/core/cloudflare-capacity.js";
import { planCloudflare, writeCloudflare } from "../src/core/cloudflare.js";

const roots: string[] = [];
function fixture(): { root: string; out: string } {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-capacity-")); roots.push(root); cpSync(resolve("tests/fixtures/site"), root, { recursive: true });
  const out = join(root, "site"); mkdirSync(join(out, "blog/new"), { recursive: true });
  writeFileSync(join(out, "index.html"), "Host page"); writeFileSync(join(out, "blog/index.html"), "Blog home"); writeFileSync(join(out, "blog/new/index.html"), "New page");
  return { root, out };
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it("measures actual assets using gitignore exclusions, negations and Wrangler metadata defaults", () => {
  const { out } = fixture();
  for (const [name, content] of [["_headers", "config"], ["_redirects", "config"], [".assetsignore", "config"], ["hidden.txt", "private"], ["keep.txt", "visible"], [".env.local", "private"]]) writeFileSync(join(out, name!), content!);
  const assets = scanCloudflareAssets(out, "*.txt\n!keep.txt\n**/.env*\n");
  expect(assets.map(file => file.relative).sort()).toEqual(["blog/index.html", "blog/new/index.html", "index.html", "keep.txt"]);
  expect(assertCloudflareCapacity(assets)).toMatchObject({ plan: "free", files: 4, totalBytes: 33, largestFile: { path: "blog/index.html", bytes: 9 }, limits: { files: 20000, fileBytes: 26214400 } });
});

it("enforces both tiers and the exact file-size boundary without assuming an account upgrade", () => {
  const asset = { path: "/unused", relative: "asset.bin", bytes: 1 };
  expect(assertCloudflareCapacity(Array(20000).fill(asset)).files).toBe(20000);
  expect(() => assertCloudflareCapacity(Array(20001).fill(asset))).toThrow("20,000");
  expect(assertCloudflareCapacity(Array(100000).fill(asset), "paid").files).toBe(100000);
  expect(() => assertCloudflareCapacity(Array(100001).fill(asset), "paid")).toThrow("100,000");
  expect(assertCloudflareCapacity([{ ...asset, bytes: 25 * 1024 * 1024 }]).largestFile?.bytes).toBe(25 * 1024 * 1024);
  expect(() => assertCloudflareCapacity([{ ...asset, bytes: 25 * 1024 * 1024 + 1 }])).toThrow("25 MiB");
  expect(() => assertCloudflareCapacity([], "enterprise")).toThrow("free or paid");
});

it("fails before writes on included oversized assets while ignoring private large files", () => {
  const { root, out } = fixture(), large = join(out, "movie.mp4");
  writeFileSync(large, ""); truncateSync(large, 25 * 1024 * 1024 + 1);
  expect(() => planCloudflare(root, out, "capacity-test")).toThrow("25 MiB");
  expect(existsSync(join(root, "wrangler.jsonc"))).toBe(false); expect(existsSync(join(out, "_headers"))).toBe(false);
  rmSync(large); writeFileSync(join(out, ".env.large"), ""); truncateSync(join(out, ".env.large"), 25 * 1024 * 1024 + 1);
  expect(planCloudflare(root, out, "capacity-test").capacity.files).toBe(3);
  symlinkSync(join(root, "blog.config.json"), join(out, "included-link.json"));
  expect(() => planCloudflare(root, out, "capacity-test")).toThrow("symlinks");
});

it("emits real owned redirects, clears removed rules, and preserves host redirects on conflicts", () => {
  const { root, out } = fixture(), source = join(root, "redirects.json"), target = join(out, "_redirects");
  expect(planCloudflare(root, out, "redirect-test").files.some(file => file.path === target)).toBe(false);
  writeFileSync(source, JSON.stringify([{ source: "/old/", target: "/blog/new/", status: 301 }]));
  const plan = planCloudflare(root, out, "redirect-test");
  expect(plan.files.find(file => file.path === target)?.content).toBe("/old/ /blog/new/ 301\n");
  expect(plan.redirectCapacity).toEqual({ static: 1, dynamic: 0, total: 1 });
  writeCloudflare(plan); writeFileSync(source, "[]"); writeCloudflare(planCloudflare(root, out, "redirect-test"));
  expect(readFileSync(target, "utf8")).toBe("");
  writeFileSync(source, JSON.stringify([{ source: "/old/", target: "/blog/new/", status: 301 }])); writeFileSync(target, "/host /owned-by-host 302\n");
  expect(() => planCloudflare(root, out, "redirect-test")).toThrow("unrelated or edited");
  expect(readFileSync(target, "utf8")).toContain("owned-by-host");
});

it("checks generated and existing host redirect capacities without accepting excess rules", () => {
  expect(assertCloudflareRedirectCapacity("# Comment\n/old /new 301\n/blog/* /news/:splat 302\n")).toEqual({ static: 1, dynamic: 1, total: 2 });
  expect(() => assertCloudflareRedirectCapacity(Array.from({ length: 2001 }, (_, i) => `/old-${i} /new 301`).join("\n"))).toThrow("2,000 static");
  expect(() => assertCloudflareRedirectCapacity(Array.from({ length: 101 }, (_, i) => `/old-${i}/* /new 302`).join("\n"))).toThrow("100 dynamic");
  const { root, out } = fixture(); writeFileSync(join(out, "_redirects"), `/${"x".repeat(1000)} /new 301`);
  expect(() => planCloudflare(root, out, "redirect-test")).toThrow("1,000 characters");
});
