// SVG handling on the server: an allow-list sanitizer for artwork that comes from
// the AI or from uploads, plus rasterization helpers used to validate artwork,
// measure what it actually paints and render previews.
import { DOMParser } from 'linkedom';
import { Resvg } from '@resvg/resvg-js';
import { DEFAULT_FONT_FAMILY, FONT_FAMILIES, isKnownFont } from '../../shared/fonts';
import type { Box } from '../../shared/schema';
import { fontFilesFor } from './fonts';

export class SvgError extends Error {}

const MAX_SOURCE_LENGTH = 300_000;
const MAX_ELEMENTS = 5000;
const MAX_DEPTH = 48;

const ALLOWED_ELEMENTS = new Set([
  'svg', 'g', 'defs', 'symbol', 'use',
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan',
  'linearGradient', 'radialGradient', 'stop', 'pattern',
  'clipPath', 'mask',
  'filter', 'feGaussianBlur', 'feOffset', 'feMerge', 'feMergeNode', 'feFlood', 'feComposite', 'feBlend',
  'feColorMatrix', 'feDropShadow', 'feMorphology', 'feComponentTransfer', 'feFuncA', 'feFuncR', 'feFuncG', 'feFuncB',
]);

/** Elements that carry no artwork; they are removed without complaint. */
const SILENTLY_DROPPED = new Set(['title', 'desc', 'metadata']);

const TEXT_CONTAINERS = new Set(['text', 'tspan']);

const COLOR_ATTRIBUTES = new Set(['fill', 'stroke', 'stop-color', 'flood-color', 'color']);
const OPACITY_FOR_COLOR: Record<string, string> = {
  fill: 'fill-opacity',
  stroke: 'stroke-opacity',
  'stop-color': 'stop-opacity',
  'flood-color': 'flood-opacity',
};
const URL_ATTRIBUTES = new Set(['fill', 'stroke', 'clip-path', 'mask', 'filter']);

const ALLOWED_ATTRIBUTES = new Set([
  'id', 'transform', 'opacity', 'visibility', 'display',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit', 'clip-path', 'clip-rule', 'mask', 'filter', 'color',
  'paint-order', 'vector-effect', 'mix-blend-mode',
  'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'letter-spacing',
  'stop-color', 'stop-opacity', 'flood-color', 'flood-opacity',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'd', 'points', 'dx', 'dy', 'pathLength',
  'viewBox', 'preserveAspectRatio',
  'gradientUnits', 'gradientTransform', 'spreadMethod', 'offset', 'fx', 'fy', 'fr', 'href',
  'patternUnits', 'patternContentUnits', 'patternTransform', 'clipPathUnits', 'maskUnits', 'maskContentUnits',
  'filterUnits', 'primitiveUnits', 'stdDeviation', 'in', 'in2', 'result', 'mode', 'operator', 'k1', 'k2', 'k3', 'k4',
  'values', 'type', 'tableValues', 'slope', 'intercept', 'amplitude', 'exponent', 'radius', 'color-interpolation-filters', 'edgeMode',
]);

/** CSS properties that may be lifted out of a style="" attribute into presentation attributes. */
const STYLE_PROPERTIES = new Set([
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit', 'clip-path', 'clip-rule', 'mask', 'filter', 'color', 'opacity',
  'paint-order', 'mix-blend-mode', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline',
  'letter-spacing', 'stop-color', 'stop-opacity', 'flood-color', 'flood-opacity', 'visibility', 'display',
]);

const NAMED_COLORS: Record<string, string> = Object.fromEntries(
  (
    'aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 black:000000 ' +
    'blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00 ' +
    'chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b darkcyan:008b8b ' +
    'darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b darkmagenta:8b008b darkolivegreen:556b2f ' +
    'darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b darkslategray:2f4f4f ' +
    'darkslategrey:2f4f4f darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff dimgray:696969 dimgrey:696969 ' +
    'dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff ' +
    'gold:ffd700 goldenrod:daa520 gray:808080 green:008000 greenyellow:adff2f grey:808080 honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c ' +
    'indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd lightblue:add8e6 ' +
    'lightcoral:f08080 lightcyan:e0ffff lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 ' +
    'lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899 lightslategrey:778899 lightsteelblue:b0c4de ' +
    'lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa mediumblue:0000cd ' +
    'mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee mediumspringgreen:00fa9a mediumturquoise:48d1cc ' +
    'mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead navy:000080 ' +
    'oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa palegreen:98fb98 ' +
    'paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6 ' +
    'purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460 ' +
    'seagreen:2e8b57 seashell:fff5ee sienna:a0522d silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd slategray:708090 slategrey:708090 ' +
    'snow:fffafa springgreen:00ff7f steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee ' +
    'wheat:f5deb3 white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32'
  )
    .split(' ')
    .map((pair) => pair.split(':') as [string, string]),
);

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/**
 * Normalize a CSS colour to "#rrggbb" plus an alpha. Returns null for values
 * that are not plain colours (none, currentColor, url(#id), inherit ...).
 */
export function parseCssColor(value: string): { hex: string; alpha: number } | null {
  const v = value.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(v);
  if (m) {
    const h = m[1];
    if (h.length === 3 || h.length === 4) {
      const alpha = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return { hex: `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`, alpha };
    }
    if (h.length === 6) return { hex: `#${h}`, alpha: 1 };
    if (h.length === 8) return { hex: `#${h.slice(0, 6)}`, alpha: parseInt(h.slice(6), 16) / 255 };
    return null;
  }
  if (v === 'transparent') return { hex: '#000000', alpha: 0 };
  if (NAMED_COLORS[v]) return { hex: `#${NAMED_COLORS[v]}`, alpha: 1 };
  m = /^(rgb|hsl)a?\(([^)]*)\)$/.exec(v);
  if (m) {
    const parts = m[2].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const num = (s: string, scale: number) => (s.endsWith('%') ? (parseFloat(s) / 100) * scale : parseFloat(s));
    const alpha = parts[3] !== undefined ? Math.max(0, Math.min(1, num(parts[3], 1))) : 1;
    let rgb: [number, number, number];
    if (m[1] === 'rgb') {
      rgb = [num(parts[0], 255), num(parts[1], 255), num(parts[2], 255)];
    } else {
      const hue = ((parseFloat(parts[0]) % 360) + 360) % 360;
      rgb = hslToRgb(hue, Math.max(0, Math.min(1, parseFloat(parts[1]) / 100)), Math.max(0, Math.min(1, parseFloat(parts[2]) / 100)));
    }
    if (rgb.some((c) => !Number.isFinite(c)) || !Number.isFinite(alpha)) return null;
    return { hex: `#${hex2(rgb[0])}${hex2(rgb[1])}${hex2(rgb[2])}`, alpha };
  }
  return null;
}

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const URL_REF_RE = /^url\(\s*['"]?#([A-Za-z_][\w:.-]*)['"]?\s*\)\s*(.*)$/;

function cleanUrlValue(value: string): string | null {
  const m = URL_REF_RE.exec(value.trim());
  if (!m) return null;
  const fallback = m[2] ? parseCssColor(m[2]) : null;
  return fallback ? `url(#${m[1]}) ${fallback.hex}` : `url(#${m[1]})`;
}

function cleanFontFamily(value: string, defaultFont: string): string {
  for (const part of value.split(',')) {
    const name = part.trim().replace(/^['"]|['"]$/g, '');
    const known = FONT_FAMILIES.find((f) => f.family.toLowerCase() === name.toLowerCase());
    if (known) return known.family;
  }
  return defaultFont;
}

function parseStyleAttribute(style: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const decl of style.split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const value = decl.slice(i + 1).replace(/!important/i, '').trim();
    if (prop && value && STYLE_PROPERTIES.has(prop)) out.push([prop, value]);
  }
  return out;
}

interface SanitizeState {
  count: number;
  defaultFont: string;
}

function sanitizeAttributes(el: any, tag: string, isRoot: boolean, state: SanitizeState): Map<string, string> {
  const raw = new Map<string, string>();
  for (const attr of Array.from(el.attributes ?? []) as Array<{ name: string; value: string }>) {
    let name = attr.name;
    if (name === 'xlink:href') name = 'href';
    raw.set(name, String(attr.value ?? ''));
  }
  // A style="" declaration wins over the presentation attribute of the same name.
  const style = raw.get('style');
  if (style) for (const [prop, value] of parseStyleAttribute(style)) raw.set(prop, value);

  // Fold the alpha of rgba()/#rrggbbaa colours into the matching *-opacity
  // attribute, so every colour in the output is a plain "#rrggbb".
  for (const [name, opacityAttr] of Object.entries(OPACITY_FOR_COLOR)) {
    const color = parseCssColor(raw.get(name) ?? '');
    if (!color || color.alpha >= 1) continue;
    const existing = parseFloat(raw.get(opacityAttr) ?? '1');
    const combined = (Number.isFinite(existing) ? existing : 1) * color.alpha;
    raw.set(opacityAttr, String(Math.round(combined * 1000) / 1000));
  }

  const out = new Map<string, string>();
  for (const [name, original] of raw) {
    if (!ALLOWED_ATTRIBUTES.has(name)) continue;
    if ((name === 'width' || name === 'height') && isRoot) continue;
    let value = original.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
    if (!value || value.length > 120_000) continue;
    if (/javascript:|data:|expression\(|@import/i.test(value)) continue;

    if (name === 'href') {
      if (!/^#[A-Za-z_][\w:.-]*$/.test(value)) continue;
    } else if (value.toLowerCase().includes('url(')) {
      if (!URL_ATTRIBUTES.has(name)) continue;
      const cleaned = cleanUrlValue(value);
      if (!cleaned) continue;
      value = cleaned;
    } else if (COLOR_ATTRIBUTES.has(name)) {
      const color = parseCssColor(value);
      if (color) value = color.hex;
      else if (!/^(none|currentcolor|inherit|context-fill|context-stroke)$/i.test(value)) continue;
    } else if (name === 'font-family') {
      value = cleanFontFamily(value, state.defaultFont);
    } else if (name === 'id') {
      if (!/^[A-Za-z_][\w:.-]*$/.test(value)) continue;
    }
    out.set(name, value);
  }
  // Text always names a font we ship, so it renders the same everywhere.
  if (tag === 'text' && !out.has('font-family')) out.set('font-family', state.defaultFont);
  return out;
}

function serializeElement(el: any, depth: number, state: SanitizeState, isRoot: boolean): string {
  const tag: string = el.localName ?? el.tagName;
  if (SILENTLY_DROPPED.has(tag)) return '';
  if (!ALLOWED_ELEMENTS.has(tag) || (tag === 'svg' && !isRoot)) return '';
  if (depth > MAX_DEPTH) throw new SvgError('SVG lồng quá sâu');
  if (++state.count > MAX_ELEMENTS) throw new SvgError('SVG có quá nhiều phần tử');

  const attrs = sanitizeAttributes(el, tag, isRoot, state);
  if (isRoot) attrs.delete('id');
  let open = `<${tag}`;
  if (isRoot) open += ' xmlns="http://www.w3.org/2000/svg"';
  for (const [name, value] of attrs) open += ` ${name}="${escapeAttr(value)}"`;

  let inner = '';
  for (const child of Array.from(el.childNodes ?? []) as any[]) {
    if (child.nodeType === 1) {
      inner += serializeElement(child, depth + 1, state, false);
    } else if ((child.nodeType === 3 || child.nodeType === 4) && TEXT_CONTAINERS.has(tag)) {
      inner += escapeText(String(child.textContent ?? child.data ?? ''));
    }
  }
  return inner ? `${open}>${inner}</${tag}>` : `${open}/>`;
}

export interface SanitizedSvg {
  svg: string;
  viewBox: Box;
}

export function parseViewBox(value: string | null | undefined): Box | null {
  if (!value) return null;
  const n = value.trim().split(/[\s,]+/).map(Number);
  if (n.length !== 4 || n.some((v) => !Number.isFinite(v)) || n[2] <= 0 || n[3] <= 0) return null;
  return { x: n[0], y: n[1], w: n[2], h: n[3] };
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);

export function formatViewBox(box: Box): string {
  return `${fmt(box.x)} ${fmt(box.y)} ${fmt(box.w)} ${fmt(box.h)}`;
}

/**
 * Rebuild SVG markup from an allow-list of elements and attributes. Scripts,
 * styles, external references, images and event handlers never survive; colours
 * come out as "#rrggbb" so the editor can list and replace them.
 */
export function sanitizeSvg(source: string, options: { defaultFont?: string } = {}): SanitizedSvg {
  if (typeof source !== 'string' || !source.trim()) throw new SvgError('SVG trống');
  if (source.length > MAX_SOURCE_LENGTH) throw new SvgError('SVG quá lớn');
  const start = source.indexOf('<svg');
  const end = source.lastIndexOf('</svg>');
  if (start < 0 || end < 0) throw new SvgError('Không tìm thấy thẻ <svg>');
  const markup = source.slice(start, end + '</svg>'.length);

  let root: any;
  try {
    const doc = new DOMParser().parseFromString(markup, 'image/svg+xml') as any;
    root = doc.documentElement;
  } catch {
    throw new SvgError('SVG không hợp lệ');
  }
  if (!root || (root.localName ?? root.tagName) !== 'svg') throw new SvgError('Không tìm thấy thẻ <svg>');

  let viewBox = parseViewBox(root.getAttribute('viewBox'));
  if (!viewBox) {
    const w = parseFloat(root.getAttribute('width') ?? '');
    const h = parseFloat(root.getAttribute('height') ?? '');
    if (!(w > 0 && h > 0)) throw new SvgError('SVG thiếu viewBox');
    viewBox = { x: 0, y: 0, w, h };
    root.setAttribute('viewBox', formatViewBox(viewBox));
  }
  const defaultFont = options.defaultFont && isKnownFont(options.defaultFont) ? options.defaultFont : DEFAULT_FONT_FAMILY;
  const svg = serializeElement(root, 0, { count: 0, defaultFont }, true);
  if (!svg) throw new SvgError('SVG không hợp lệ');
  return { svg, viewBox };
}

/** Replace the viewBox of sanitized markup (its root tag is always written by serializeElement). */
export function withViewBox(svg: string, box: Box): string {
  const close = svg.indexOf('>');
  const rootTag = svg.slice(0, close);
  const replaced = /\sviewBox="[^"]*"/.test(rootTag)
    ? rootTag.replace(/\sviewBox="[^"]*"/, ` viewBox="${formatViewBox(box)}"`)
    : `${rootTag} viewBox="${formatViewBox(box)}"`;
  return replaced + svg.slice(close);
}

function fontFamiliesIn(svg: string): string[] {
  const families = new Set<string>();
  for (const m of svg.matchAll(/font-family="([^"]+)"/g)) families.add(m[1]);
  return [...families];
}

export interface RasterResult {
  width: number;
  height: number;
  /** RGBA, 8 bits per channel. */
  pixels: Buffer;
  png(): Buffer;
}

/** Rasterize sanitized SVG markup `widthPx` pixels wide. */
export function rasterizeSvg(svg: string, widthPx: number): RasterResult {
  const hasText = svg.includes('<text');
  const families = hasText ? fontFamiliesIn(svg) : [];
  let rendered;
  try {
    const resvg = new Resvg(svg, {
      fitTo: { mode: 'width', value: Math.max(1, Math.round(widthPx)) },
      font: hasText
        ? { fontFiles: fontFilesFor(families.length ? families : [DEFAULT_FONT_FAMILY]), loadSystemFonts: false, defaultFontFamily: families[0] ?? DEFAULT_FONT_FAMILY }
        : { loadSystemFonts: false },
    });
    rendered = resvg.render();
  } catch (err) {
    throw new SvgError(`Không vẽ được SVG: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { width: rendered.width, height: rendered.height, pixels: rendered.pixels, png: () => rendered.asPng() };
}

export interface InkBounds {
  /** Bounds of everything visible, soft shadows included. */
  full: Box;
  /** Bounds of the solid shapes only; used for alignment. */
  solid: Box;
}

function alphaBounds(r: RasterResult, threshold: number): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = r.width, y0 = r.height, x1 = -1, y1 = -1;
  const { pixels, width, height } = r;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (pixels[row + x * 4 + 3] > threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/**
 * Measure what the artwork paints, in its own user units. The viewBox is
 * widened first so shapes and shadows that spill over its edge are still seen.
 * Returns null when nothing visible is drawn.
 */
export function measureInk(svg: string, viewBox: Box): InkBounds | null {
  const margin = Math.max(viewBox.w, viewBox.h) * 0.2;
  const wide: Box = { x: viewBox.x - margin, y: viewBox.y - margin, w: viewBox.w + margin * 2, h: viewBox.h + margin * 2 };
  const widthPx = Math.min(1600, Math.max(600, Math.round(wide.w * 2)));
  const raster = rasterizeSvg(withViewBox(svg, wide), widthPx);
  const scale = raster.width / wide.w;
  const toBox = (b: { x0: number; y0: number; x1: number; y1: number }): Box => ({
    x: wide.x + b.x0 / scale,
    y: wide.y + b.y0 / scale,
    w: (b.x1 - b.x0) / scale,
    h: (b.y1 - b.y0) / scale,
  });
  const full = alphaBounds(raster, 5);
  if (!full) return null;
  const solid = alphaBounds(raster, 110) ?? full;
  return { full: toBox(full), solid: toBox(solid) };
}
