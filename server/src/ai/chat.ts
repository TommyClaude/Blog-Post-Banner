// Manual mode: a conversation in which the model edits the banner with tools.
import { z } from 'zod';
import type { ChatEvent } from '../../../shared/api';
import type { BannerDoc } from '../../../shared/schema';
import type { UserRow } from '../auth';
import type { Deps } from '../app';
import type { SseStream } from '../http';
import { renderDocToPng, serverMeasurer } from '../render';
import { addChatMessage, getBannerRow, getStyle, getVariant, listChat, logGeneration, readArticle, saveVariantDoc } from '../store';
import {
  addUsage, AiError, describeAiError, finalMessageOrRetry,
  type AiContentBlockParam, type AiImageBlockParam, type AiMessage, type AiMessageParam, type AiToolResultBlockParam, type AiToolUseBlock, type UsageTotals,
} from './client';
import { CHAT_SYSTEM, chatStateText, stylePack } from './prompts';
import { runTool, toolDefinitions, ToolError, toolStatus, type ToolContext } from './tools';

export const ChatBody = z.strictObject({ message: z.string().trim().min(1, 'Hãy nhập nội dung').max(4000) });
export type ChatBody = z.infer<typeof ChatBody>;

/** Model turns allowed for one user message (each round of tool calls is a turn). */
const MAX_TURNS = 8;
/** Earlier messages of the conversation that are sent along. */
const HISTORY_LIMIT = 30;
/** Scale of the banner image shown to the model (1200 px wide banners become 800 px). */
const PREVIEW_SCALE = 2 / 3;

const TOOL_DEFINITIONS = toolDefinitions();

async function previewImage(doc: BannerDoc, deps: Deps): Promise<AiImageBlockParam> {
  const png = await renderDocToPng(doc, deps.files, PREVIEW_SCALE);
  return { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } };
}

/** Shorten long strings so a rejected tool input can be handed back without resending all of it. */
function abbreviate(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.length > 2400 ? `${value.slice(0, 600)} …[${value.length - 2100} characters omitted]… ${value.slice(-1500)}` : value;
  }
  if (Array.isArray(value)) return value.map(abbreviate);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, abbreviate(v)]));
  return value;
}

/**
 * Split a model turn into the content to send back and the tool calls to run.
 * When the API switched to a fallback model mid-turn, the turn contains a
 * `fallback` block: thinking and tool calls from before that block belong to the
 * model that declined, so they are neither echoed nor executed, while the
 * `fallback` block itself stays where it is.
 */
function splitTurn(message: AiMessage): { echo: AiContentBlockParam[]; toolUses: AiToolUseBlock[] } {
  const boundary = message.content.findLastIndex((block) => block.type === 'fallback');
  const echo = message.content.filter(
    (block, i) => i >= boundary || !(block.type === 'thinking' || block.type === 'redacted_thinking' || block.type === 'tool_use'),
  ) as AiContentBlockParam[];
  const toolUses = message.content.filter((block, i): block is AiToolUseBlock => block.type === 'tool_use' && i > boundary);
  return { echo, toolUses };
}

export async function runChat(deps: Deps, user: UserRow, bannerId: number, body: ChatBody, sse: SseStream<ChatEvent>): Promise<void> {
  const { db, ai } = deps;
  const started = Date.now();
  const usage: UsageTotals = { inputTokens: 0, outputTokens: 0 };
  const actions: string[] = [];
  let reply = '';
  let saved = false;

  /** Store the exchange once, so the conversation matches what happened to the banner. */
  const persist = (fallbackText: string) => {
    if (saved) return;
    saved = true;
    const userMessage = addChatMessage(db, bannerId, 'user', body.message);
    const message = addChatMessage(db, bannerId, 'assistant', reply.trim() || fallbackText, [...new Set(actions)]);
    sse.send({ type: 'message', message, userMessage });
  };

  try {
    const banner = getBannerRow(db, bannerId, user.id);
    const style = getStyle(db, banner.style_id);
    const variant = getVariant(db, banner.current_variant_id);
    if (!variant) throw new AiError('Không tìm thấy mẫu hiện tại của banner.', 'no_variant');
    const ctx: ToolContext = { config: style.config, m: serverMeasurer };
    let doc = variant.doc;

    sse.send({ type: 'status', message: 'AI đang xem banner…' });
    const pack = await stylePack(style, deps.files, serverMeasurer, deps.config.ai.maxReferences);
    const history = listChat(db, bannerId).slice(-HISTORY_LIMIT);
    const messages: AiMessageParam[] = [
      { role: 'user', content: pack },
      ...history.map((m): AiMessageParam => ({ role: m.role, content: m.content.slice(0, 4000) || '…' })),
      {
        role: 'user',
        content: [{ type: 'text', text: chatStateText(doc, serverMeasurer, readArticle(banner)) }, await previewImage(doc, deps), { type: 'text', text: body.message }],
      },
    ];

    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const before = reply;
      const message = await finalMessageOrRetry(
        () =>
          ai.stream(
            {
              max_tokens: 32000,
              system: [{ type: 'text', text: CHAT_SYSTEM, cache_control: { type: 'ephemeral' } }],
              tools: TOOL_DEFINITIONS,
              messages,
            },
            sse.signal,
          ),
        (stream) => {
          // A request that is issued again starts its text over.
          if (reply !== before) {
            reply = before;
            sse.send({ type: 'replace', text: reply });
          }
          stream.on('text', (delta) => {
            const piece = reply && reply === before ? `\n\n${delta}` : delta;
            reply += piece;
            sse.send({ type: 'text', delta: piece });
          });
          stream.on('streamEvent', (event) => {
            if (event.type !== 'content_block_start' || event.content_block.type !== 'tool_use') return;
            const status = toolStatus(event.content_block.name);
            if (status) sse.send({ type: 'status', message: status });
          });
        },
        sse.signal,
      );
      addUsage(usage, message);

      // A refusal can cut a tool call off mid-input: never run that turn's tools.
      if (message.stop_reason === 'refusal') throw new AiError('AI từ chối yêu cầu này. Bạn hãy thử diễn đạt theo cách khác.', 'refusal');
      const { echo, toolUses } = splitTurn(message);
      if (message.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: echo });
        continue;
      }
      if (toolUses.length === 0) break;
      // Input cut off at the token limit usually still parses; do not run it.
      if (message.stop_reason === 'max_tokens') throw new AiError('Câu trả lời của AI quá dài nên bị cắt giữa chừng. Hãy thử yêu cầu ngắn gọn hơn.', 'max_tokens');

      messages.push({ role: 'assistant', content: echo });
      const results: AiToolResultBlockParam[] = [];
      for (const use of toolUses) {
        let content: AiToolResultBlockParam['content'];
        let failed = false;
        try {
          const outcome = runTool(use.name, use.input, doc, ctx);
          if ('invalid' in outcome) {
            failed = true;
            content = JSON.stringify({ INVALID_JSON: JSON.stringify(abbreviate(use.input)), problems: outcome.invalid });
          } else {
            doc = outcome.doc;
            actions.push(outcome.action);
            const illustration = doc.elements.find((e) => e.type === 'svg' && e.role === 'illustration');
            const updatedAt = saveVariantDoc(db, bannerId, variant.id, doc, illustration?.type === 'svg' ? (illustration.concept ?? null) : null);
            sse.send({ type: 'doc', doc, action: outcome.action, updatedAt });
            content = outcome.preview ? [{ type: 'text', text: outcome.report }, await previewImage(doc, deps)] : outcome.report;
          }
        } catch (err) {
          if (!(err instanceof ToolError)) throw err;
          failed = true;
          content = err.message;
        }
        results.push({ type: 'tool_result', tool_use_id: use.id, content, ...(failed ? { is_error: true } : {}) });
      }
      messages.push({ role: 'user', content: results });
      sse.send({ type: 'status', message: 'AI đang kiểm tra kết quả…' });
    }

    persist(actions.length ? 'Đã cập nhật banner.' : 'Tôi chưa có phản hồi cho yêu cầu này. Bạn thử diễn đạt lại giúp tôi nhé.');
    logGeneration(db, { userId: user.id, bannerId, kind: 'chat', model: ai.model, ...usage, durationMs: Date.now() - started, status: 'ok' });
    sse.send({ type: 'done' });
  } catch (err) {
    const { message, status } = describeAiError(err, ai.model);
    // Changes that were already applied stay on the banner, so the exchange is kept too.
    if (actions.length) persist('Đã cập nhật banner.');
    logGeneration(db, {
      userId: user.id, bannerId, kind: 'chat', model: ai.model, ...usage, durationMs: Date.now() - started, status,
      error: err instanceof Error ? err.message.slice(0, 500) : String(err).slice(0, 500),
    });
    if (status !== 'aborted' && !sse.closed) console.error(`[ai] chat failed for banner ${bannerId}: ${err instanceof Error ? err.message : String(err)}`);
    sse.send({ type: 'error', message });
  } finally {
    sse.end();
  }
}
