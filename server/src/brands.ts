// Logos of the brands articles are about (Shopify, Stripe, Elementor…), so the AI
// can put the real logo on a banner instead of drawing one.
// Two sources, in this order:
//  1. the brand logo library an administrator fills with official, full-colour logos;
//  2. Simple Icons (CC0 data, about 3,400 brands), drawn by the tool as an app-icon
//     tile: the brand's glyph on a rounded square of the brand colour.
import * as simpleIcons from 'simple-icons';
import type { BrandLogoDto } from '../../shared/api';
import { fileUrl, type StyleAsset, type StyleConfig } from '../../shared/schema';
import { now, type Db } from './db';
import type { FileStore } from './files';
import { badRequest } from './http';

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
  created_at: string;
}

const toDto = (row: LogoRow): BrandLogoDto => ({
  id: row.id,
  name: row.name,
  aliases: JSON.parse(row.aliases) as string[],
  url: fileUrl(row.file_id),
  width: row.width,
  height: row.height,
  createdAt: row.created_at,
});

const LOGO_SELECT = 'SELECT l.id, l.name, l.aliases, l.file_id, f.width, f.height, l.created_at FROM brand_logos l JOIN files f ON f.id = l.file_id';

export function listBrandLogos(db: Db): BrandLogoDto[] {
  return db.all<LogoRow>(`${LOGO_SELECT} ORDER BY l.name COLLATE NOCASE`).map(toDto);
}

export function addBrandLogo(db: Db, input: { name: string; aliases: string[]; fileId: string }): BrandLogoDto {
  const taken = new Set(listBrandLogos(db).flatMap((l) => [l.name, ...l.aliases].map(brandKey)));
  const clash = [input.name, ...input.aliases].find((n) => taken.has(brandKey(n)));
  if (clash) throw badRequest(`Thư viện đã có logo cho "${clash}"`, 'logo_taken');
  const { id } = db.run('INSERT INTO brand_logos (name, aliases, file_id, created_at) VALUES (?, ?, ?, ?)', input.name, JSON.stringify(input.aliases), input.fileId, now());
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
  source: 'library' | 'simple-icons';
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
      source: 'library',
      asset: { key: `brand-${brandKey(own.name)}`.slice(0, 40), name: `${own.name} logo`, kind: 'mark', fileId, width: own.width, height: own.height, description: `The official ${own.name} logo, from the brand logo library.` },
    };
  }
  const icon = icons().get(key);
  if (!icon) return null;
  const tile = iconTile(files, icon);
  return {
    name: icon.title,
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
