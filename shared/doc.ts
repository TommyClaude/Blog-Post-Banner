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

/** Recolour the background, the title, the badge and the accents from a palette entry. */
export function applyPalette(doc: BannerDoc, palette: Palette): BannerDoc {
  return {
    ...doc,
    background: palette.background,
    elements: doc.elements.map((el) => {
      if (el.role === 'title' && el.type === 'text') return { ...el, color: palette.title };
      if (el.role === 'badge' && el.type === 'badge') {
        const alpha = alphaOf(el.fill);
        if (alpha >= 1) return { ...el, fill: palette.badgeFill, color: palette.badgeText };
        const fill = withAlpha(palette.badgeFill, alpha);
        return { ...el, fill, color: readableOn(palette.badgeText, shownOn(fill, palette.background)) };
      }
      if (el.role === 'accent' && el.type === 'shape') return { ...el, fill: palette.badgeText };
      if (el.role === 'accent' && el.type === 'text') return { ...el, color: palette.badgeText };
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

// ---------------------------------------------------------------------------
// Colours

function rgbOf(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

function hexOf(rgb: number[]): string {
  return `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

/** Blend `a` towards `b`; `t` = 0 gives `a`, 1 gives `b`. */
export function mixHex(a: string, b: string, t: number): string {
  const [x, y] = [rgbOf(a), rgbOf(b)];
  return hexOf(x.map((v, i) => v + (y[i] - v) * t));
}

function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Opacity of a "#rrggbb" (1) or "#rrggbbaa" colour, from 0 to 1. */
export function alphaOf(hex: string): number {
  return hex.length === 9 ? Number.parseInt(hex.slice(7, 9), 16) / 255 : 1;
}

/** The colour with the given opacity: "#rrggbb" when fully opaque, "#rrggbbaa" otherwise. */
export function withAlpha(hex: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  const base = hex.slice(0, 7);
  return a >= 1 ? base : `${base}${Math.round(a * 255).toString(16).padStart(2, '0')}`;
}

/** The colour a see-through fill shows on a background. */
export function shownOn(fill: string, background: string): string {
  return mixHex(background.slice(0, 7), fill.slice(0, 7), alphaOf(fill));
}

/** CIE L*a*b* of a "#rrggbb" colour (D65). */
function labOf(hex: string): [number, number, number] {
  const [r, g, b] = rgbOf(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const xyz = [(0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, 0.2126 * r + 0.7152 * g + 0.0722 * b, (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883];
  const [fx, fy, fz] = xyz.map((t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116));
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** How different two colours look (CIE76 ΔE): about 2 is barely visible, 25 and more is clearly another colour. */
function colourDistance(a: string, b: string): number {
  const [x, y] = [labOf(a), labOf(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/**
 * Whether a badge label reads on its box. Light against dark is enough (WCAG's 3:1 for large bold text); so is a
 * clearly different colour, as yellow letters on a white box are even with little light-dark contrast. Light
 * grey on a paler grey is neither.
 */
export function readsOn(color: string, against: string): boolean {
  const [c, a] = [color.slice(0, 7), against.slice(0, 7)];
  const contrast = contrastRatio(c, a);
  return contrast >= 3 || (contrast >= 1.3 && colourDistance(c, a) >= 25);
}

/**
 * The badge label's colour: `color` itself when it reads on the box (the sample banners write it in the banner's
 * own colour), else the same hue made darker on a light box or lighter on a dark one until it does. Hue and
 * saturation stay, so a pale grey becomes a deeper grey of the same tint.
 */
export function readableOn(color: string, against: string): string {
  const base = color.slice(0, 7).toLowerCase();
  const back = against.slice(0, 7);
  if (readsOn(base, back)) return base;
  const [h, s, l] = hslOf(base);
  const darker = luminance(back) > 0.4;
  for (let step = 1; step <= 100; step++) {
    const out = hexOfHsl(h, s, darker ? l - step / 100 : l + step / 100);
    if (readsOn(out, back)) return out;
  }
  return darker ? '#000000' : '#ffffff';
}

function hslOf(hex: string): [number, number, number] {
  const [r, g, b] = rgbOf(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) / 6 : max === g ? ((b - r) / d + 2) / 6 : ((r - g) / d + 4) / 6;
  return [h, s, l];
}

function hexOfHsl(h: number, s: number, lightness: number): string {
  const l = Math.max(0, Math.min(1, lightness));
  if (s === 0) return hexOf([l * 255, l * 255, l * 255]);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  return hexOf([channel(h + 1 / 3), channel(h), channel(h - 1 / 3)].map((v) => v * 255));
}

/** WCAG contrast ratio of two "#rrggbb" colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Contrast below which text of `textColor` stops reading on a banner background. */
const MIN_BACKGROUND_CONTRAST = 1.9;

/** Title colour used on a light background in a style whose titles are white. */
export const DARK_TITLE = '#22252e';

/** A light colour on which white text does not read but dark text does well: it keeps its colour and takes a dark title. */
function wantsDarkTitle(background: string, textColor: string): boolean {
  return luminance(textColor) > 0.5 && contrastRatio(background, textColor) < MIN_BACKGROUND_CONTRAST && contrastRatio(background, DARK_TITLE) >= 4.5;
}

/**
 * Darken a background (or lighten it, under dark text) until text of `textColor` reads on it. A light colour
 * that dark text reads well on (a brand yellow) is left as it is: it takes a dark title instead (paletteForBackground).
 */
export function readableBackground(background: string, textColor: string): string {
  const towards = luminance(textColor) > 0.5 ? '#000000' : '#ffffff';
  let out = background.slice(0, 7).toLowerCase();
  if (wantsDarkTitle(out, textColor)) return out;
  for (let i = 0; i < 12 && contrastRatio(out, textColor) < MIN_BACKGROUND_CONTRAST; i++) out = mixHex(out, towards, 0.08);
  return out;
}

/** A deep, saturated colour of the same hue as `hex`: an accent that reads on a pale background of that hue. */
export function accentOf(hex: string): string {
  const [r, g, b] = rgbOf(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  // A grey background has no hue to deepen; it gets a dark slate.
  if (d < 0.02) return '#3b4a6b';
  const h = (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6;
  const s = 0.75;
  const l = 0.33;
  const q = l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    const k = (t + 1) % 1;
    return k < 1 / 6 ? p + (q - p) * 6 * k : k < 1 / 2 ? q : k < 2 / 3 ? p + (q - p) * (2 / 3 - k) * 6 : p;
  };
  return hexOf([channel(h + 1 / 3), channel(h), channel(h - 1 / 3)].map((v) => v * 255));
}

/**
 * The palette for a background colour: the style's own entry when the colour is
 * one of its palettes, otherwise one built the way the palettes are (the badge
 * is a very light tint of the background and its label takes the background colour).
 */
export function paletteForBackground(background: string, palettes: Palette[], titleColor = '#ffffff'): Palette {
  const bg = background.slice(0, 7).toLowerCase();
  const known = palettes.find((p) => p.background.toLowerCase() === bg);
  if (known) return known;
  // A style whose category label has no box (its fill is the background) pairs a pale background with a deep accent of the same hue.
  const boxless = palettes.length > 0 && palettes.every((p) => p.badgeFill.toLowerCase() === p.background.toLowerCase());
  if (boxless) return { background: bg, title: titleColor, badgeFill: bg, badgeText: accentOf(bg) };
  // A light brand colour keeps its colour: the title turns dark and the badge is white with a dark label.
  // The badge label takes the background's colour, as on the sample banners, deepened (or lightened) until it reads on the box.
  if (wantsDarkTitle(bg, titleColor)) return { background: bg, title: DARK_TITLE, badgeFill: '#ffffff', badgeText: readableOn(bg, '#ffffff') };
  const light = luminance(titleColor) > 0.5;
  const badgeFill = mixHex(bg, light ? '#ffffff' : '#000000', 0.9);
  return { background: bg, title: titleColor, badgeFill, badgeText: readableOn(bg, badgeFill) };
}

/**
 * Put a plate behind a picture, or take it away. The box grows by the plate's padding on each side, so the
 * picture itself keeps its size and place; taking the plate away shrinks the box back.
 */
export function withPlate<T extends { x: number; y: number; w: number; h: number; plate?: { fill: string; padding: number; radius: number } }>(
  el: T,
  on: boolean,
  fill = '#ffffff',
): T {
  const r = (n: number) => Math.round(n * 100) / 100;
  if (!on) {
    if (!el.plate) return el;
    const p = el.plate.padding;
    const { plate: _gone, ...rest } = el;
    return { ...rest, x: r(el.x + p), y: r(el.y + p), w: r(Math.max(1, el.w - 2 * p)), h: r(Math.max(1, el.h - 2 * p)) } as T;
  }
  if (el.plate) return { ...el, plate: { ...el.plate, fill } };
  // Room around the picture in proportion to its shorter side, like the sample banners' white logo cards.
  const padding = Math.round(Math.min(28, Math.max(10, Math.min(el.w, el.h) * 0.28)));
  return { ...el, x: r(el.x - padding), y: r(el.y - padding), w: r(el.w + 2 * padding), h: r(el.h + 2 * padding), plate: { fill, padding, radius: Math.round(padding * 1.1) } };
}
