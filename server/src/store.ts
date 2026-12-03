// Queries for styles, banners, their variants and chat history.
import type { ArticleDto, ArtworkDto, BannerDetailDto, ContentColorDto, ProviderId, BannerSummaryDto, ChatMessageDto, StyleDto, VariantDto, VariantMetaDto, VariantOrigin } from '../../shared/api';
import { BannerDoc, fileUrl, StyleConfig } from '../../shared/schema';
import { now, type Db } from './db';
import { notFound } from './http';
import { PROVIDERS, type Settings } from './settings';

// ---------------------------------------------------------------------------
// Styles

interface StyleRow {
  id: number;
  name: string;
  description: string;
  config: string;
  archived: number;
  created_at: string;
  updated_at: string;
  banner_count?: number;
}

function toStyleDto(row: StyleRow): StyleDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    archived: row.archived === 1,
    config: JSON.parse(row.config) as StyleConfig,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    bannerCount: row.banner_count ?? 0,
  };
}

const STYLE_SELECT = `SELECT s.*, (SELECT COUNT(*) FROM banners b WHERE b.style_id = s.id) AS banner_count FROM styles s`;

export function listStyles(db: Db, includeArchived: boolean): StyleDto[] {
  const rows = db.all<StyleRow>(`${STYLE_SELECT} ${includeArchived ? '' : 'WHERE s.archived = 0'} ORDER BY s.archived, s.id`);
  return rows.map(toStyleDto);
}

export function getStyle(db: Db, id: number): StyleDto {
  const row = db.get<StyleRow>(`${STYLE_SELECT} WHERE s.id = ?`, id);
  if (!row) throw notFound('Không tìm thấy style');
  return toStyleDto(row);
}

export function createStyle(db: Db, input: { name: string; description: string; config: StyleConfig }): StyleDto {
  const t = now();
  const { id } = db.run('INSERT INTO styles (name, description, config, archived, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)', input.name, input.description, JSON.stringify(input.config), t, t);
  return getStyle(db, id);
}

export function updateStyle(db: Db, id: number, input: { name: string; description: string; config: StyleConfig; archived: boolean }): StyleDto {
  const r = db.run('UPDATE styles SET name = ?, description = ?, config = ?, archived = ?, updated_at = ? WHERE id = ?', input.name, input.description, JSON.stringify(input.config), input.archived ? 1 : 0, now(), id);
  if (!r.changes) throw notFound('Không tìm thấy style');
  return getStyle(db, id);
}

// ---------------------------------------------------------------------------
// Banners and variants

/** Name of a banner until the user or the article gives it a better one. */
export const DEFAULT_BANNER_NAME = 'Banner chưa đặt tên';

export interface StoredArticle extends ArticleDto {
  /** Extracted article text, kept so regenerating does not fetch the page again. */
  text: string;
}

interface BannerRow {
  id: number;
  user_id: number;
  style_id: number;
  style_name: string;
  name: string;
  source_url: string | null;
  article: string | null;
  content_colors: string | null;
  current_variant_id: number;
  current_updated_at: string | null;
  variant_count: number;
  created_at: string;
  updated_at: string;
}

const BANNER_SELECT = `
  SELECT b.*, s.name AS style_name,
    (SELECT COUNT(*) FROM variants v WHERE v.banner_id = b.id) AS variant_count,
    (SELECT v.updated_at FROM variants v WHERE v.id = b.current_variant_id) AS current_updated_at
  FROM banners b JOIN styles s ON s.id = b.style_id`;

function toSummary(row: BannerRow): BannerSummaryDto {
  return {
    id: row.id,
    name: row.name,
    styleId: row.style_id,
    styleName: row.style_name,
    sourceUrl: row.source_url,
    currentVariantId: row.current_variant_id,
    currentVariantUpdatedAt: row.current_updated_at ?? row.updated_at,
    variantCount: row.variant_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface VariantRow {
  id: number;
  banner_id: number;
  origin: VariantOrigin;
  concept: string | null;
  palette_index: number | null;
  doc: string;
  created_at: string;
  updated_at: string;
}

const toVariantMeta = (row: Omit<VariantRow, 'doc'>): VariantMetaDto => ({
  id: row.id,
  bannerId: row.banner_id,
  origin: row.origin,
  concept: row.concept,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toVariant = (row: VariantRow): VariantDto => ({ ...toVariantMeta(row), doc: JSON.parse(row.doc) as BannerDoc });

export function listBanners(db: Db, userId: number): BannerSummaryDto[] {
  return db.all<BannerRow>(`${BANNER_SELECT} WHERE b.user_id = ? ORDER BY b.updated_at DESC, b.id DESC`, userId).map(toSummary);
}

/** Load a banner row; `userId` restricts it to its owner unless null (admin access). */
export function getBannerRow(db: Db, id: number, userId: number | null): BannerRow {
  const row = db.get<BannerRow>(`${BANNER_SELECT} WHERE b.id = ?`, id);
  if (!row || (userId !== null && row.user_id !== userId)) throw notFound('Không tìm thấy banner');
  return row;
}

export function getBannerSummary(db: Db, id: number, userId: number | null): BannerSummaryDto {
  return toSummary(getBannerRow(db, id, userId));
}

export function readArticle(row: { article: string | null }): StoredArticle | null {
  if (!row.article) return null;
  try {
    return JSON.parse(row.article) as StoredArticle;
  } catch {
    return null;
  }
}

export function readContentColors(row: { content_colors: string | null }): ContentColorDto[] {
  try {
    const value = JSON.parse(row.content_colors ?? '[]') as unknown;
    return Array.isArray(value) ? (value as ContentColorDto[]).filter((c) => typeof c?.hex === 'string' && typeof c?.name === 'string') : [];
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Artwork candidates

export interface ArtworkRow {
  id: number;
  banner_id: number;
  provider: ProviderId;
  model: string | null;
  kind: 'svg' | 'image';
  file_id: string | null;
  preview_file_id: string;
  svg: string | null;
  mark: string | null;
  concept: string | null;
  created_at: string;
}

export const toArtworkDto = (row: ArtworkRow): ArtworkDto => ({
  id: row.id,
  provider: row.provider,
  providerLabel: PROVIDERS[row.provider]?.label ?? row.provider,
  model: row.model,
  kind: row.kind,
  previewUrl: fileUrl(row.preview_file_id),
  concept: row.concept,
  createdAt: row.created_at,
});

export function listArtworks(db: Db, bannerId: number): ArtworkDto[] {
  return db.all<ArtworkRow>('SELECT * FROM artworks WHERE banner_id = ? ORDER BY id DESC', bannerId).map(toArtworkDto);
}

export function getArtwork(db: Db, bannerId: number, id: number): ArtworkRow {
  const row = db.get<ArtworkRow>('SELECT * FROM artworks WHERE id = ? AND banner_id = ?', id, bannerId);
  if (!row) throw notFound('Không tìm thấy hình minh họa');
  return row;
}

export function addArtwork(db: Db, input: Omit<ArtworkRow, 'id' | 'created_at'>): ArtworkDto {
  const { id } = db.run(
    'INSERT INTO artworks (banner_id, provider, model, kind, file_id, preview_file_id, svg, mark, concept, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    input.banner_id, input.provider, input.model, input.kind, input.file_id, input.preview_file_id, input.svg, input.mark, input.concept, now(),
  );
  return toArtworkDto(db.get<ArtworkRow>('SELECT * FROM artworks WHERE id = ?', id)!);
}

/** Concepts of the artwork candidates of a banner, so a new one can differ. */
export function artworkConcepts(db: Db, bannerId: number): string[] {
  return db
    .all<{ concept: string }>(`SELECT concept FROM artworks WHERE banner_id = ? AND kind = 'svg' AND concept IS NOT NULL ORDER BY id`, bannerId)
    .map((r) => r.concept)
    .slice(-6);
}

/** Background colours of this banner's generated or edited variants (the untouched template aside), oldest first. */
export function usedBackgrounds(db: Db, bannerId: number): string[] {
  const out: string[] = [];
  for (const row of db.all<{ doc: string }>(`SELECT doc FROM variants WHERE banner_id = ? AND origin != 'template' ORDER BY id`, bannerId)) {
    const bg = (JSON.parse(row.doc) as BannerDoc).background.toLowerCase();
    if (!out.includes(bg)) out.push(bg);
  }
  return out;
}

export function listVariants(db: Db, bannerId: number): VariantDto[] {
  return db.all<VariantRow>('SELECT * FROM variants WHERE banner_id = ? ORDER BY id', bannerId).map(toVariant);
}

export function listVariantMeta(db: Db, bannerId: number): VariantMetaDto[] {
  return db
    .all<Omit<VariantRow, 'doc'>>('SELECT id, banner_id, origin, concept, palette_index, created_at, updated_at FROM variants WHERE banner_id = ? ORDER BY id', bannerId)
    .map(toVariantMeta);
}

export function getVariant(db: Db, id: number): (VariantDto & { paletteIndex: number | null }) | undefined {
  const row = db.get<VariantRow>('SELECT * FROM variants WHERE id = ?', id);
  return row ? { ...toVariant(row), paletteIndex: row.palette_index } : undefined;
}

export function listChat(db: Db, bannerId: number): ChatMessageDto[] {
  return db
    .all<{ id: number; role: 'user' | 'assistant'; content: string; actions: string; created_at: string }>('SELECT * FROM chat_messages WHERE banner_id = ? ORDER BY id', bannerId)
    .map((r) => ({ id: r.id, role: r.role, content: r.content, actions: JSON.parse(r.actions) as string[], createdAt: r.created_at }));
}

export function addChatMessage(db: Db, bannerId: number, role: 'user' | 'assistant', content: string, actions: string[] = []): ChatMessageDto {
  const t = now();
  const { id } = db.run('INSERT INTO chat_messages (banner_id, role, content, actions, created_at) VALUES (?, ?, ?, ?, ?)', bannerId, role, content, JSON.stringify(actions), t);
  return { id, role, content, actions, createdAt: t };
}

export function getBannerDetail(db: Db, id: number, userId: number | null): BannerDetailDto {
  const row = getBannerRow(db, id, userId);
  const article = readArticle(row);
  return {
    ...toSummary(row),
    article: article ? { url: article.url, title: article.title, excerpt: article.excerpt } : null,
    contentColors: readContentColors(row),
    artworks: listArtworks(db, id),
    variants: listVariants(db, id),
    chat: listChat(db, id),
  };
}

export function createBanner(db: Db, input: { userId: number; styleId: number; name: string; doc: BannerDoc }): number {
  return db.tx(() => {
    const t = now();
    const { id } = db.run('INSERT INTO banners (user_id, style_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', input.userId, input.styleId, input.name, t, t);
    const variant = db.run(`INSERT INTO variants (banner_id, origin, doc, created_at, updated_at) VALUES (?, 'template', ?, ?, ?)`, id, JSON.stringify(input.doc), t, t);
    db.run('UPDATE banners SET current_variant_id = ? WHERE id = ?', variant.id, id);
    return id;
  });
}

/** Add a variant and make it the current one. */
export function addVariant(db: Db, input: { bannerId: number; origin: VariantOrigin; concept: string | null; paletteIndex: number | null; doc: BannerDoc }): VariantDto {
  return db.tx(() => {
    const t = now();
    const { id } = db.run(
      'INSERT INTO variants (banner_id, origin, concept, palette_index, doc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      input.bannerId, input.origin, input.concept, input.paletteIndex, JSON.stringify(input.doc), t, t,
    );
    db.run('UPDATE banners SET current_variant_id = ?, updated_at = ? WHERE id = ?', id, t, input.bannerId);
    return toVariant(db.get<VariantRow>('SELECT * FROM variants WHERE id = ?', id)!);
  });
}

export function saveVariantDoc(db: Db, bannerId: number, variantId: number, doc: BannerDoc, concept?: string | null): string {
  const t = now();
  const r =
    concept === undefined
      ? db.run('UPDATE variants SET doc = ?, updated_at = ? WHERE id = ? AND banner_id = ?', JSON.stringify(doc), t, variantId, bannerId)
      : db.run('UPDATE variants SET doc = ?, concept = ?, updated_at = ? WHERE id = ? AND banner_id = ?', JSON.stringify(doc), concept, t, variantId, bannerId);
  if (!r.changes) throw notFound('Không tìm thấy mẫu');
  db.run('UPDATE banners SET updated_at = ? WHERE id = ?', t, bannerId);
  return t;
}

/** Palette indexes this banner's variants already used, oldest first. */
export function usedPalettes(db: Db, bannerId: number): number[] {
  return db
    .all<{ palette_index: number | null }>('SELECT palette_index FROM variants WHERE banner_id = ? ORDER BY id', bannerId)
    .map((r) => r.palette_index)
    .filter((v): v is number => v !== null);
}

/** Concepts of the artwork already generated for this banner. */
export function previousConcepts(db: Db, bannerId: number): string[] {
  return db
    .all<{ concept: string | null }>(`SELECT concept FROM variants WHERE banner_id = ? AND concept IS NOT NULL AND concept != '' ORDER BY id`, bannerId)
    .map((r) => r.concept!)
    .slice(-8);
}

export interface GenerationEntry {
  userId: number;
  bannerId: number;
  kind: 'auto' | 'chat' | 'art';
  provider?: ProviderId;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  /** Pictures an image model returned. */
  images?: number;
  durationMs: number;
  status: string;
  error?: string | null;
}

/** Record an AI request with its estimated cost at today's prices. */
export function logGeneration({ db, settings }: { db: Db; settings: Settings }, entry: GenerationEntry): void {
  const provider = entry.provider ?? 'anthropic';
  db.run(
    `INSERT INTO generations (user_id, banner_id, kind, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, images, cost_usd, duration_ms, status, error, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    entry.userId, entry.bannerId, entry.kind, provider, entry.model, entry.inputTokens, entry.outputTokens, entry.cacheReadTokens ?? 0, entry.cacheWriteTokens ?? 0,
    entry.images ?? 0, settings.cost(provider, entry.model, entry), entry.durationMs, entry.status, entry.error ?? null, now(),
  );
}

/** Re-validate a stored or client-supplied document against the current schema. */
export function parseDoc(value: unknown): BannerDoc {
  return BannerDoc.parse(value);
}

export function parseStyleConfig(value: unknown): StyleConfig {
  return StyleConfig.parse(value);
}
