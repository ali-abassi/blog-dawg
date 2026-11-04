import { afterEach, expect, it } from "vitest";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runImage } from "../src/commands/image.js";
import { parseArgs } from "../src/commands/shared.js";
import { imageIssues, readImages, renderImageSlot, resolveImage } from "../src/core/images.js";
import { loadSite } from "../src/core/site.js";
const roots: string[] = [];
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-images-")); roots.push(root);
  cpSync(resolve("tests/fixtures/site"), root, { recursive: true });
  writeFileSync(join(root, "static/image.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="900"><rect width="1400" height="900"/></svg>');
  return root;
}
function command(root: string, argv: string[]) { const args = parseArgs([...argv, "--root", root]); return runImage(args.positional, args.flags, true); }
function set(root: string, id: string, target: string[] = []) { return command(root, ["set", id, "--src", "/blog/image.svg", "--alt", "A useful article image", ...target]); }
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
it("emits no empty production placeholder and supports the CLI lifecycle with measured dimensions", () => {
  const root = fixture(), site = loadSite(root), post = site.posts[0]!;
  expect(renderImageSlot(root, site.config, post)).toBe("");
  set(root, "example");
  expect(renderImageSlot(root, site.config, post)).toContain('width="1400" height="900"');
  command(root, ["disable", "example"]); expect(renderImageSlot(root, site.config, post)).toBe("");
  command(root, ["enable", "example"]); expect(renderImageSlot(root, site.config, post)).toContain('class="bk-image-slot"');
  expect(command(root, ["list"]).data.count).toBe(1); expect(imageIssues(root, site.config)).toEqual([]);
});
it("resolves post before category before site and disabled specific images suppress fallback", () => {
  const root = fixture(), post = loadSite(root).posts.find((post) => post.slug === "alpha")!;
  set(root, "site"); set(root, "category", ["--category", "category/news"]); set(root, "article", ["--post", "alpha"]);
  expect(resolveImage(readImages(root), post)?.id).toBe("article");
  command(root, ["disable", "article"]); expect(resolveImage(readImages(root), post)).toBeNull();
  command(root, ["enable", "article"]); command(root, ["set", "article", "--alt", "Updated centrally"]);
  expect(readImages(root).images.find((image) => image.id === "article")?.scope).toBe("post");
  expect(readImages(root).images).toHaveLength(3);
  const categories = { ...readImages(root), images: readImages(root).images.filter((image) => image.scope !== "post") };
  expect(resolveImage(categories, post)?.id).toBe("category");
});
it("escapes alternative text and captions while preserving their real content", () => {
  const root = fixture(), site = loadSite(root); set(root, "example");
  command(root, ["set", "example", "--alt", 'Chart "quoted" <example>', "--caption", '<script>alert("x")</script>']);
  const html = renderImageSlot(root, site.config, site.posts[0]!);
  expect(html).toContain('alt="Chart &quot;quoted&quot; &lt;example&gt;"'); expect(html).toContain("&lt;script&gt;"); expect(html).not.toContain("<script>");
});
it("fails validation for unsafe URLs, missing local assets and malformed or ambiguous configuration", () => {
  const root = fixture(), site = loadSite(root);
  expect(() => command(root, ["set", "bad", "--src", "javascript:alert(1)", "--alt", "Example"])).toThrow();
  set(root, "missing"); command(root, ["set", "missing", "--src", "/blog/absent.svg"]);
  expect(imageIssues(root, site.config).map((issue) => issue.code)).toEqual(["image-asset"]);
  command(root, ["disable", "missing"]); expect(imageIssues(root, site.config)).toEqual([]);
  const file = join(root, "images.json"), config = JSON.parse(readFileSync(file, "utf8")); config.images.push({ ...config.images[0], id: "duplicate-target" });
  writeFileSync(file, JSON.stringify(config)); expect(imageIssues(root, site.config)[0]?.code).toBe("image-config");
  writeFileSync(file, "{"); expect(imageIssues(root, site.config)[0]?.message).toContain("cannot parse JSON");
});
