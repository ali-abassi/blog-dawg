import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Site } from "./site.js";

export interface ImageSize {
  width: number;
  height: number;
}

export const FALLBACK_SIZE: ImageSize = { width: 1200, height: 630 };

function coverUrlPath(cover: string): string {
  return cover.split(/[?#]/, 1)[0] ?? "";
}

function staticUrlPrefix(site: Site): string {
  return site.config.basePath === "" ? "/" : `${site.config.basePath}/`;
}

function isInsideStaticDir(staticDir: string, file: string): boolean {
  const inside = relative(staticDir, file);
  return inside !== "" && inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
}

export function localCoverFile(site: Site, cover: string): string {
  const urlPath = coverUrlPath(cover);
  const prefix = staticUrlPrefix(site);
  if (!urlPath.startsWith(prefix)) return "";
  const localPath = urlPath.slice(prefix.length);
  if (localPath === "") return "";
  const staticDir = resolve(site.root, "static");
  const file = resolve(staticDir, localPath);
  return isInsideStaticDir(staticDir, file) ? file : "";
}

function webpSize(buf: Buffer): ImageSize | null {
  if (buf.toString("ascii", 8, 12) !== "WEBP") return null;
  const chunk = buf.toString("ascii", 12, 16);
  if (chunk === "VP8X") return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
  if (chunk === "VP8L") {
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8 ") return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  return null;
}

function pngSize(buf: Buffer): ImageSize | null {
  if (buf.readUInt32BE(0) !== 0x89504e47) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function isFrameMarker(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
}

function jpegSize(buf: Buffer): ImageSize | null {
  if (buf.readUInt16BE(0) !== 0xffd8) return null;
  let at = 2;
  while (at + 9 < buf.length && buf.readUInt8(at) === 0xff) {
    if (isFrameMarker(buf.readUInt8(at + 1))) return { width: buf.readUInt16BE(at + 7), height: buf.readUInt16BE(at + 5) };
    at += 2 + buf.readUInt16BE(at + 2);
  }
  return null;
}

function nonEmpty(size: ImageSize | null): ImageSize | null {
  return size !== null && size.width > 0 && size.height > 0 ? size : null;
}

export function imageSize(buf: Buffer): ImageSize | null {
  if (buf.length < 32) return null;
  const svg = /<svg\b[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"/.exec(buf.toString("utf8", 0, Math.min(buf.length, 2000)));
  if (svg) return nonEmpty({ width: Number(svg[1]), height: Number(svg[2]) });
  return nonEmpty(webpSize(buf) ?? pngSize(buf) ?? jpegSize(buf));
}

function readCover(site: Site, cover: string): Buffer | null {
  const file = localCoverFile(site, cover);
  if (file === "" || !existsSync(file) || !statSync(file).isFile()) return null;
  return readFileSync(file);
}

export function coverSize(site: Site, cover: string): ImageSize {
  const bytes = readCover(site, cover);
  return (bytes && imageSize(bytes)) ?? FALLBACK_SIZE;
}

export function coverIdentity(site: Site, cover: string): string {
  const bytes = readCover(site, cover);
  return bytes ? createHash("sha1").update(bytes).digest("hex") : cover;
}
