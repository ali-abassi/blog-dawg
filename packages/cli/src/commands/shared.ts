const BOOLEAN_FLAGS = new Set(["protect-directories", "json", "help", "strict", "force", "dry-run", "replace", "build", "collect-leads", "emit-robots", "refresh-source", "verify", "skip-robots", "from-posts", "all", "submit", "draft-only", "skip-images", "refresh-ideas", "keep-logo"]);

export interface Flags {
  values: Map<string, string>;
  bools: Set<string>;
}

export function first(items: string[], fallback: string): string {
  const value = items[0];
  if (value === undefined) return fallback;
  return value;
}

function parseFlag(argv: string[], index: number, values: Map<string, string>, bools: Set<string>): number {
  const arg = argv[index] ?? "";
  const cut = arg.indexOf("=");
  if (cut !== -1) {
    const key = arg.slice(2, cut), value = arg.slice(cut + 1);
    if (BOOLEAN_FLAGS.has(key)) {
      if (value !== "true" && value !== "false") throw new UsageError(`--${key} expects true or false.`);
      if (value === "true") bools.add(key);
      else bools.delete(key);
    } else values.set(key, value);
    return index + 1;
  }
  if (BOOLEAN_FLAGS.has(arg.slice(2))) {
    bools.add(arg.slice(2));
    return index + 1;
  }
  const next = argv[index + 1];
  if (next !== undefined && !next.startsWith("--")) {
    values.set(arg.slice(2), next);
    return index + 2;
  }
  bools.add(arg.slice(2));
  return index + 1;
}

function parseOne(argv: string[], index: number, positional: string[], values: Map<string, string>, bools: Set<string>): number {
  const arg = argv[index] ?? "";
  if (!arg.startsWith("--")) {
    positional.push(arg);
    return index + 1;
  }
  return parseFlag(argv, index, values, bools);
}

export function parseArgs(argv: string[]): { positional: string[]; flags: Flags } {
  const positional: string[] = [];
  const values = new Map<string, string>();
  const bools = new Set<string>();
  let index = 0;
  while (index < argv.length) {
    if (argv[index] === "--") { positional.push(...argv.slice(index + 1)); break; }
    index = parseOne(argv, index, positional, values, bools);
  }
  return { positional, flags: { values, bools } };
}

export function flag(flags: Flags, key: string, fallback = ""): string {
  return flags.values.get(key) ?? fallback;
}

export function hasFlag(flags: Flags, key: string): boolean {
  return flags.bools.has(key);
}

export function requireFlag(flags: Flags, key: string, command: string): string {
  const value = flags.values.get(key);
  if (value === undefined || value === "") throw new UsageError(`${command} needs --${key} <value>.`);
  return value;
}

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

export interface Envelope {
  ok: boolean;
  command: string;
  data: Record<string, unknown>;
  warnings: string[];
  errors: { code: string; message: string; path: string }[];
}

export function envelope(command: string): Envelope {
  return { ok: true, command, data: {}, warnings: [], errors: [] };
}

export function say(json: boolean, line: string): void {
  if (!json) console.log(line);
}

export function resolveRoot(flags: Flags): string {
  return flag(flags, "root", process.cwd());
}
