// Settings an administrator changes in the app: the API keys of the AI
// providers, their models, the prices used for cost estimates and budgets.
// Keys are encrypted with a key file that lives next to the database, so a copy
// of the database alone does not reveal them.
import type { Effort } from './config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ProviderId } from '../../shared/api';
import type { Db } from './db';

export const PROVIDER_IDS: ProviderId[] = ['anthropic', 'openai', 'gemini'];

export interface ProviderInfo {
  label: string;
  purpose: string;
  /** Environment variable that can supply the key instead of the settings page. */
  envKey: string;
  defaultModel: string;
  /** Models offered in the settings page, the recommended one first. */
  models: Array<{ id: string; label: string }>;
  /** Monthly spending limit in USD until an administrator sets another one. */
  defaultBudgetUsd: number;
  /** Where an administrator creates an API key. */
  keyUrl: string;
  billingUrl: string;
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  anthropic: {
    label: 'Claude (Anthropic)',
    purpose: 'Đọc bài, viết tiêu đề, chọn màu, vẽ hình minh họa vector và chat',
    envKey: 'ANTHROPIC_API_KEY',
    defaultModel: 'claude-opus-5-5',
    models: [
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 — khuyên dùng: vẽ đẹp, giá vừa phải' },
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2 — mạnh nhất, giá gấp đôi Opus' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 — nhanh hơn, giá bằng một nửa Opus' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 — rẻ nhất, hình đơn giản hơn' },
    ],
    defaultBudgetUsd: 200,
    keyUrl: 'https://platform.claude.com/settings/keys',
    billingUrl: 'https://platform.claude.com/settings/billing',
  },
  openai: {
    label: 'ChatGPT (OpenAI)',
    purpose: 'Tạo hình minh họa dạng ảnh',
    envKey: 'OPENAI_API_KEY',
    defaultModel: 'gpt-image-2.6-flare',
    models: [
      { id: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare — khuyên dùng: nhanh, hợp hình minh họa phẳng' },
      { id: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 Sunburst — chi tiết hơn, chậm hơn' },
      { id: 'gpt-image-2', label: 'GPT Image 2 — đời trước' },
    ],
    defaultBudgetUsd: 100,
    keyUrl: 'https://platform.openai.com/api-keys',
    billingUrl: 'https://platform.openai.com/settings/organization/billing/overview',
  },
  gemini: {
    label: 'Gemini (Google)',
    purpose: 'Tạo hình minh họa dạng ảnh',
    envKey: 'GEMINI_API_KEY',
    defaultModel: 'gemini-nano-banana-2.1',
    models: [
      { id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1 — khuyên dùng: mới nhất, giá thấp' },
      { id: 'gemini-3.1-flash-lite-image', label: 'Nano Banana 2 Lite — nhanh và rẻ nhất' },
      { id: 'gemini-3.1-flash-image', label: 'Nano Banana 2 — giá gấp đôi' },
      { id: 'gemini-3-pro-image', label: 'Nano Banana Pro — cao cấp, giá gấp bốn' },
    ],
    defaultBudgetUsd: 100,
    keyUrl: 'https://aistudio.google.com/apikey',
    billingUrl: 'https://aistudio.google.com/usage',
  },
};

/** USD per million tokens: [input, output]. Used until an administrator enters other prices. */
const PRICES: Array<[RegExp, number, number]> = [
  [/^claude-(fable|mythos)-5-2/, 8, 40],
  [/^claude-(fable|mythos)-5/, 10, 50],
  [/^claude-opus-5-5/, 4, 20],
  [/^claude-opus/, 5, 25],
  [/^claude-sonnet/, 2, 10],
  [/^claude-haiku-5/, 0.1, 0.5],
  [/^claude-haiku/, 1, 5],
  [/^gpt-image/, 5, 30],
  [/^gemini-3-pro-image/, 2, 120],
  [/^gemini-3\.1-flash-image/, 0.5, 60],
  [/^gemini-3\.1-flash-lite-image/, 0.25, 30],
  [/^gemini-nano-banana/, 1.5, 30],
  [/^gemini/, 0.3, 30],
];

export function defaultPrice(model: string): { priceIn: number; priceOut: number } {
  const hit = PRICES.find(([re]) => re.test(model));
  return hit ? { priceIn: hit[1], priceOut: hit[2] } : { priceIn: 0, priceOut: 0 };
}

/** First instant of the current month (UTC), in the form timestamps are stored. */
export function monthStart(): string {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
}

export interface ProviderSettings {
  /** Encrypted key, or null when none is saved. */
  key: string | null;
  keyHint: string | null;
  model: string | null;
  /** A second model whose result is made next to the first one's, to compare them; null for none. */
  compareModel: string | null;
  priceIn: number | null;
  priceOut: number | null;
  budgetUsd: number | null;
  /** How hard an image model works on a picture; null is the default (standard). */
  quality: ImageQuality | null;
  /** Claude's effort; null uses AI_EFFORT. */
  effort: Effort | null;
}

/** "standard": the model's usual effort; "high": OpenAI's high quality, Gemini thinking hard before it draws. */
export type ImageQuality = 'standard' | 'high';

const EMPTY: ProviderSettings = { key: null, keyHint: null, model: null, compareModel: null, priceIn: null, priceOut: null, budgetUsd: null, quality: null, effort: null };

export interface ProviderPatch {
  /** A new key; null removes the saved one. */
  apiKey?: string | null;
  model?: string | null;
  compareModel?: string | null;
  priceIn?: number | null;
  priceOut?: number | null;
  budgetUsd?: number | null;
  quality?: ImageQuality | null;
  effort?: Effort | null;
}

export interface TokenCounts {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export class Settings {
  private secret: Buffer | null = null;
  private cache: Record<ProviderId, ProviderSettings> | null = null;

  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
  ) {}

  // -- generic values

  get(key: string): string | null {
    return this.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value ?? null;
  }

  set(key: string, value: string): void {
    this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
  }

  // -- encryption of API keys

  private secretKey(): Buffer {
    if (this.secret) return this.secret;
    const file = path.join(this.dataDir, 'secret.key');
    try {
      this.secret = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
    } catch {
      this.secret = crypto.randomBytes(32);
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(file, this.secret.toString('base64'), { mode: 0o600 });
    }
    return this.secret;
  }

  private encrypt(plain: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.secretKey(), iv);
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
  }

  /** Null when the key file changed since the value was saved (the key must be entered again). */
  private decrypt(stored: string): string | null {
    try {
      const [iv, tag, body] = stored.split('.').map((part) => Buffer.from(part, 'base64'));
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.secretKey(), iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }

  // -- providers

  private all(): Record<ProviderId, ProviderSettings> {
    if (this.cache) return this.cache;
    let stored: Partial<Record<ProviderId, Partial<ProviderSettings>>> = {};
    try {
      stored = JSON.parse(this.get('ai_providers') ?? '{}');
    } catch {
      // Unreadable settings start over empty.
    }
    this.cache = Object.fromEntries(PROVIDER_IDS.map((id) => [id, { ...EMPTY, ...(stored[id] ?? {}) }])) as Record<ProviderId, ProviderSettings>;
    return this.cache;
  }

  provider(id: ProviderId): ProviderSettings {
    return this.all()[id];
  }

  update(id: ProviderId, patch: ProviderPatch): void {
    const next = { ...this.all()[id] };
    if (patch.apiKey !== undefined) {
      const key = patch.apiKey?.trim() || null;
      next.key = key ? this.encrypt(key) : null;
      next.keyHint = key ? key.slice(-4) : null;
    }
    if (patch.model !== undefined) next.model = patch.model?.trim() || null;
    if (patch.compareModel !== undefined) next.compareModel = patch.compareModel?.trim() || null;
    if (patch.priceIn !== undefined) next.priceIn = patch.priceIn;
    if (patch.priceOut !== undefined) next.priceOut = patch.priceOut;
    if (patch.budgetUsd !== undefined) next.budgetUsd = patch.budgetUsd;
    if (patch.quality !== undefined) next.quality = patch.quality;
    if (patch.effort !== undefined) next.effort = patch.effort;
    const all = { ...this.all(), [id]: next };
    this.set('ai_providers', JSON.stringify(all));
    this.cache = all;
  }

  /** The key saved in the settings page, if any. */
  savedKey(id: ProviderId): string | null {
    const stored = this.provider(id).key;
    return stored ? this.decrypt(stored) : null;
  }

  /** The key to use: the saved one, else the provider's environment variable. */
  apiKey(id: ProviderId): string | null {
    return this.savedKey(id) ?? (process.env[PROVIDERS[id].envKey]?.trim() || null);
  }

  model(id: ProviderId, fallback = PROVIDERS[id].defaultModel): string {
    return this.provider(id).model ?? fallback;
  }

  /** The picture quality an image model is asked for; standard unless an administrator chose high. */
  quality(id: ProviderId): ImageQuality {
    return this.provider(id).quality ?? 'standard';
  }

  /** Claude's effort chosen on the settings page; null leaves the server's AI_EFFORT in force. */
  effort(): Effort | null {
    return this.provider('anthropic').effort;
  }

  /** The comparison model, unless it is unset or the same as the main one. */
  compareModel(id: ProviderId, main = this.model(id)): string | null {
    const compare = this.provider(id).compareModel;
    return compare && compare !== main ? compare : null;
  }

  /** "Chat with AI" in the editor; on unless an administrator switched it off. */
  chatEnabled(): boolean {
    return this.get('chat_enabled') !== '0';
  }

  setChatEnabled(on: boolean): void {
    this.set('chat_enabled', on ? '1' : '0');
  }

  /** The monthly spending limit in USD: the administrator's, else the provider's default. */
  budget(id: ProviderId): number {
    return this.provider(id).budgetUsd ?? PROVIDERS[id].defaultBudgetUsd;
  }

  /** Estimated spend on a provider since the start of the current month (UTC). */
  monthSpend(id: ProviderId): number {
    return this.db.get<{ cost: number | null }>('SELECT SUM(cost_usd) AS cost FROM generations WHERE provider = ? AND created_at >= ?', id, monthStart())?.cost ?? 0;
  }

  /** Why no further request may go to the provider this month, or null while its limit is not reached. */
  overBudget(id: ProviderId): string | null {
    const limit = this.budget(id);
    if (this.monthSpend(id) < limit) return null;
    return `${PROVIDERS[id].label} đã dùng hết hạn mức $${limit} của tháng này. Quản trị viên có thể nâng hạn mức trong mục "Cài đặt AI".`;
  }

  prices(id: ProviderId, model: string): { priceIn: number; priceOut: number; custom: boolean } {
    const p = this.provider(id);
    const d = defaultPrice(model);
    return { priceIn: p.priceIn ?? d.priceIn, priceOut: p.priceOut ?? d.priceOut, custom: p.priceIn !== null || p.priceOut !== null };
  }

  /** Estimated cost of a request in USD. Cached input is billed at a fraction of the input price, cache writes at a premium. */
  cost(id: ProviderId, model: string, t: TokenCounts): number {
    const { priceIn, priceOut } = this.prices(id, model);
    const read = t.cacheReadTokens ?? 0;
    const write = t.cacheWriteTokens ?? 0;
    const plain = Math.max(0, t.inputTokens - read - write);
    return (plain * priceIn + read * priceIn * 0.05 + write * priceIn * 1.25 + t.outputTokens * priceOut) / 1_000_000;
  }
}
