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
  /** Estimated cost of their AI requests this week (since the last reset, if later), and ever. */
  weekCostUsd: number;
  totalCostUsd: number;
  /** When an administrator last reset their weekly limit. */
  limitResetAt: string | null;
}

/** What the signed-in user's AI requests cost this week, against their limit. */
export interface MyUsageDto {
  weekCostUsd: number;
  /** The weekly limit in USD; null when the user has none (administrators, or no limit set). */
  weeklyLimitUsd: number | null;
  /** When the week's spending starts over (Monday 0:00 Vietnam time), as an ISO timestamp. */
  resetsAt: string;
}

export interface AdminUsersDto {
  users: AdminUserDto[];
  /** Weekly AI spending limit of each user, in USD; 0 for none. Administrators have no limit. */
  weeklyLimitUsd: number;
  /** Start of the current week (Monday 0:00 Vietnam time), as an ISO timestamp. */
  weekStart: string;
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
  /** The AI provider whose artwork the variant carries, and the model that made it; null for a variant no AI generated. */
  provider: ProviderId | null;
  model: string | null;
  concept: string | null;
  /** The owner's vote on a variant AI designed: 1 good, -1 not good, 0 none. */
  vote: VoteValue;
  createdAt: string;
  updatedAt: string;
}

export type VoteValue = -1 | 0 | 1;

/** What users think of the variants one AI model designed, for the administrator. */
export interface ModelVotesDto {
  provider: ProviderId;
  model: string;
  /** Designs it made that reached a banner. */
  generated: number;
  up: number;
  down: number;
  /** No longer set up in the AI settings; kept for its history. */
  removed: boolean;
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
  /** URLs of the reference images the user attached to the message. */
  images: string[];
  createdAt: string;
}

/** A colour the article's subject is known by (a brand colour), offered as a banner background. */
export interface ContentColorDto {
  hex: string;
  name: string;
}

export type ProviderId = 'anthropic' | 'openai' | 'gemini';

export interface BannerDetailDto extends BannerSummaryDto {
  article: ArticleDto | null;
  contentColors: ContentColorDto[];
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

/** An official brand logo in the library the AI draws on. */
export interface BrandLogoDto {
  id: number;
  name: string;
  /** Other names the brand goes by in articles. */
  aliases: string[];
  url: string;
  width: number;
  height: number;
  /** upload: added by an administrator; wordpress.org: the plugin's icon, fetched by the tool. */
  source: 'upload' | 'wordpress.org';
  createdAt: string;
}

/** What a lookup of a brand finds: the library's logo, a tile drawn from Simple Icons, or nothing. */
export interface BrandLookupDto {
  name: string;
  source: 'library' | 'simple-icons' | 'wordpress.org';
  url: string;
}

export interface ArtProviderDto {
  id: ProviderId;
  label: string;
  /** The model this option draws with. */
  model: string;
  /** A provider's second model, offered to compare with its main one. */
  compare: boolean;
  /** What the provider returns: vector artwork or a picture. */
  kind: 'svg' | 'image';
  configured: boolean;
}

export interface AppInfoDto {
  /** Whether the server has credentials for the AI features. */
  aiConfigured: boolean;
  model: string;
  /** Providers that can draw an illustration. */
  artProviders: ArtProviderDto[];
  /** Whether an administrator left "Chat with AI" on. */
  chatEnabled: boolean;
}

export interface UsageDto {
  requests: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  images: number;
  costUsd: number;
}

export interface ProviderSettingsDto {
  id: ProviderId;
  label: string;
  /** What the tool uses this provider for. */
  purpose: string;
  /** Where the key in use comes from; null when there is none. */
  keySource: 'saved' | 'env' | 'profile' | null;
  /** Last characters of the saved key. */
  keyHint: string | null;
  model: string;
  /** Second model whose result is made next to the main one's, to compare them; null for none. */
  compareModel: string | null;
  defaultModel: string;
  /** Models to choose from; the one in use is always among them. */
  models: Array<{ id: string; label: string }>;
  /** USD per million tokens used for the cost estimate. */
  priceIn: number;
  priceOut: number;
  customPrice: boolean;
  /** Monthly spending limit in USD. Requests to the provider stop once the month's estimated cost reaches it. */
  budgetUsd: number;
  defaultBudgetUsd: number;
  /** Whether an administrator set the limit (otherwise it is the default). */
  customBudget: boolean;
  /** How hard an image model works on a picture (not used for Anthropic). */
  quality: 'standard' | 'high';
  /** Claude's effort in use (Anthropic only; null when none is sent). */
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | null;
  month: UsageDto;
  total: UsageDto;
  /** What one unit of work (a banner for Anthropic, a picture for the others) cost on average; null without data. */
  unitCostUsd: number | null;
  /** Units the rest of this month's limit still pays for; null without data. */
  unitsLeft: number | null;
  /** The provider's page for creating an API key. */
  keyUrl: string;
  billingUrl: string;
}

export interface AiSettingsDto {
  providers: ProviderSettingsDto[];
  /** Banners generated in auto mode. */
  bannersMonth: number;
  bannersTotal: number;
  /** "Chat with AI" in the editor; off hides it from every user. */
  chatEnabled: boolean;
}

export interface ApiErrorBody {
  error: { message: string; code?: string };
}

/** Events streamed by POST /api/banners/:id/generate. */
export type GenerateEvent =
  | { type: 'status'; message: string }
  | { type: 'article'; article: ArticleDto }
  | { type: 'variant'; variant: VariantDto; banner: BannerSummaryDto; contentColors: ContentColorDto[] }
  /** Something that did not stop the run, for example a picture provider that failed. */
  | { type: 'notice'; message: string }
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

/** The short name each AI goes by in labels. */
export const MAKERS: Record<ProviderId, string> = { anthropic: 'Claude', openai: 'ChatGPT', gemini: 'Gemini' };

/**
 * A short name for a model id, for labels: "claude-fable-5-2" → "Fable 5.2", "gpt-image-2.6-sunburst" → "Image 2.6 Sunburst",
 * "gemini-nano-banana-2.1" → "Nano Banana 2.1". Dated snapshots lose their date.
 */
export function modelName(id: string): string {
  const words = id.replace(/^(claude|gpt|gemini)-/, '').replace(/-\d{8}$|-\d{4}-\d{2}-\d{2}$/, '').split('-');
  const out: string[] = [];
  for (const w of words) {
    // Claude ids write versions as separate numbers ("5-2"); join them with a dot.
    if (/^\d+$/.test(w) && out.length && /^\d+(\.\d+)?$/.test(out[out.length - 1]) && !out[out.length - 1].includes('.')) out[out.length - 1] += `.${w}`;
    else out.push(/^\d/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1));
  }
  return out.join(' ');
}

/** Short label of where a variant came from: the AI that made it, or how else it came about. */
export function variantSource(variant: Pick<VariantMetaDto, 'origin' | 'provider'>): string {
  if (variant.provider) return MAKERS[variant.provider] ?? variant.provider;
  return { template: 'Mẫu gốc', auto: 'AI tự động', chat: 'Chat với AI', copy: 'Bản sao' }[variant.origin];
}

export function variantThumbUrl(variantId: number, updatedAt: string, scale = 0.5): string {
  return `/api/variants/${variantId}/thumb?scale=${scale}&v=${encodeURIComponent(updatedAt)}`;
}
