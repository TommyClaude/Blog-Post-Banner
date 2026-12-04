// Thin wrapper around the Anthropic SDK: one place that knows the model, the
// effort level, the refusal fallback and how API errors read to a user.
import type { Effort } from '../config';
import Anthropic from '@anthropic-ai/sdk';
import { loadConfig as loadAnthropicProfile } from '@anthropic-ai/sdk/core/credentials';
import type { BetaMessageStream } from '@anthropic-ai/sdk/lib/BetaMessageStream';
import type { BetaMessageStreamParams } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { Config } from '../config';
import { HttpError } from '../http';
import type { Settings } from '../settings';

export type StreamParams = BetaMessageStreamParams;
export type AiStream = BetaMessageStream;
export type AiMessage = Anthropic.Beta.BetaMessage;
export type AiMessageParam = Anthropic.Beta.BetaMessageParam;
export type AiContentBlockParam = Anthropic.Beta.BetaContentBlockParam;
export type AiTextBlockParam = Anthropic.Beta.BetaTextBlockParam;
export type AiImageBlockParam = Anthropic.Beta.BetaImageBlockParam;
export type AiTool = Anthropic.Beta.BetaTool;
export type AiToolUseBlock = Anthropic.Beta.BetaToolUseBlock;
export type AiToolResultBlockParam = Anthropic.Beta.BetaToolResultBlockParam;

/** A failure of the AI step with a message that can be shown to the user. */
export class AiError extends Error {
  constructor(
    message: string,
    readonly status: string = 'error',
  ) {
    super(message);
  }
}

const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export class AiService {
  private client: Anthropic | null = null;
  private clientKey: string | null = null;

  /**
   * `clientOptions` exists for tests, which point the client at a local stand-in for the API.
   * `settings` supplies the key and the model an administrator saved in the app.
   */
  constructor(
    private readonly config: Config['ai'],
    private readonly clientOptions?: ConstructorParameters<typeof Anthropic>[0],
    private readonly settings?: Settings,
  ) {}

  get model(): string {
    return this.settings?.model('anthropic', this.config.model) ?? this.config.model;
  }

  /** Where the credentials come from: the settings page, the environment, an `ant auth login` profile, or nowhere. */
  async keySource(): Promise<'saved' | 'env' | 'profile' | null> {
    if (this.settings?.savedKey('anthropic')) return 'saved';
    // Explicit client options decide on their own, whatever this machine has configured.
    if (this.clientOptions) return this.clientOptions.apiKey || this.clientOptions.authToken ? 'env' : null;
    if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return 'env';
    try {
      return (await loadAnthropicProfile()) !== null ? 'profile' : null;
    } catch {
      return null;
    }
  }

  /** Whether the server has credentials for the API. */
  async configured(): Promise<boolean> {
    return (await this.keySource()) !== null;
  }

  async requireConfigured(): Promise<void> {
    if (!(await this.configured())) {
      throw new HttpError(503, 'Tính năng AI chưa được cấu hình. Quản trị viên cần nhập API key của Anthropic trong mục "Cài đặt AI".', 'ai_not_configured');
    }
  }

  /** The SDK client for the key in use; rebuilt when an administrator saves another key. */
  sdk(): Anthropic {
    const saved = this.settings?.savedKey('anthropic') ?? null;
    if (!this.client || saved !== this.clientKey) {
      // Without a saved key the client reads ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN / the active profile.
      this.client = new Anthropic(saved ? { ...this.clientOptions, apiKey: saved, authToken: null } : this.clientOptions);
      this.clientKey = saved;
    }
    return this.client;
  }

  /**
   * Output tokens one request may use. Thinking counts against them, and at the higher efforts Claude
   * thinks long enough that 32,000 would cut the answer off before the drawing is complete.
   */
  get maxTokens(): number {
    const effort = this.effort;
    return effort === 'max' || effort === 'xhigh' ? 96_000 : effort === 'high' ? 48_000 : 32_000;
  }

  /** The effort sent with each request: the one chosen on the settings page, else AI_EFFORT. */
  get effort(): Effort | null {
    return this.settings?.effort() ?? this.config.effort;
  }

  /**
   * Start a streaming request. The model, the effort level and the refusal
   * fallback come from the configuration; callers supply the prompt.
   */
  stream(params: Omit<StreamParams, 'model' | 'betas' | 'fallbacks'>, signal?: AbortSignal, modelOverride?: string): AiStream {
    const { fallbacks } = this.config;
    const effort = this.effort;
    const model = modelOverride ?? this.model;
    const outputConfig = { ...(params.output_config ?? {}), ...(effort ? { effort } : {}) };
    return this.sdk().beta.messages.stream(
      {
        ...params,
        model,
        ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
        // When a safety classifier declines a request, the API retries it on the
        // model Anthropic recommends, inside the same call.
        // Haiku models have no such fallback, and the API rejects the option for them.
        ...(fallbacks && !model.includes('haiku') ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
      },
      { signal },
    );
  }
}

export interface UsageTotals {
  /** All input tokens, the cached ones included. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export const noUsage = (): UsageTotals => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });

export function addUsage(totals: UsageTotals, message: AiMessage): void {
  const u = message.usage;
  const read = u.cache_read_input_tokens ?? 0;
  const write = u.cache_creation_input_tokens ?? 0;
  totals.inputTokens += u.input_tokens + read + write;
  totals.outputTokens += u.output_tokens;
  totals.cacheReadTokens += read;
  totals.cacheWriteTokens += write;
}

/** All text of a message, in order. */
export function messageText(message: AiMessage): string {
  let out = '';
  for (const block of message.content) if (block.type === 'text') out += block.text;
  return out;
}

/**
 * Wait for a streamed message. A dropped connection or tool input that could not
 * be parsed is not an API error; those reject with a plain error and the caller
 * may issue the request again. API errors are always rethrown.
 */
export async function finalMessageOrRetry(start: () => AiStream, onStream: (stream: AiStream) => void, signal?: AbortSignal): Promise<AiMessage> {
  for (let attempt = 0; ; attempt++) {
    const stream = start();
    onStream(stream);
    try {
      return await stream.finalMessage();
    } catch (err) {
      if (err instanceof Anthropic.APIError || signal?.aborted || attempt >= 2) throw err;
    }
  }
}

/** Turn any failure of an AI request into a message for the user and a short status for the log. */
export function describeAiError(err: unknown, model: string): { message: string; status: string } {
  if (err instanceof AiError) return { message: err.message, status: err.status };
  if (err instanceof HttpError) return { message: err.message, status: err.code ?? 'error' };
  if (err instanceof Anthropic.APIUserAbortError) return { message: 'Đã hủy yêu cầu.', status: 'aborted' };
  if (err instanceof Anthropic.AuthenticationError) {
    return { message: 'API key của Anthropic không hợp lệ hoặc đã hết hạn. Quản trị viên cần kiểm tra API key trong mục "Cài đặt AI".', status: 'auth' };
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return { message: `Tài khoản API không có quyền dùng model "${model}".`, status: 'permission' };
  }
  if (err instanceof Anthropic.NotFoundError) {
    return { message: `Không tìm thấy model "${model}". Quản trị viên cần kiểm tra tên model trong mục "Cài đặt AI".`, status: 'model_not_found' };
  }
  if (err instanceof Anthropic.RateLimitError) {
    return { message: 'Dịch vụ AI đang giới hạn tần suất gọi. Vui lòng thử lại sau ít phút.', status: 'rate_limited' };
  }
  if (err instanceof Anthropic.BadRequestError) {
    return { message: `Dịch vụ AI không chấp nhận yêu cầu này (${err.message}).`, status: 'bad_request' };
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return { message: 'Không kết nối được tới dịch vụ AI. Vui lòng thử lại.', status: 'connection' };
  }
  if (err instanceof Anthropic.APIError) {
    return { message: 'Dịch vụ AI đang quá tải hoặc gặp sự cố. Vui lòng thử lại sau ít phút.', status: `api_${err.status ?? 'error'}` };
  }
  return { message: 'Đã xảy ra lỗi khi làm việc với AI. Vui lòng thử lại.', status: 'error' };
}
