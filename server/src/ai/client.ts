// Thin wrapper around the Anthropic SDK: one place that knows the model, the
// effort level, the refusal fallback and how API errors read to a user.
import Anthropic from '@anthropic-ai/sdk';
import { loadConfig as loadAnthropicProfile } from '@anthropic-ai/sdk/core/credentials';
import type { BetaMessageStream } from '@anthropic-ai/sdk/lib/BetaMessageStream';
import type { BetaMessageStreamParams } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { Config } from '../config';
import { HttpError } from '../http';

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

  /** `clientOptions` exists for tests, which point the client at a local stand-in for the API. */
  constructor(
    private readonly config: Config['ai'],
    private readonly clientOptions?: ConstructorParameters<typeof Anthropic>[0],
  ) {}

  get model(): string {
    return this.config.model;
  }

  /** Whether this machine has credentials for the API (an API key, a token, or an `ant auth login` profile). */
  async configured(): Promise<boolean> {
    // Explicit client options decide on their own, whatever this machine has configured.
    if (this.clientOptions) return Boolean(this.clientOptions.apiKey || this.clientOptions.authToken);
    if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return true;
    try {
      return (await loadAnthropicProfile()) !== null;
    } catch {
      return false;
    }
  }

  async requireConfigured(): Promise<void> {
    if (!(await this.configured())) {
      throw new HttpError(503, 'Tính năng AI chưa được cấu hình. Quản trị viên cần đặt ANTHROPIC_API_KEY trên server rồi khởi động lại.', 'ai_not_configured');
    }
  }

  /**
   * Start a streaming request. The model, the effort level and the refusal
   * fallback come from the configuration; callers supply the prompt.
   */
  stream(params: Omit<StreamParams, 'model' | 'betas' | 'fallbacks'>, signal?: AbortSignal): AiStream {
    // The zero-argument client reads ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN / the active profile.
    this.client ??= new Anthropic(this.clientOptions);
    const { effort, fallbacks, model } = this.config;
    const outputConfig = { ...(params.output_config ?? {}), ...(effort ? { effort } : {}) };
    return this.client.beta.messages.stream(
      {
        ...params,
        model,
        ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
        // When a safety classifier declines a request, the API retries it on the
        // model Anthropic recommends, inside the same call.
        ...(fallbacks ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
      },
      { signal },
    );
  }
}

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
}

export function addUsage(totals: UsageTotals, message: AiMessage): void {
  const u = message.usage;
  totals.inputTokens += u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
  totals.outputTokens += u.output_tokens;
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
    return { message: 'Khóa API của Anthropic không hợp lệ hoặc đã hết hạn. Quản trị viên cần kiểm tra ANTHROPIC_API_KEY trên server.', status: 'auth' };
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return { message: `Tài khoản API không có quyền dùng model "${model}".`, status: 'permission' };
  }
  if (err instanceof Anthropic.NotFoundError) {
    return { message: `Không tìm thấy model "${model}". Quản trị viên cần kiểm tra biến ANTHROPIC_MODEL.`, status: 'model_not_found' };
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
