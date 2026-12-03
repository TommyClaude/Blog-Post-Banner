// Auto mode: read an article, ask the model for the wording and the artwork,
// and add the result to the banner as a new variant.
import { z } from 'zod';
import type { GenerateEvent } from '../../../shared/api';
import { applyPalette, matchPalette } from '../../../shared/doc';
import { BannerDoc, type StyleConfig } from '../../../shared/schema';
import type { UserRow } from '../auth';
import type { Deps } from '../app';
import { now } from '../db';
import type { SseStream } from '../http';
import { serverMeasurer } from '../render';
import {
  addVariant, DEFAULT_BANNER_NAME, getBannerRow, getBannerSummary, getStyle, getVariant, logGeneration, previousConcepts, readArticle, usedPalettes,
  type StoredArticle,
} from '../store';
import { SvgError } from '../svg';
import { articleFromText, fetchArticle, normalizeArticleUrl } from './article';
import { addUsage, AiError, describeAiError, finalMessageOrRetry, messageText, type AiMessage, type UsageTotals } from './client';
import { composeVariant } from './compose';
import { AUTO_SYSTEM, autoOutputSchema, autoRequestText, stylePack } from './prompts';

export const GenerateBody = z.strictObject({
  /** Link to the article. May be omitted when the banner already has an article or `text` is given. */
  url: z.string().trim().max(2000).optional(),
  /** Article text pasted by the user, for pages the server cannot read. */
  text: z.string().max(200_000).optional(),
  title: z.string().trim().max(300).optional(),
  /** Keep the current title and badge; only the artwork (and the colours) change. */
  keepText: z.boolean().optional(),
  /** Keep the current colours. */
  keepPalette: z.boolean().optional(),
});
export type GenerateBody = z.infer<typeof GenerateBody>;

const AutoOutput = z.object({
  title_lines: z.array(z.string()).min(1).max(8),
  category: z.string(),
  concept: z.string(),
  mark: z.object({ asset: z.string(), x: z.number(), y: z.number(), width: z.number() }),
  svg: z.string().min(20),
});

/** The model answered, but with something that cannot be turned into a banner. Worth one more try. */
class InvalidOutput extends Error {}

function safeUrl(input: string | undefined): string | null {
  if (!input) return null;
  try {
    return normalizeArticleUrl(input).toString();
  } catch {
    return null;
  }
}

async function resolveArticle(banner: { source_url: string | null; article: string | null }, body: GenerateBody, sse: SseStream<GenerateEvent>): Promise<{ article: StoredArticle; sourceUrl: string | null }> {
  const stored = readArticle(banner);
  const pasted = body.text?.trim();
  if (pasted) {
    const sourceUrl = safeUrl(body.url) ?? banner.source_url;
    return { article: articleFromText(pasted, body.title, sourceUrl), sourceUrl };
  }
  if (body.url) {
    const sourceUrl = normalizeArticleUrl(body.url).toString();
    // Asking for another variant of the same article does not fetch the page again.
    if (stored && stored.text && banner.source_url === sourceUrl) return { article: stored, sourceUrl };
    sse.send({ type: 'status', message: 'Đang đọc bài viết…' });
    return { article: await fetchArticle(sourceUrl, sse.signal), sourceUrl };
  }
  if (stored) return { article: stored, sourceUrl: banner.source_url };
  throw new AiError('Hãy nhập link bài viết hoặc dán nội dung bài viết.', 'no_article');
}

/** A palette this banner has not used yet; any other palette once all were used. */
function pickPalette(config: StyleConfig, used: number[], current: number): number {
  const all = config.palettes.map((_, i) => i);
  let pool = all.filter((i) => i !== current && !used.includes(i));
  if (pool.length === 0) pool = all.filter((i) => i !== current);
  if (pool.length === 0) pool = all;
  return pool[Math.floor(Math.random() * pool.length)];
}

export async function runGenerate(deps: Deps, user: UserRow, bannerId: number, body: GenerateBody, sse: SseStream<GenerateEvent>): Promise<void> {
  const { db, ai } = deps;
  const started = Date.now();
  const usage: UsageTotals = { inputTokens: 0, outputTokens: 0 };
  try {
    const banner = getBannerRow(db, bannerId, user.id);
    const style = getStyle(db, banner.style_id);
    const config = style.config;
    const current = getVariant(db, banner.current_variant_id);
    if (!current) throw new AiError('Không tìm thấy mẫu hiện tại của banner.', 'no_variant');

    const { article, sourceUrl } = await resolveArticle(banner, body, sse);
    const name = banner.name === DEFAULT_BANNER_NAME && article.title ? article.title.slice(0, 120) : banner.name;
    db.run('UPDATE banners SET source_url = ?, article = ?, name = ?, updated_at = ? WHERE id = ?', sourceUrl, JSON.stringify(article), name, now(), bannerId);
    sse.send({ type: 'article', article: { url: article.url, title: article.title, excerpt: article.excerpt } });

    // The first generation fills in the template the user is looking at, colours
    // included. Later ones move to a palette the banner has not used yet.
    const currentPalette = matchPalette(current.doc, config.palettes);
    const paletteIndex = body.keepPalette || current.origin === 'template' ? currentPalette : pickPalette(config, usedPalettes(db, bannerId), currentPalette);
    const base = paletteIndex >= 0 && paletteIndex !== currentPalette ? applyPalette(current.doc, config.palettes[paletteIndex]) : current.doc;

    const title = base.elements.find((e) => e.type === 'text' && e.role === 'title');
    const badge = base.elements.find((e) => e.type === 'badge' && e.role === 'badge');
    const keepText = Boolean(body.keepText) && title?.type === 'text';

    const pack = await stylePack(style, deps.files, serverMeasurer, deps.config.ai.maxReferences);
    const request = autoRequestText({
      article,
      background: base.background,
      titleColor: title?.type === 'text' ? title.color : null,
      badgeFill: badge?.type === 'badge' ? badge.fill : null,
      badgeText: badge?.type === 'badge' ? badge.color : null,
      previousConcepts: previousConcepts(db, bannerId),
      fixedText: keepText && title?.type === 'text' ? { titleLines: title.text.split('\n'), category: badge?.type === 'badge' ? badge.text : null } : null,
    });
    const start = () =>
      ai.stream(
        {
          max_tokens: 32000,
          system: [{ type: 'text', text: AUTO_SYSTEM, cache_control: { type: 'ephemeral' } }],
          messages: [{ role: 'user', content: [...pack, { type: 'text', text: request }] }],
          output_config: { format: { type: 'json_schema', schema: autoOutputSchema(config) } },
        },
        sse.signal,
      );

    const build = (message: AiMessage): { doc: BannerDoc; concept: string } => {
      // A refusal comes back as a normal response; its content is empty or partial.
      if (message.stop_reason === 'refusal') throw new AiError('AI từ chối tạo banner cho nội dung này. Hãy thử với một bài viết khác.', 'refusal');
      if (message.stop_reason === 'max_tokens') throw new InvalidOutput('The answer was cut off');
      let output: z.infer<typeof AutoOutput>;
      try {
        output = AutoOutput.parse(JSON.parse(messageText(message)));
      } catch {
        throw new InvalidOutput('The answer is not the expected JSON');
      }
      try {
        const doc = composeVariant(
          base,
          config,
          {
            ...(keepText ? {} : { titleLines: output.title_lines, category: output.category.trim().slice(0, 120) || undefined }),
            art: { svg: output.svg, concept: output.concept, mark: output.mark },
          },
          serverMeasurer,
        );
        return { doc: BannerDoc.parse(doc), concept: output.concept.replace(/\s+/g, ' ').trim().slice(0, 600) };
      } catch (err) {
        if (err instanceof SvgError || err instanceof z.ZodError) throw new InvalidOutput(err.message);
        throw err;
      }
    };

    let result: { doc: BannerDoc; concept: string } | null = null;
    for (let attempt = 1; !result; attempt++) {
      sse.send({ type: 'status', message: attempt === 1 ? 'AI đang lên ý tưởng…' : 'Bản vẽ chưa đạt, AI đang vẽ lại…' });
      let drawing = false;
      const message = await finalMessageOrRetry(
        start,
        (stream) => {
          stream.on('text', () => {
            if (drawing) return;
            drawing = true;
            sse.send({ type: 'status', message: 'AI đang vẽ hình minh họa…' });
          });
        },
        sse.signal,
      );
      addUsage(usage, message);
      try {
        result = build(message);
      } catch (err) {
        if (!(err instanceof InvalidOutput)) throw err;
        if (attempt >= 2) throw new AiError('AI trả về hình minh họa không dùng được. Hãy bấm tạo lại.', 'invalid_output');
      }
    }

    const variant = addVariant(db, { bannerId, origin: 'auto', concept: result.concept || null, paletteIndex: paletteIndex >= 0 ? paletteIndex : null, doc: result.doc });
    logGeneration(db, { userId: user.id, bannerId, kind: 'auto', model: ai.model, ...usage, durationMs: Date.now() - started, status: 'ok' });
    sse.send({ type: 'variant', variant, banner: getBannerSummary(db, bannerId, user.id) });
    sse.send({ type: 'done' });
  } catch (err) {
    const { message, status } = describeAiError(err, ai.model);
    logGeneration(db, {
      userId: user.id, bannerId, kind: 'auto', model: ai.model, ...usage, durationMs: Date.now() - started, status,
      error: err instanceof Error ? err.message.slice(0, 500) : String(err).slice(0, 500),
    });
    if (status !== 'aborted' && !sse.closed) console.error(`[ai] generate failed for banner ${bannerId}: ${err instanceof Error ? err.message : String(err)}`);
    sse.send({ type: 'error', message });
  } finally {
    sse.end();
  }
}
