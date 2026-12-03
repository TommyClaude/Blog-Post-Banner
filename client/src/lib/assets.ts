// Browser side of the shared renderer: font loading, text measuring and decoded
// images. Everything here is cached for the lifetime of the page.
import { FONT_WEIGHTS, fontUrl, nearestWeight } from '../../../shared/fonts';
import { renderDoc, type RenderEnv } from '../../../shared/render';
import type { BannerDoc } from '../../../shared/schema';
import type { TextMeasurer } from '../../../shared/text';
import { t } from '../i18n';

type Listener = () => void;
const listeners = new Set<Listener>();
let version = 0;

/** Subscribe to "a font or an image finished loading"; pairs with `assetsVersion` in useSyncExternalStore. */
export function subscribeAssets(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function assetsVersion(): number {
  return version;
}

function notify(): void {
  version += 1;
  for (const listener of listeners) listener();
}

// ---------------------------------------------------------------------------
// Fonts

const fontLoads = new Map<string, Promise<void>>();
const widths = new Map<string, number>();

/** Load one weight of a family from the server and make it available to the canvas. */
export function loadFont(family: string, weight: number): Promise<void> {
  const w = nearestWeight(weight);
  const key = `${family}|${w}`;
  let load = fontLoads.get(key);
  if (!load) {
    const face = new FontFace(family, `url(${fontUrl(family, w)})`, { weight: String(w), style: 'normal' });
    load = face.load().then(
      (loaded) => {
        document.fonts.add(loaded);
        // Widths measured with a fallback font are no longer valid.
        widths.clear();
        notify();
      },
      () => {
        fontLoads.delete(key);
      },
    );
    fontLoads.set(key, load);
  }
  return load;
}

export function loadFamily(family: string): Promise<unknown> {
  return Promise.all(FONT_WEIGHTS.map((w) => loadFont(family, w)));
}

export function loadDocFonts(doc: BannerDoc): Promise<unknown> {
  const jobs: Array<Promise<void>> = [];
  for (const el of doc.elements) {
    if (el.type === 'text' || el.type === 'badge') jobs.push(loadFont(el.fontFamily, el.fontWeight));
  }
  return Promise.all(jobs);
}

export function cssFont(family: string, weight: number, sizePx: number): string {
  return `${nearestWeight(weight)} ${sizePx}px "${family}"`;
}

const measureCtx = document.createElement('canvas').getContext('2d')!;
// Older browsers lack CanvasRenderingContext2D.letterSpacing. The cast keeps the check from narrowing the type away.
const hasLetterSpacing = 'letterSpacing' in (measureCtx as object);

export const browserMeasurer: TextMeasurer = {
  width(text, font) {
    const key = `${font.family}|${font.weight}|${font.size}|${font.letterSpacing}|${text}`;
    const cached = widths.get(key);
    if (cached !== undefined) return cached;
    measureCtx.font = cssFont(font.family, font.weight, font.size);
    let width: number;
    if (hasLetterSpacing) {
      measureCtx.letterSpacing = `${font.letterSpacing}px`;
      width = measureCtx.measureText(text).width;
    } else {
      // Same meaning as CSS letter-spacing: extra advance after every character.
      width = measureCtx.measureText(text).width + font.letterSpacing * Array.from(text).length;
    }
    if (widths.size > 5000) widths.clear();
    widths.set(key, width);
    return width;
  },
};

// ---------------------------------------------------------------------------
// Images

interface Slot {
  image: HTMLImageElement | null;
  /** Object URL to release when the slot is dropped. */
  url: string | null;
  done: Promise<void>;
}

const slots = new Map<string, Slot>();
const MAX_SLOTS = 80;

function decode(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image failed to load'));
    img.src = url;
  });
}

function slotFor(key: string, source: () => Promise<{ url: string; revoke: boolean }>): Slot {
  let slot = slots.get(key);
  if (slot) return slot;
  if (slots.size >= MAX_SLOTS) {
    // Drop the oldest entry; it is decoded again if it is ever needed.
    const [oldKey, old] = slots.entries().next().value as [string, Slot];
    slots.delete(oldKey);
    if (old.url) URL.revokeObjectURL(old.url);
  }
  const created: Slot = { image: null, url: null, done: Promise.resolve() };
  created.done = (async () => {
    try {
      const { url, revoke } = await source();
      if (revoke) created.url = url;
      created.image = await decode(url);
    } catch {
      created.image = null;
    }
    notify();
  })();
  slots.set(key, created);
  return created;
}

const fontData = new Map<string, Promise<string>>();

function fontBase64(url: string): Promise<string> {
  let data = fontData.get(url);
  if (!data) {
    data = fetch(url)
      .then((res) => res.arrayBuffer())
      .then((buffer) => {
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(binary);
      });
    fontData.set(url, data);
  }
  return data;
}

/**
 * Turn sanitized SVG markup into an image URL. The image gets an intrinsic size
 * (browsers need one to draw it on a canvas), and the fonts its text uses are
 * embedded, because an SVG drawn as an image cannot use the page's fonts.
 */
async function svgToUrl(svg: string): Promise<{ url: string; revoke: boolean }> {
  let rootEnd = svg.indexOf('>');
  if (rootEnd > 0 && svg[rootEnd - 1] === '/') rootEnd -= 1;
  let rootTag = svg.slice(0, rootEnd);
  let rest = svg.slice(rootEnd);
  const viewBox = /\sviewBox="([^"]+)"/.exec(rootTag)?.[1].trim().split(/[\s,]+/).map(Number);
  if (viewBox && viewBox.length === 4 && viewBox[2] > 0 && viewBox[3] > 0) {
    const k = 2048 / Math.max(viewBox[2], viewBox[3]);
    rootTag += ` width="${Math.round(viewBox[2] * k)}" height="${Math.round(viewBox[3] * k)}"`;
  }
  if (svg.includes('<text') && rest.startsWith('>')) {
    const families = new Set(Array.from(svg.matchAll(/font-family="([^"]+)"/g), (m) => m[1]));
    const weights = new Set<number>([400]);
    for (const m of svg.matchAll(/font-weight="([^"]+)"/g)) {
      weights.add(nearestWeight(m[1] === 'bold' ? 700 : m[1] === 'normal' ? 400 : Number(m[1]) || 400));
    }
    let css = '';
    for (const family of families) {
      for (const weight of weights) {
        const data = await fontBase64(fontUrl(family, weight));
        css += `@font-face{font-family:"${family}";font-weight:${weight};src:url(data:font/ttf;base64,${data}) format("truetype")}`;
      }
    }
    rest = `><style>${css}</style>${rest.slice(1)}`;
  }
  return { url: URL.createObjectURL(new Blob([rootTag + rest], { type: 'image/svg+xml' })), revoke: true };
}

export const browserEnv: RenderEnv = {
  measurer: browserMeasurer,
  font: cssFont,
  image(el) {
    if (el.type === 'svg') return slotFor(`svg:${el.svg}`, () => svgToUrl(el.svg)).image;
    return slotFor(`img:${el.src}`, async () => ({ url: el.src, revoke: false })).image;
  },
  letterSpacing: hasLetterSpacing,
};

/** Resolve once every font and image the document needs has been loaded. */
export async function whenReady(doc: BannerDoc): Promise<void> {
  const jobs: Array<Promise<unknown>> = [loadDocFonts(doc)];
  for (const el of doc.elements) {
    if (el.type === 'svg') jobs.push(slotFor(`svg:${el.svg}`, () => svgToUrl(el.svg)).done);
    else if (el.type === 'image') jobs.push(slotFor(`img:${el.src}`, async () => ({ url: el.src, revoke: false })).done);
  }
  await Promise.all(jobs);
}

/** Render the banner to an image file at `scale` times its nominal size. */
export async function renderToBlob(doc: BannerDoc, scale: number, type: 'image/png' | 'image/jpeg'): Promise<Blob> {
  await whenReady(doc);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(doc.width * scale);
  canvas.height = Math.round(doc.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  renderDoc(ctx, doc, browserEnv);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(t('Không xuất được ảnh')))), type, 0.92);
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** File name made from a banner name: lower case, no diacritics, dashes for everything else. */
export function fileSlug(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'banner';
}
