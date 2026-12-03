// Shapes of the JSON the API returns, shared by the server and the client.
import type { BannerDoc, StyleConfig } from './schema';

export type UserRole = 'admin' | 'user';

export interface UserDto {
  id: number;
  email: string;
  name: string;
  role: UserRole;
  disabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface AdminUserDto extends UserDto {
  /** Banners (projects) the user currently has. */
  bannerCount: number;
  /** Images created across those banners, counting every generated or duplicated version. */
  variantCount: number;
  /** AI requests the user has made. */
  aiRequestCount: number;
  lastBannerAt: string | null;
}

export interface StyleDto {
  id: number;
  name: string;
  description: string;
  archived: boolean;
  config: StyleConfig;
  createdAt: string;
  updatedAt: string;
  bannerCount: number;
}

export type VariantOrigin = 'template' | 'auto' | 'chat' | 'copy';

export interface VariantMetaDto {
  id: number;
  bannerId: number;
  origin: VariantOrigin;
  concept: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VariantDto extends VariantMetaDto {
  doc: BannerDoc;
}

export interface ArticleDto {
  url: string | null;
  title: string;
  excerpt: string;
}

export interface BannerSummaryDto {
  id: number;
  name: string;
  styleId: number;
  styleName: string;
  sourceUrl: string | null;
  currentVariantId: number;
  /** Changes whenever the current variant is edited; use it to bust thumbnail caches. */
  currentVariantUpdatedAt: string;
  variantCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessageDto {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  /** Short labels for what the assistant changed in that turn. */
  actions: string[];
  createdAt: string;
}

export interface BannerDetailDto extends BannerSummaryDto {
  article: ArticleDto | null;
  variants: VariantDto[];
  chat: ChatMessageDto[];
}

export interface AdminBannerDto extends BannerSummaryDto {
  variants: VariantMetaDto[];
}

export interface FileDto {
  id: string;
  url: string;
  name: string;
  mime: string;
  width: number;
  height: number;
}

export interface AppInfoDto {
  /** Whether the server has credentials for the AI features. */
  aiConfigured: boolean;
  model: string;
}

export interface ApiErrorBody {
  error: { message: string; code?: string };
}

/** Events streamed by POST /api/banners/:id/generate. */
export type GenerateEvent =
  | { type: 'status'; message: string }
  | { type: 'article'; article: ArticleDto }
  | { type: 'variant'; variant: VariantDto; banner: BannerSummaryDto }
  | { type: 'error'; message: string }
  | { type: 'done' };

/** Events streamed by POST /api/banners/:id/chat. */
export type ChatEvent =
  | { type: 'status'; message: string }
  | { type: 'text'; delta: string }
  /** The reply streamed so far must be replaced by `text` (a request had to be issued again). */
  | { type: 'replace'; text: string }
  /** The banner after one change; `updatedAt` is the variant's new save time. */
  | { type: 'doc'; doc: BannerDoc; action: string; updatedAt: string }
  | { type: 'message'; message: ChatMessageDto; userMessage: ChatMessageDto }
  | { type: 'error'; message: string }
  | { type: 'done' };

export function variantThumbUrl(variantId: number, updatedAt: string, scale = 0.5): string {
  return `/api/variants/${variantId}/thumb?scale=${scale}&v=${encodeURIComponent(updatedAt)}`;
}
