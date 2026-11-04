export const ACCENT_PALETTE = ["#FF375F", "#FF9F0A", "#0A6CFF", "#1FA971", "#8E5CF7", "#12A5B4"];

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export function isHexColor(value: string): boolean {
  return HEX_COLOR.test(value);
}

export function defaultAccent(key: string): string {
  const hash = [...key].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7);
  return ACCENT_PALETTE[hash % ACCENT_PALETTE.length] ?? "#0A6CFF";
}

const accentKey = (accent: string) => accent.slice(1).toLowerCase();

export function accentAttr(accent: string): string {
  return `data-accent="${accentKey(accent)}"`;
}

export function accentCss(accents: readonly string[]): string {
  const unique = [...new Set(accents.filter(isHexColor).map(accent => accent.toUpperCase()))];
  return unique.map(accent => `[data-accent="${accentKey(accent)}"]{--bk-hub:${accent}}`).join("\n") + "\n";
}
