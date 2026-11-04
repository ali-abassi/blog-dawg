import { lstatSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import ignore from "ignore";
import { safeOutputFile } from "./files.js";

export type CloudflareTier = "free" | "paid";
export const CLOUDFLARE_ASSET_BYTES = 25 * 1024 * 1024;
export interface CloudflareAsset { path: string; relative: string; bytes: number }
export interface CloudflareCapacity {
  plan: CloudflareTier;
  files: number;
  totalBytes: number;
  largestFile: { path: string; bytes: number } | null;
  limits: { files: number; fileBytes: number; staticRedirects: number; redirectCharacters: number };
}

export function scanCloudflareAssets(out: string, ignoreText: string): CloudflareAsset[] {
  const root = resolve(out), ignored = ignore().add(["/.assetsignore", "/_headers", "/_redirects", ...ignoreText.split("\n")]), files: CloudflareAsset[] = [];
  let directories = 0;
  function walk(relative: string, depth: number): void {
    if (depth > 128 || ++directories > 100000) throw new Error("Cloudflare asset traversal exceeds directory safety bounds.");
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      if (ignored.ignores(`${rel}${entry.isDirectory() ? "/" : ""}`)) continue;
      const path = join(root, rel), stat = lstatSync(path);
      if (stat.isSymbolicLink()) throw new Error(`Cloudflare assets must not contain included symlinks: ${rel}`);
      if (stat.isDirectory()) walk(rel, depth + 1);
      else if (stat.isFile()) { safeOutputFile(path); files.push({ path, relative: rel, bytes: stat.size }); }
      else throw new Error(`Cloudflare assets must be regular files: ${rel}`);
    }
  }
  walk("", 0);
  return files;
}

export function assertCloudflareCapacity(assets: CloudflareAsset[], plan: string = "free"): CloudflareCapacity {
  if (plan !== "free" && plan !== "paid") throw new Error("Cloudflare --plan must be free or paid; selecting paid never changes the account plan.");
  const limits = { files: plan === "paid" ? 100000 : 20000, fileBytes: CLOUDFLARE_ASSET_BYTES, staticRedirects: 2000, redirectCharacters: 1000 };
  if (assets.length > limits.files) throw new Error(`Cloudflare ${plan} asset limit exceeded: ${assets.length.toLocaleString("en-US")} files; limit ${limits.files.toLocaleString("en-US")}. Reduce the output or choose a deployment plan the account already has.`);
  let totalBytes = 0, largestFile: CloudflareCapacity["largestFile"] = null;
  for (const file of assets) {
    if (file.bytes > limits.fileBytes) throw new Error(`Cloudflare asset exceeds 25 MiB: ${file.relative} (${file.bytes} bytes). Move large media to suitable object or media storage.`);
    totalBytes += file.bytes;
    if (!largestFile || file.bytes > largestFile.bytes) largestFile = { path: file.relative, bytes: file.bytes };
  }
  return { plan, files: assets.length, totalBytes, largestFile, limits };
}

export function assertCloudflareRedirectCapacity(text: string): { static: number; dynamic: number; total: number } {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith("#"));
  if (lines.some(line => line.length > 1000)) throw new Error("Cloudflare redirect rules must not exceed 1,000 characters.");
  const dynamic = lines.filter(line => /[*:]/.test(line.split(/\s+/, 1)[0]!)).length, fixed = lines.length - dynamic;
  if (fixed > 2000 || dynamic > 100 || lines.length > 2100) throw new Error("Cloudflare _redirects exceeds the limit of 2,000 static and 100 dynamic rules.");
  return { static: fixed, dynamic, total: lines.length };
}
