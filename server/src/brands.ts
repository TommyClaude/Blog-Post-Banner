// Logos of the brands articles are about (Shopify, Stripe, Elementor…), so the AI
// can put the real logo on a banner instead of drawing one.
// Two sources, in this order:
//  1. the brand logo library an administrator fills with official, full-colour logos;
//  2. Simple Icons (CC0 data, about 3,400 brands), drawn by the tool as an app-icon
//     tile: the brand's glyph on a rounded square of the brand colour;
//  3. the WordPress.org plugin directory, for WordPress plugins (YayMail, FileBird…):
//     the plugin's own icon, fetched once and kept in the library.
import { createCanvas, Image, loadImage } from '@napi-rs/canvas';
import { decompressFrames, parseGIF } from 'gifuct-js';
import * as simpleIcons from 'simple-icons';
import type { BrandLogoDto } from '../../shared/api';
import { fileUrl, type StyleAsset, type StyleConfig } from '../../shared/schema';
import { now, type Db } from './db';
import type { FileStore } from './files';
import { badRequest } from './http';
import { rasterizeSvg, sanitizeSvg } from './svg';

interface SimpleIcon {
  title: string;
  slug: string;
  hex: string;
  path: string;
}

const ICONS = Object.values(simpleIcons as unknown as Record<string, SimpleIcon>).filter((i) => i && typeof i.path === 'string');

/** Lower case, letters and digits only: "Google Analytics" and "google-analytics" meet as "googleanalytics". */
export const brandKey = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');

let iconIndex: Map<string, SimpleIcon> | null = null;
function icons(): Map<string, SimpleIcon> {
  if (!iconIndex) {
    iconIndex = new Map();
    for (const icon of ICONS) {
      iconIndex.set(brandKey(icon.title), icon);
      if (!iconIndex.has(icon.slug)) iconIndex.set(icon.slug, icon);
    }
  }
  return iconIndex;
}

// ---------------------------------------------------------------------------
// The library

interface LogoRow {
  id: number;
  name: string;
  aliases: string;
  file_id: string;
  width: number;
  height: number;
  source: 'upload' | 'wordpress.org';
  created_at: string;
}

const toDto = (row: LogoRow): BrandLogoDto => ({
  id: row.id,
  name: row.name,
  aliases: JSON.parse(row.aliases) as string[],
  url: fileUrl(row.file_id),
  width: row.width,
  height: row.height,
  source: row.source,
  createdAt: row.created_at,
});

const LOGO_SELECT = 'SELECT l.id, l.name, l.aliases, l.file_id, f.width, f.height, l.source, l.created_at FROM brand_logos l JOIN files f ON f.id = l.file_id';

export function listBrandLogos(db: Db): BrandLogoDto[] {
  return db.all<LogoRow>(`${LOGO_SELECT} ORDER BY l.name COLLATE NOCASE`).map(toDto);
}

export function addBrandLogo(db: Db, input: { name: string; aliases: string[]; fileId: string; source?: 'upload' | 'wordpress.org' }): BrandLogoDto {
  const taken = new Set(listBrandLogos(db).flatMap((l) => [l.name, ...l.aliases].map(brandKey)));
  const clash = [input.name, ...input.aliases].find((n) => taken.has(brandKey(n)));
  if (clash) throw badRequest(`Thư viện đã có logo cho "${clash}"`, 'logo_taken');
  const { id } = db.run('INSERT INTO brand_logos (name, aliases, file_id, source, created_at) VALUES (?, ?, ?, ?, ?)', input.name, JSON.stringify(input.aliases), input.fileId, input.source ?? 'upload', now());
  return toDto(db.get<LogoRow>(`${LOGO_SELECT} WHERE l.id = ?`, id)!);
}

export function deleteBrandLogo(db: Db, files: FileStore, id: number): void {
  const row = db.get<{ file_id: string }>('SELECT file_id FROM brand_logos WHERE id = ?', id);
  if (!row) return;
  db.run('DELETE FROM brand_logos WHERE id = ?', id);
  // A banner that already shows the logo keeps its file only while some banner references it; the library copy goes.
  const used = db.get('SELECT 1 FROM variants WHERE doc LIKE ? LIMIT 1', `%${fileUrl(row.file_id)}%`);
  if (!used) files.delete(row.file_id);
}

// ---------------------------------------------------------------------------
// Looking a brand up

export interface BrandLogo {
  /** The brand's name as the source spells it. */
  name: string;
  /** The logo's main colour, as #rrggbb; null for a logo without a clear one. */
  color: string | null;
  source: 'library' | 'simple-icons' | 'wordpress.org';
  asset: StyleAsset;
}

/** Contrast of white on a colour, by its relative luminance. */
function isLight(hex: string): boolean {
  const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45;
}

/** The app-icon tile of a Simple Icons brand, stored once as a file. */
function iconTile(files: FileStore, icon: SimpleIcon): { fileId: string; size: number } {
  const fileId = `si-${icon.slug}`.slice(0, 64).replace(/[^A-Za-z0-9_-]/g, '-');
  if (!files.row(fileId)) {
    const glyph = isLight(icon.hex) ? '#1f1e1d' : '#ffffff';
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">` +
      `<rect width="120" height="120" rx="28" fill="#${icon.hex}"/>` +
      `<g transform="translate(27 27) scale(2.75)"><path d="${icon.path}" fill="${glyph}"/></g></svg>`;
    files.create({ id: fileId, data: Buffer.from(svg, 'utf8'), name: `${icon.title} logo`, ownerId: null, purpose: 'style' });
  }
  return { fileId, size: 120 };
}

/** The logo of a brand, by its name or an alias: the library first, then Simple Icons. */
export function findBrandLogo(db: Db, files: FileStore, name: string): BrandLogo | null {
  const key = brandKey(name);
  if (!key) return null;
  const own = listBrandLogos(db).find((l) => [l.name, ...l.aliases].some((n) => brandKey(n) === key));
  if (own) {
    const fileId = own.url.slice('/api/files/'.length);
    return {
      name: own.name,
      color: logoColor(files, fileId),
      source: own.source === 'wordpress.org' ? 'wordpress.org' : 'library',
      asset: {
        key: `brand-${brandKey(own.name)}`.slice(0, 40),
        name: `${own.name} logo`,
        kind: 'mark',
        fileId,
        width: own.width,
        height: own.height,
        description:
          own.source === 'wordpress.org'
            ? `The ${own.name} plugin icon from WordPress.org: a square icon with its own background.`
            : `The official ${own.name} logo, from the brand logo library.`,
      },
    };
  }
  const icon = icons().get(key);
  if (!icon) return null;
  const tile = iconTile(files, icon);
  return {
    name: icon.title,
    color: `#${icon.hex.toLowerCase()}`,
    source: 'simple-icons',
    asset: {
      key: `brand-${icon.slug}`.slice(0, 40),
      name: `${icon.title} logo`,
      kind: 'mark',
      fileId: tile.fileId,
      width: tile.size,
      height: tile.size,
      description: `${icon.title} logo: the ${icon.title} icon on a rounded square in the brand colour #${icon.hex}, like an app icon.`,
    },
  };
}

/** Words that are brand names in the icon set but mostly appear in articles as ordinary words. */
const COMMON_WORDS = new Set(
  ['square', 'notion', 'ghost', 'discord', 'mail', 'shell', 'target', 'buffer', 'basecamp', 'circle', 'apple', 'amazon', 'opera', 'swift', 'go', 'rust', 'dart', 'ring', 'nike', 'puma', 'monzo', 'zoom', 'loom', 'hey', 'line', 'medium', 'about', 'dash', 'pocket', 'stack', 'keep', 'fresh', 'bitly', 'spring', 'vite', 'next', 'deno', 'bun', 'meta', 'x', 'alpine', 'ionic', 'polymer', 'ember', 'babel', 'gatsby', 'hugo', 'jekyll', 'carrd', 'webflow', 'framer']
    .map(brandKey),
);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The brands an article is about, most prominent first: brands of the library and of
 * the icon set named in the article's title, or named several times in its text.
 * `skip` holds keys of brands the style already covers with its own marks.
 */
export function detectBrands(db: Db, article: { title: string; text: string }, skip: Set<string>, limit = 3): string[] {
  const title = article.title;
  const body = article.text.slice(0, 20000);
  const candidates = new Map<string, string>();
  for (const l of listBrandLogos(db)) for (const n of [l.name, ...l.aliases]) candidates.set(brandKey(n), n);
  for (const icon of ICONS) if (icon.title.length >= 3) candidates.set(brandKey(icon.title), icon.title);
  const found: Array<{ name: string; score: number }> = [];
  for (const [key, name] of candidates) {
    if (skip.has(key) || COMMON_WORDS.has(key)) continue;
    // Brand names are written as names: case-sensitive, as a whole word.
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(name)}(?=$|[^\\p{L}\\p{N}])`, 'gu');
    const inTitle = re.test(title);
    re.lastIndex = 0;
    const count = (body.match(re) ?? []).length;
    if (inTitle || count >= 3) found.push({ name, score: (inTitle ? 1000 : 0) + count });
  }
  return found.sort((a, b) => b.score - a.score).slice(0, limit).map((f) => f.name);
}

/** Keys of the brands a style's own marks already show ("woo-1" and friends cover WooCommerce). */
export function brandsCoveredBy(config: StyleConfig): Set<string> {
  const out = new Set<string>();
  for (const a of config.assets) {
    const text = brandKey(`${a.key} ${a.name}`);
    if (text.includes('woo')) out.add('woocommerce');
    out.add(brandKey(a.name));
  }
  return out;
}

// ---------------------------------------------------------------------------
// WordPress.org

const wpApi = () => (process.env.WPORG_API_BASE || 'https://api.wordpress.org').replace(/\/+$/, '');
/** Hosts icons may be downloaded from: WordPress.org's asset hosts (and the API host, for tests). */
const iconHosts = () => new Set(['ps.w.org', 's.w.org', new URL(wpApi()).host]);
const MISS_TTL_MS = 24 * 60 * 60_000;
const misses = new Map<string, number>();

interface WpPlugin {
  name: string;
  slug: string;
  active_installs?: number;
  icons?: Record<string, string>;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

/** The product name of a plugin: "FileBird – WordPress Media Library Folders" is FileBird. */
const productName = (pluginName: string) => decodeEntities(pluginName).split(/\s[–—:|-]\s/)[0].trim();

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`WordPress.org answered ${res.status}`);
  return res.json();
}

/** A plugin whose product name is exactly the brand, the most installed one first. */
async function findPlugin(name: string): Promise<WpPlugin | null> {
  const q = new URLSearchParams({ action: 'query_plugins', 'request[search]': name, 'request[per_page]': '8', 'request[fields][icons]': '1' });
  for (const f of ['description', 'short_description', 'sections', 'tags', 'ratings', 'banners', 'versions', 'contributors']) q.set(`request[fields][${f}]`, '0');
  const data = (await getJson(`${wpApi()}/plugins/info/1.2/?${q}`)) as { plugins?: WpPlugin[] };
  const key = brandKey(name);
  const exact = (data.plugins ?? []).filter((p) => brandKey(productName(p.name)) === key || p.slug === key || brandKey(p.slug) === key);
  return exact.sort((a, b) => (b.active_installs ?? 0) - (a.active_installs ?? 0))[0] ?? null;
}

/** Download a plugin icon, the largest there is, as PNG (an animated GIF gives its first frame) or as SVG. */
/** A GIF's last frame, composed over the frames before it: animated plugin icons end on the logo. */
function lastGifFrame(data: Buffer): Buffer | null {
  try {
    const gif = parseGIF(data.buffer.slice(data.byteOffset, data.byteOffset + data.length) as ArrayBuffer);
    const frames = decompressFrames(gif, true);
    if (!frames.length) return null;
    const { width, height } = gif.lsd;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    let saved: ReturnType<typeof ctx.getImageData> | null = null;
    for (const [n, frame] of frames.entries()) {
      const { left, top, width: fw, height: fh } = frame.dims;
      if (frame.disposalType === 3) saved = ctx.getImageData(0, 0, width, height);
      const patch = createCanvas(fw, fh);
      const patchCtx = patch.getContext('2d');
      const imageData = patchCtx.createImageData(fw, fh);
      imageData.data.set(frame.patch);
      patchCtx.putImageData(imageData, 0, 0);
      ctx.drawImage(patch, left, top);
      if (n === frames.length - 1) break;
      if (frame.disposalType === 2) ctx.clearRect(left, top, fw, fh);
      else if (frame.disposalType === 3 && saved) ctx.putImageData(saved, 0, 0);
    }
    return canvas.toBuffer('image/png');
  } catch {
    return null;
  }
}

/** Share of the icon's side used as the corner radius: a soft, app-icon rounding. */
const ICON_RADIUS = 0.22;

/**
 * Round the corners of a square plugin icon whose corners are filled (most are drawn as a full square),
 * as app icons are. An icon with transparent corners already has its own shape and is left as it is.
 */
export async function roundIcon(png: Buffer): Promise<Buffer> {
  const image = await loadImage(png);
  const { width: w, height: h } = image;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  // A point a little inside each corner, on the diagonal: filled for a square icon, and for one whose own
  // rounding is smaller than ours; empty for a round or freely shaped one, which is left as it is.
  const d = Math.max(1, Math.round(Math.min(w, h) * 0.06));
  const filled = [[d, d], [w - 1 - d, d], [d, h - 1 - d], [w - 1 - d, h - 1 - d]].every(([x, y]) => ctx.getImageData(x, y, 1, 1).data[3] >= 200);
  if (!filled || Math.abs(w - h) > Math.max(w, h) * 0.05) return png;
  const out = createCanvas(w, h);
  const o = out.getContext('2d');
  const r = Math.min(w, h) * ICON_RADIUS;
  o.beginPath();
  o.roundRect(0, 0, w, h, r);
  o.clip();
  // Drawn a little larger, so a thin border some icons have along their edge (or a pale anti-aliasing rim) is cut off.
  const k = Math.min(w, h) * 0.015;
  o.drawImage(image, -k, -k, w + 2 * k, h + 2 * k);
  return out.toBuffer('image/png');
}

/** Download a plugin icon, the largest there is, as PNG (an animated GIF gives its last frame) or as SVG. */
async function downloadIcon(icons: Record<string, string>): Promise<Buffer | null> {
  for (const size of ['svg', '2x', '1x', 'default']) {
    const url = icons[size];
    if (!url) continue;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (!iconHosts().has(parsed.host)) continue;
    const res = await fetch(parsed, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) continue;
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > 4 * 1024 * 1024) continue;
    try {
      let png: Buffer | null;
      if (size === 'svg' || data.subarray(0, 512).toString('utf8').includes('<svg')) png = rasterizeSvg(sanitizeSvg(data.toString('utf8')).svg, 512).png();
      else if (data.subarray(0, 3).toString('latin1') === 'GIF') png = lastGifFrame(data);
      else {
        const image = await loadImage(data);
        const canvas = createCanvas(image.width, image.height);
        canvas.getContext('2d').drawImage(image, 0, 0);
        png = canvas.toBuffer('image/png');
      }
      if (png) return await roundIcon(png);
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Look a WordPress plugin's icon up on WordPress.org and keep it in the library, so the next
 * lookup is local. Misses are remembered for a day.
 */
export async function fetchPluginLogo(db: Db, files: FileStore, name: string): Promise<BrandLogo | null> {
  const key = brandKey(name);
  const missed = misses.get(key);
  if (!key || (missed && Date.now() - missed < MISS_TTL_MS)) return null;
  try {
    const plugin = await findPlugin(name);
    const icon = plugin?.icons ? await downloadIcon(plugin.icons) : null;
    if (!plugin || !icon) {
      misses.set(key, Date.now());
      return null;
    }
    const product = productName(plugin.name);
    const file = files.create({ data: icon, name: `${product} icon (WordPress.org)`, ownerId: null, purpose: 'style' });
    const aliases = [...new Set([plugin.slug, name].filter((a) => brandKey(a) !== brandKey(product)))];
    try {
      addBrandLogo(db, { name: product, aliases, fileId: file.id, source: 'wordpress.org' });
    } catch {
      // Added in the meantime by another request; the library has it either way.
      files.delete(file.id);
    }
    return findBrandLogo(db, files, product);
  } catch {
    // WordPress.org unreachable or answering oddly: no logo this time, try again later.
    return null;
  }
}

/** The logo of a brand from any source: the library, Simple Icons, then WordPress.org. */
export async function resolveBrandLogo(db: Db, files: FileStore, name: string): Promise<BrandLogo | null> {
  return findBrandLogo(db, files, name) ?? (await fetchPluginLogo(db, files, name));
}

// ---------------------------------------------------------------------------
// Colours and names

const colorCache = new Map<string, string | null>();

/**
 * The main colour of a logo: the most common saturated hue among its opaque pixels (white, black and greys
 * are left out), averaged. Computed once per file.
 */
export function logoColor(files: FileStore, fileId: string): string | null {
  if (colorCache.has(fileId)) return colorCache.get(fileId)!;
  let color: string | null = null;
  try {
    const file = files.read(fileId);
    if (file) {
      const size = 64;
      const png = file.mime === 'image/svg+xml' ? rasterizeSvg(file.data.toString('utf8'), size).png() : file.data;
      color = dominantColor(png, size);
    }
  } catch {
    color = null;
  }
  colorCache.set(fileId, color);
  return color;
}

function dominantColor(data: Buffer, size: number): string | null {
  // loadImage is asynchronous; decoding a small PNG synchronously goes through a canvas Image instead.
  const image = new Image();
  image.src = data;
  const scale = size / Math.max(image.width, image.height);
  const w = Math.max(1, Math.round(image.width * scale));
  const h = Math.max(1, Math.round(image.height * scale));
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 200) continue;
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max - min < 60 || max < 50) continue;
    const d = max - min;
    const hue = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    const key = Math.floor(hue * 4);
    const bucket = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bucket.n++;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    buckets.set(key, bucket);
  }
  const best = [...buckets.values()].sort((a, b) => b.n - a.n)[0];
  if (!best || best.n < 20) return null;
  return `#${[best.r, best.g, best.b].map((v) => Math.round(v / best.n).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Words of a title that look like product names the icon set and the library may not know yet: names written
 * in camel case or with inner capitals (YayMail, FileBird, WPForms). They are worth a lookup in the plugin directory.
 */
export function productNamesIn(title: string): string[] {
  const words = title.match(/[A-Za-z][A-Za-z0-9]+/g) ?? [];
  return [...new Set(words.filter((w) => /^[A-Z]/.test(w) && /[a-z]/.test(w) && /[a-z][A-Z]|^[A-Z]{2,}[a-z]/.test(w)))].slice(0, 3);
}
