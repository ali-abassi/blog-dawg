import { randomUUID } from "node:crypto";
import { closeSync, existsSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { UsageError, type Flags } from "./shared.js";

export function commandFlags(flags: Flags, command: string, values: string[] = [], booleans: string[] = []): void {
  const scalar = new Set(["root", ...values]), toggle = new Set(["json", ...booleans]);
  for (const key of flags.values.keys()) {
    if (toggle.has(key)) throw new UsageError(`--${key} is a boolean flag without a value.`);
    if (!scalar.has(key)) throw new UsageError(`Unsupported ${command} flag --${key}.`);
  }
  for (const key of flags.bools) {
    if (scalar.has(key)) throw new UsageError(`--${key} needs a value.`);
    if (!toggle.has(key)) throw new UsageError(`Unsupported ${command} flag --${key}.`);
  }
}

export function outputSafety(path: string, directory = false): void {
  const parts = resolve(path).split(sep).filter(Boolean);
  let cursor: string = sep;
  for (let index = 0; index < parts.length; index++) {
    cursor = join(cursor, parts[index]!);
    let stat;
    try { stat = lstatSync(cursor); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    if (stat.isSymbolicLink()) {
      if (cursor === "/tmp" || cursor === "/var") continue;
      throw new UsageError("Output paths must not pass through symlinks.");
    }
    if (index < parts.length - 1 && !stat.isDirectory()) throw new UsageError("An output parent is not a directory.");
    if (index === parts.length - 1 && !(directory ? stat.isDirectory() : stat.isFile())) throw new UsageError(directory ? "Output must be a directory." : "Output must be a regular file.");
  }
}

export function readUtf8File(path: string, limit = 2 * 1024 * 1024): string {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new UsageError("Input must be a regular local file; symlinks are not allowed.");
  if (stat.size > limit) throw new UsageError(`Input exceeds ${limit / (1024 * 1024)} MiB.`);
  const bytes = readFileSync(path);
  if (bytes.length > limit) throw new UsageError("Input changed or exceeded its size limit during reading.");
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\0")) throw new UsageError("Text input must not contain NUL bytes.");
    return text;
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError("Text input must be valid UTF-8.");
  }
}

export function writeNewFile(path: string, contents: string): void {
  outputSafety(path);
  if (existsSync(path)) throw new UsageError(`${path} already exists.`);
  mkdirSync(dirname(path), { recursive: true });
  outputSafety(path);
  const temporary = join(dirname(path), `.blogdawg-new-${randomUUID()}`);
  let descriptor: number | undefined, created = false;
  try {
    descriptor = openSync(temporary, "wx", 0o600); created = true;
    writeFileSync(descriptor, contents);
    closeSync(descriptor); descriptor = undefined;
    outputSafety(path);
    try { linkSync(temporary, path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new UsageError(`${path} already exists.`); throw error; }
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    if (created) unlinkSync(temporary);
  }
}
