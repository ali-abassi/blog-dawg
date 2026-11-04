import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, parse, resolve } from "node:path";

export function safeOutputFile(path: string): string {
  const file = resolve(path), root = parse(file).root;
  let cursor = root;
  for (const part of file.slice(root.length).split(/[\\/]/)) {
    cursor = join(cursor, part);
    let stat;
    try { stat = lstatSync(cursor); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    if (stat.isSymbolicLink()) { if (cursor === "/tmp" || cursor === "/var") continue; throw new Error(`Output must not traverse a symlink: ${cursor}`); }
    if (cursor !== file && !stat.isDirectory()) throw new Error(`Output parent is not a directory: ${cursor}`);
    if (cursor === file && !stat.isFile()) throw new Error(`Output must be a regular file: ${cursor}`);
  }
  return file;
}

export function readConfigText(path: string, maximum = 2 * 1024 * 1024): string | undefined {
  safeOutputFile(path);
  let descriptor: number;
  try { descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || stat.size > maximum) throw new Error(`${path}: configuration must be a regular file under ${maximum} bytes.`);
    let bytes = Buffer.alloc(Math.min(maximum + 1, stat.size + 1));
    let count = 0;
    for (;;) {
      if (count === bytes.length) {
        const larger = Buffer.alloc(Math.min(maximum + 1, Math.max(bytes.length * 2, 4096)));
        bytes.copy(larger); bytes = larger;
      }
      const read = readSync(descriptor, bytes, count, bytes.length - count, null);
      if (read === 0) break;
      count += read;
      if (count > maximum) throw new Error(`${path}: configuration exceeds ${maximum} bytes.`);
    }
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, count)); }
    catch { throw new Error(`${path}: configuration must contain valid UTF-8.`); }
  } finally { closeSync(descriptor); }
}

export function writeConfigText(path: string, text: string, maximum = 2 * 1024 * 1024): void {
  if (Buffer.byteLength(text) > maximum) throw new Error(`Configuration output exceeds ${maximum} bytes.`);
  const file = safeOutputFile(path), original = readConfigText(file, maximum), temporary = join(dirname(file), `.blogdawg-${randomUUID()}.tmp`);
  let descriptor: number | undefined;
  try {
    descriptor = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    writeFileSync(descriptor, text); fsyncSync(descriptor); closeSync(descriptor); descriptor = undefined;
    safeOutputFile(file);
    if (readConfigText(file, maximum) !== original) throw new Error("Configuration changed while writing; retry the operation.");
    renameSync(temporary, file);
  } finally { if (descriptor !== undefined) closeSync(descriptor); rmSync(temporary, { force: true }); }
}

export function directoryIdentity(path: string): string { const stat = statSync(path, { bigint: true }); return `${stat.dev}:${stat.ino}`; }
export function ancestorIdentities(path: string): Set<string> {
  const identities = new Set<string>();
  for (let cursor = resolve(path);;) {
    identities.add(directoryIdentity(cursor));
    const parent = dirname(cursor); if (parent === cursor) return identities; cursor = parent;
  }
}
