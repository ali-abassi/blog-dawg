const FRONT_MATTER = /^---\n([\s\S]*?)\n---\n/;
const FIELD = /^([a-zA-Z]+):\s*(.*)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG = /^[a-z0-9-]+$/;

export interface Matter {
  fields: Map<string, string>;
  body: string;
}

function setField(fields: Map<string, string>, line: string, where: string): void {
  if (line.trim() === "") return;
  const field = FIELD.exec(line);
  if (!field) throw new Error(`${where}: bad front matter line "${line}".`);
  fields.set(field[1] ?? "", (field[2] ?? "").trim());
}

export function splitMatter(source: string, where: string): Matter {
  const normalized = source.replace(/\r\n?/g, "\n");
  const match = FRONT_MATTER.exec(normalized);
  if (!match) throw new Error(`${where}: missing front matter.`);
  const fields = new Map<string, string>();
  for (const line of (match[1] ?? "").split("\n")) setField(fields, line, where);
  return { fields, body: normalized.slice(match[0].length) };
}

export function required(fields: Map<string, string>, key: string, where: string): string {
  const value = fields.get(key);
  if (!value) throw new Error(`${where}: front matter needs "${key}".`);
  return value;
}

export function listOf(fields: Map<string, string>, key: string): string[] {
  const value = fields.get(key);
  if (!value) return [];
  return [...new Set(value.split(",").map((entry) => entry.trim()).filter((entry) => entry !== ""))];
}

export function isoDate(value: string, where: string): string {
  if (!DATE.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) throw new Error(`${where}: dates are YYYY-MM-DD, got "${value}".`);
  return value;
}

export function checkSlug(slug: string, where: string): void {
  if (!SLUG.test(slug)) throw new Error(`${where}: file names are lowercase words joined by hyphens.`);
}
