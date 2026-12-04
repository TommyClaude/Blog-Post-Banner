// Manual mode: a conversation in which the model edits the banner with tools.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { z } from 'zod';
import type { ChatEvent } from '../../../shared/api';
import type { BannerDoc } from '../../../shared/schema';
import type { UserRow } from '../auth';
import type { Deps } from '../app';
import type { SseStream } from '../http';
import { renderDocToPng, serverMeasurer } from '../render';
import { rasterizeSvg } from '../svg';
import { findBrandLogo, resolveBrandLogo } from '../brands';
import { addChatMessage, getBannerRow, getStyle, getVariant, listChat, logGeneration, readArticle, saveVariantDoc } from '../store';
import {
  addUsage, noUsage, AiError, describeAiError, finalMessageOrRetry,
  type AiContentBlockParam, type AiImageBlockParam, type AiMessage, type AiMessageParam, type AiToolResultBlockParam, type AiToolUseBlock,
} from './client';
import { CHAT_SYSTEM, chatStateText, stylePack } from './prompts';
import { runTool, toolDefinitions, ToolError, toolStatus, type ToolContext } from './tools';

/** Reference images one chat message can carry. */
const MAX_ATTACHMENTS = 4;

export const ChatBody = z
  .strictObject({
    message: z.string().trim().max(4000).default(''),
    /** Ids of images the user uploaded for the AI to look at. */
    images: z.array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)).max(MAX_ATTACHMENTS, `Đính kèm tối đa ${MAX_ATTACHMENTS} hình`).default([]),
  })
  .refine((b) => b.message.length > 0 || b.images.length > 0, { message: 'Hãy nhập nội dung', path: ['message'] });
export type ChatBody = z.infer<typeof ChatBody>;

/** Model turns allowed for one user message (each round of tool calls is a turn). */
const MAX_TURNS = 8;
/** Earlier messages of the conversation that are sent along. */
const HISTORY_LIMIT = 30;
/** Scale of the banner image shown to the model (1200 px wide banners become 800 px). */
const PREVIEW_SCALE = 2 / 3;

const TOOL_DEFINITIONS = toolDefinitions();
/** Longest side of an attached image as the model sees it; larger images are scaled down. */
const ATTACHMENT_SIDE = 1568;

/** An image the user attached, as the model receives it. Only the user's own uploads can be attached. */
async function attachmentBlock(deps: Deps, user: UserRow, fileId: string): Promise<AiImageBlockParam> {
  const row = deps.files.row(fileId);
  const file = row && row.purpose === 'upload' && row.owner_id === user.id ? deps.files.read(fileId) : null;
  if (!file) throw new AiError('Không tìm thấy hình đính kèm. Hãy tải hình lên lại.', 'attachment');
  const source = file.mime === 'image/svg+xml' ? rasterizeSvg(file.data.toString('utf8'), ATTACHMENT_SIDE).png() : file.data;
  const image = await loadImage(source);
  const scale = Math.min(1, ATTACHMENT_SIDE / Math.max(image.width, image.height));
  const canvas = createCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return { type: 'image', source: { type: 'base64', media_type: 'image/png', data: canvas.toBuffer('image/png').toString('base64') } };
}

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
  const usage = noUsage();
  const actions: string[] = [];
  let reply = '';
  let saved = false;

  /** Store the exchange once, so the conversation matches what happened to the banner. */
  const persist = (fallbackText: string) => {
    if (saved) return;
    saved = true;
    const userMessage = addChatMessage(db, bannerId, 'user', body.message, [], body.images);
    const message = addChatMessage(db, bannerId, 'assistant', reply.trim() || fallbackText, [...new Set(actions)]);
    sse.send({ type: 'message', message, userMessage });
  };

  try {
    const banner = getBannerRow(db, bannerId, user.id);
    const style = getStyle(db, banner.style_id);
    const variant = getVariant(db, banner.current_variant_id);
    if (!variant) throw new AiError('Không tìm thấy mẫu hiện tại của banner.', 'no_variant');
    // Brand logos the model finds during the turn become assets of this context only, not of the style.
    const ctx: ToolContext = {
      config: { ...style.config, assets: [...style.config.assets] },
      m: serverMeasurer,
      findBrand: (name) => findBrandLogo(db, deps.files, name)?.asset ?? null,
    };
    let doc = variant.doc;

    const attachments = await Promise.all(body.images.map((id) => attachmentBlock(deps, user, id)));
    sse.send({ type: 'status', message: 'AI đang xem banner…' });
    const pack = await stylePack(style, deps.files, serverMeasurer, deps.config.ai.maxReferences);
    const history = listChat(db, bannerId).slice(-HISTORY_LIMIT);
    const messages: AiMessageParam[] = [
      { role: 'user', content: pack },
      // Images attached to earlier messages are not sent again; a note says they were there.
      ...history.map((m): AiMessageParam => ({
        role: m.role,
        content: `${m.content.slice(0, 4000)}${m.images.length ? `\n[${m.images.length} reference image(s) were attached to this message]` : ''}`.trim() || '…',
      })),
      {
        role: 'user',
        content: [
          { type: 'text', text: chatStateText(doc, serverMeasurer, readArticle(banner)) },
          await previewImage(doc, deps),
          ...(attachments.length
            ? [
                {
                  type: 'text' as const,
                  text: `The user attached ${attachments.length} reference image(s) below. They are references to follow (a layout, an illustration, colours, a style), not part of the banner; the tool has no way to place them on the banner.`,
                },
                ...attachments,
              ]
            : []),
          { type: 'text', text: body.message || 'Use the attached image(s) as a reference for this banner.' },
        ],
      },
    ];

    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const before = reply;
      const message = await finalMessageOrRetry(
        () =>
          ai.stream(
            {
              max_tokens: deps.ai.maxTokens,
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
          // A brand looked up for the first time may have to be fetched from WordPress.org, which the tool itself cannot wait for.
          if (use.name === 'find_brand_logo' && typeof (use.input as { brand?: unknown })?.brand === 'string') {
            await resolveBrandLogo(db, deps.files, (use.input as { brand: string }).brand);
          }
          const outcome = runTool(use.name, use.input, doc, ctx);
          if ('invalid' in outcome) {
            failed = true;
            content = JSON.stringify({ INVALID_JSON: JSON.stringify(abbreviate(use.input)), problems: outcome.invalid });
          } else {
            // A lookup changes nothing on the banner: no save, no undo step.
            if (outcome.doc === doc) {
              content = outcome.report;
              results.push({ type: 'tool_result', tool_use_id: use.id, content });
              continue;
            }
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
    logGeneration(deps, { userId: user.id, bannerId, kind: 'chat', model: ai.model, ...usage, durationMs: Date.now() - started, status: 'ok' });
    sse.send({ type: 'done' });
  } catch (err) {
    const { message, status } = describeAiError(err, ai.model);
    // Changes that were already applied stay on the banner, so the exchange is kept too.
    if (actions.length) persist('Đã cập nhật banner.');
    logGeneration(deps, {
      userId: user.id, bannerId, kind: 'chat', model: ai.model, ...usage, durationMs: Date.now() - started, status,
      error: err instanceof Error ? err.message.slice(0, 500) : String(err).slice(0, 500),
    });
    if (status !== 'aborted' && !sse.closed) console.error(`[ai] chat failed for banner ${bannerId}: ${err instanceof Error ? err.message : String(err)}`);
    sse.send({ type: 'error', message });
  } finally {
    sse.end();
  }
}
