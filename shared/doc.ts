// Small pure helpers for working with banner documents.
import type { BannerDoc, BannerElement, Palette, Role } from './schema';

export function cloneDoc<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** Short random id that is unique within `doc`. */
export function newElementId(doc: BannerDoc, prefix = 'el'): string {
  const taken = new Set(doc.elements.map((e) => e.id));
  for (;;) {
    let id = `${prefix}_`;
    for (let i = 0; i < 6; i++) id += ID_ALPHABET[Math.floor(Math.random() * ID_ALPHABET.length)];
    if (!taken.has(id)) return id;
  }
}

export function findByRole<R extends Role>(doc: BannerDoc, role: R): BannerElement | undefined {
  return doc.elements.find((e) => e.role === role);
}

export function findById(doc: BannerDoc, id: string): BannerElement | undefined {
  return doc.elements.find((e) => e.id === id);
}

export function replaceElement(doc: BannerDoc, id: string, next: BannerElement): BannerDoc {
  return { ...doc, elements: doc.elements.map((e) => (e.id === id ? next : e)) };
}

/** Recolour the background, the title and the badge from a palette entry. */
export function applyPalette(doc: BannerDoc, palette: Palette): BannerDoc {
  return {
    ...doc,
    background: palette.background,
    elements: doc.elements.map((el) => {
      if (el.role === 'title' && el.type === 'text') return { ...el, color: palette.title };
      if (el.role === 'badge' && el.type === 'badge') return { ...el, fill: palette.badgeFill, color: palette.badgeText };
      return el;
    }),
  };
}

/** Index of the palette the document currently uses, or -1 when it was customised. */
export function matchPalette(doc: BannerDoc, palettes: Palette[]): number {
  const bg = doc.background.toLowerCase();
  return palettes.findIndex((p) => p.background.toLowerCase() === bg);
}

/** Parse the colour forms people type or paste into "#rrggbb" / "#rrggbbaa". */
export function normalizeHex(input: string): string | null {
  const s = input.trim().toLowerCase();
  let m = /^#?([0-9a-f]{3})$/.exec(s);
  if (m) return `#${m[1][0]}${m[1][0]}${m[1][1]}${m[1][1]}${m[1][2]}${m[1][2]}`;
  m = /^#?([0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (m) return `#${m[1]}`;
  m = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(s);
  if (m) {
    const ch = [m[1], m[2], m[3]].map((v) => Math.min(255, Number(v)));
    let out = `#${ch.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    if (m[4] !== undefined) {
      const a = m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
      if (Number.isFinite(a) && a < 1) out += Math.round(Math.max(0, a) * 255).toString(16).padStart(2, '0');
    }
    return out;
  }
  return null;
}

/** Distinct "#rrggbb" colours used in sanitized SVG markup, most used first. */
export function svgColors(svg: string): string[] {
  const counts = new Map<string, number>();
  for (const m of svg.matchAll(/#[0-9a-fA-F]{6}\b/g)) {
    const c = m[0].toLowerCase();
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}

export function replaceSvgColor(svg: string, from: string, to: string): string {
  const pattern = new RegExp(`${from.replace('#', '#')}\\b`, 'gi');
  return svg.replace(pattern, to.toLowerCase());
}
