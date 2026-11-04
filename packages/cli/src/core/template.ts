import { escapeHtml } from "./util.js";

export type TemplateValue = string | TemplateValue[] | { [key: string]: TemplateValue | undefined };
export type TemplateContext = { [key: string]: TemplateValue | undefined };

type FoundTag =
  | { kind: "raw"; key: string; start: number; end: number }
  | { kind: "tag"; token: string; start: number; end: number };

function topDot(stack: TemplateContext[]): TemplateValue | undefined {
  const top = stack[stack.length - 1];
  if (!top) return undefined;
  return top["."];
}

function lookup(stack: TemplateContext[], key: string): TemplateValue | undefined {
  if (key === ".") return topDot(stack);
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    const frame = stack[index];
    if (frame && key in frame) return frame[key];
  }
  return undefined;
}

function findTag(source: string, index: number): FoundTag | null {
  const raw = source.indexOf("{{{", index);
  const tag = source.indexOf("{{", index);
  if (tag === -1) return null;
  if (raw === tag) return rawTag(source, raw);
  return braceTag(source, tag);
}

function rawTag(source: string, at: number): FoundTag {
  const end = source.indexOf("}}}", at + 3);
  if (end === -1) throw new Error("template: unclosed {{{ tag.");
  return { kind: "raw", key: source.slice(at + 3, end).trim(), start: at, end: end + 3 };
}

function braceTag(source: string, at: number): FoundTag {
  const end = source.indexOf("}}", at + 2);
  if (end === -1) throw new Error("template: unclosed {{ tag.");
  return { kind: "tag", token: source.slice(at + 2, end).trim(), start: at, end: end + 2 };
}

function applyRaw(stack: TemplateContext[], found: FoundTag & { kind: "raw" }): string {
  const value = lookup(stack, found.key);
  return typeof value === "string" ? value : "";
}

function applyTag(source: string, stack: TemplateContext[], found: FoundTag): { html: string; next: number } | null {
  if (found.kind === "raw") return { html: applyRaw(stack, found), next: found.end };
  if (found.token.startsWith("#")) return applySection(source, stack, found);
  if (found.token.startsWith("/")) return null;
  const value = lookup(stack, found.token);
  return { html: typeof value === "string" ? escapeHtml(value) : "", next: found.end };
}

function tagDepth(found: FoundTag): number {
  if (found.kind !== "tag") return 0;
  if (found.token.startsWith("#")) return 1;
  if (found.token.startsWith("/")) return -1;
  return 0;
}

function captureSection(source: string, start: number): { raw: string; next: number } {
  let depth = 1;
  let index = start;
  while (index < source.length) {
    const found = findTag(source, index);
    if (found === null) throw new Error("template: unclosed {{# section.");
    depth += tagDepth(found);
    if (depth === 0) return { raw: source.slice(start, found.start), next: found.end };
    index = found.end;
  }
  throw new Error("template: unclosed {{# section.");
}

function applySection(source: string, stack: TemplateContext[], found: FoundTag & { kind: "tag" }): { html: string; next: number } {
  const inner = captureSection(source, found.end);
  return { html: expandSection(found.token.slice(1).trim(), inner.raw, stack), next: inner.next };
}

function renderSection(source: string, stack: TemplateContext[], start: number): { html: string; next: number } {
  let html = "";
  let index = start;
  while (index < source.length) {
    const found = findTag(source, index);
    if (found === null) return { html: html + source.slice(index), next: source.length };
    html += source.slice(index, found.start);
    const step = applyTag(source, stack, found);
    if (step === null) return { html, next: found.end };
    html += step.html;
    index = step.next;
  }
  return { html, next: index };
}

function expandScalar(value: TemplateValue | undefined, inner: string, stack: TemplateContext[]): string {
  if (typeof value === "string" && value !== "") return renderSection(inner, stack, 0).html;
  return "";
}

function expandSection(key: string, inner: string, stack: TemplateContext[]): string {
  const value = lookup(stack, key);
  if (Array.isArray(value)) return value.map((item) => expandItem(item, inner, stack)).join("");
  if (typeof value === "object" && value !== null) return renderSection(inner, [...stack, value], 0).html;
  return expandScalar(value, inner, stack);
}

function expandItem(item: TemplateValue, inner: string, stack: TemplateContext[]): string {
  if (typeof item === "string") return renderSection(inner, [...stack, { ".": item }], 0).html;
  if (Array.isArray(item)) return item.map((entry) => expandItem(entry, inner, stack)).join("");
  return renderSection(inner, [...stack, item], 0).html;
}

export function renderTemplate(source: string, context: TemplateContext): string {
  return renderSection(source, [context], 0).html;
}

export function compose(pattern: string, data: Record<string, string>): string {
  return pattern.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key: string) => data[key] ?? "");
}
