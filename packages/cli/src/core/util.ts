export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/'/g, "&#39;");
}

const LS = String.fromCharCode(8232);
const PS = String.fromCharCode(8233);

export function escapeJsonLd(json: string): string {
  return json.split("<").join("\\u003c").split(">").join("\\u003e").split(LS).join("\\u2028").split(PS).join("\\u2029");
}

export function at<T>(list: readonly T[], index: number, fallback: T): T {
  const value = list[index];
  if (value === undefined) return fallback;
  return value;
}

export function localDate(now = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function slugifyText(value: string): string {
  return value
    .toLowerCase()
    .replace(/['']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function tokensOf(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

function emptyJaccard(a: readonly string[], b: readonly string[]): number | null {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  return null;
}

export function jaccard(a: readonly string[], b: readonly string[]): number {
  const empty = emptyJaccard(a, b);
  if (empty !== null) return empty;
  const setA = new Set(a);
  const setB = new Set(b);
  let shared = 0;
  for (const token of setA) {
    if (setB.has(token)) shared += 1;
  }
  return shared / (setA.size + setB.size - shared);
}

export function countWords(html: string): number {
  return html
    .replace(/<[^>]+>/g, " ")
    .split(/\s+/)
    .filter((word) => /[A-Za-z0-9]/.test(word)).length;
}

export function boundText(value: string, maximum: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= maximum) return text;
  const shortened = text.slice(0, maximum - 1);
  const boundary = shortened.lastIndexOf(" ");
  const end = boundary > 0 ? shortened.slice(0, boundary) : shortened;
  return `${end.trimEnd()}…`;
}
