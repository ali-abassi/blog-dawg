import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import sharp from "sharp";
import type { ResvgRenderOptions } from "@resvg/resvg-js";
import { makeConfig, makePost } from "./helpers.js";

const observed = vi.hoisted(() => [] as (ResvgRenderOptions | null | undefined)[]);
vi.mock("@resvg/resvg-js", async importOriginal => {
  const actual = await importOriginal<typeof import("@resvg/resvg-js")>();
  return { ...actual, Resvg: class {
    constructor(svg: string, options?: ResvgRenderOptions | null) {
      observed.push(options);
      return new actual.Resvg(svg, options);
    }
  } };
});
const roots: string[] = [];
beforeEach(() => { observed.length = 0; });
afterEach(() => { vi.restoreAllMocks(); for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function root(): string { const dir = mkdtempSync(join(tmpdir(), "blogdawg-fonts-")); roots.push(dir); return dir; }
function article(title: string) {
  return makePost({ title, html: "<h2>Read the source</h2><p>Keep the original material beside the claim under review.</p><h2>Review the result</h2><p>Read the finished page before sharing its explanation.</p>" });
}

it("renders accented Latin and Cyrillic text from packaged fonts without scanning system fonts", async () => {
  const { writeInfographics } = await import("../src/core/infographic.js");
  const dir = root();
  writeInfographics(dir, makeConfig(), [article("Revisión práctica — Проверка источников")], join(dir, "dist"));
  expect(observed).toHaveLength(2);
  for (const options of observed) {
    expect(options?.font?.loadSystemFonts).toBe(false);
    expect(options?.font?.fontFiles).toHaveLength(2);
    expect(options?.font?.defaultFontFamily).toBe("Noto Sans");
  }
  const svg = readFileSync(join(dir, "dist/blog/infographics/hello-pinterest.svg"), "utf8");
  expect(svg).toContain('font-family="Noto Sans, DejaVu Sans, Arial, sans-serif"');
  const png = readFileSync(join(dir, "dist/blog/infographics/hello-pinterest.png"));
  expect(png.readUInt32BE(16)).toBe(1000); expect(png.readUInt32BE(20)).toBe(1500);
  // The title band contains no rules, cards or accent marks, so a textless
  // export cannot pass because its background and decorations were rendered.
  const pixels = await sharp(png).extract({ left: 64, top: 100, width: 750, height: 80 }).removeAlpha().raw().toBuffer();
  let ink = 0;
  for (let index = 0; index < pixels.length; index += 3) if (pixels[index]! < 100 && pixels[index + 1]! < 100 && pixels[index + 2]! < 100) ink++;
  expect(ink).toBeGreaterThan(100);
});

it("retains system-font fallback for scripts not covered by both packaged fonts", async () => {
  const { writeInfographics } = await import("../src/core/infographic.js");
  const dir = root();
  writeInfographics(dir, makeConfig(), [article("中文资源 — مراجعة المصادر")], join(dir, "dist"));
  expect(observed).toHaveLength(2);
  for (const options of observed) expect(options?.font?.loadSystemFonts).toBe(true);
});

it("falls back to the legacy renderer when packaged font files cannot be read", async () => {
  vi.resetModules();
  const fs = createRequire(import.meta.url)("node:fs") as typeof import("node:fs");
  const original = fs.readFileSync;
  vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof original>) => {
    if (String(args[0]).endsWith("NotoSans-Regular.ttf")) throw new Error("Unreadable packaged font");
    return original(...args);
  }) as typeof original);
  const { writeInfographics } = await import("../src/core/infographic.js");
  const dir = root();
  writeInfographics(dir, makeConfig(), [article("Readable fallback")], join(dir, "dist"));
  expect(observed).toHaveLength(2);
  expect(observed).toEqual([undefined, undefined]);
});
