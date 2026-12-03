// Illustration candidates: several AI providers each draw one for the same
// banner, the user compares them and places the best one.
import { z } from 'zod';
import type { ArtworkDto, ArtworkEvent, ProviderId } from '../../../shared/api';
import { fileUrl, type BannerDoc, type ImageElement, type StyleConfig } from '../../../shared/schema';
import type { TextMeasurer } from '../../../shared/text';
import type { UserRow } from '../auth';
import type { Deps } from '../app';
import type { SseStream } from '../http';
import { serverMeasurer } from '../render';
import { PROVIDERS } from '../settings';
import { addArtwork, artworkConcepts, getBannerRow, getStyle, getVariant, logGeneration, previousConcepts, readArticle, type ArtworkRow } from '../store';
import { measureInk, rasterizeSvg, sanitizeSvg, SvgError, withViewBox } from '../svg';
import { AiError, describeAiError, noUsage } from './client';
import { fitFrame, placeArtwork, titleInkRight, type MarkPlacement } from './compose';
import { askDesigner } from './generate';
import { cleanImage, generateGeminiImage, generateOpenAiImage, imagePrompt, type ImageProviderId } from './images';

export const ArtworksBody = z.strictObject({
  providers: z.array(z.enum(['anthropic', 'openai', 'gemini'])).min(1).max(3),
  /** What the user wants the illustration to show. */
  note: z.string().trim().max(500).optional(),
});
export type ArtworksBody = z.infer<typeof ArtworksBody>;

const PREVIEW_WIDTH = 480;
/** Clear space kept between the title and a placed picture. */
const TITLE_GAP = 28;
const r2 = (n: number) => Math.round(n * 100) / 100;

interface Context {
  deps: Deps;
  user: UserRow;
  bannerId: number;
  note: string | undefined;
  sse: SseStream<ArtworkEvent>;
}

/** Claude draws vector artwork for the banner as it is: same wording, same colours. */
async function drawVector(ctx: Context): Promise<ArtworkDto> {
  const { deps, user, bannerId, sse } = ctx;
  const { db, ai } = deps;
  const started = Date.now();
  const usage = noUsage();
  const over = deps.settings.overBudget('anthropic');
  if (over) throw new AiError(over, 'budget_exceeded');
  try {
    const banner = getBannerRow(db, bannerId, user.id);
    const style = getStyle(db, banner.style_id);
    const doc = getVariant(db, banner.current_variant_id)!.doc;
    const title = doc.elements.find((e) => e.type === 'text' && e.role === 'title');
    const badge = doc.elements.find((e) => e.type === 'badge' && e.role === 'badge');
    const titleText = title?.type === 'text' ? title.text : banner.name;
    const article = readArticle(banner) ?? { url: null, title: titleText.replace(/\n/g, ' '), excerpt: '', text: '' };

    const result = await askDesigner(
      deps,
      {
        style,
        signal: sse.signal,
        usage,
        onStatus: (message) => sse.send({ type: 'status', provider: 'anthropic', message }),
        request: {
          article,
          fixedBackground: doc.background,
          usedBackgrounds: [],
          note: ctx.note,
          titleColor: title?.type === 'text' ? title.color : null,
          badgeFill: badge?.type === 'badge' ? badge.fill : null,
          badgeText: badge?.type === 'badge' ? badge.color : null,
          previousConcepts: [...previousConcepts(db, bannerId), ...artworkConcepts(db, bannerId)].slice(-8),
          fixedText: { titleLines: titleText.split('\n'), category: badge?.type === 'badge' ? badge.text : null },
        },
      },
      (output) => {
        const clean = sanitizeSvg(output.svg, { defaultFont: style.config.fontFamily });
        const ink = measureInk(clean.svg, clean.viewBox);
        if (!ink) throw new SvgError('Hình minh họa không có nội dung nhìn thấy được');
        const preview = rasterizeSvg(withViewBox(clean.svg, ink.full), PREVIEW_WIDTH).png();
        return { svg: output.svg, mark: output.mark, concept: output.concept.replace(/\s+/g, ' ').trim().slice(0, 600), preview };
      },
    );
    const preview = deps.files.create({ data: result.preview, name: 'Xem trước hình minh họa', ownerId: user.id, purpose: 'upload' });
    logGeneration(deps, { userId: user.id, bannerId, kind: 'art', model: ai.model, ...usage, durationMs: Date.now() - started, status: 'ok' });
    return addArtwork(db, {
      banner_id: bannerId, provider: 'anthropic', model: ai.model, kind: 'svg', file_id: null, preview_file_id: preview.id,
      svg: result.svg, mark: JSON.stringify(result.mark), concept: result.concept || null,
    });
  } catch (err) {
    const { status } = describeAiError(err, ai.model);
    logGeneration(deps, { userId: user.id, bannerId, kind: 'art', model: ai.model, ...usage, durationMs: Date.now() - started, status, error: err instanceof Error ? err.message.slice(0, 500) : String(err) });
    throw err;
  }
}

/** An image model draws a picture; its background is removed so it can sit on the banner. */
async function drawPicture(ctx: Context, provider: ImageProviderId): Promise<ArtworkDto> {
  const { deps, user, bannerId, sse } = ctx;
  const { db, settings } = deps;
  const label = PROVIDERS[provider].label;
  const model = settings.model(provider);
  const started = Date.now();
  let tokens = { inputTokens: 0, outputTokens: 0 };
  const over = settings.overBudget(provider);
  if (over) throw new AiError(over, 'budget_exceeded');
  try {
    const apiKey = settings.apiKey(provider);
    if (!apiKey) throw new AiError(`Chưa có khóa API của ${label}. Quản trị viên nhập khóa trong mục "Cài đặt AI".`, 'ai_not_configured');
    const banner = getBannerRow(db, bannerId, user.id);
    const style = getStyle(db, banner.style_id);
    const doc = getVariant(db, banner.current_variant_id)!.doc;
    const title = doc.elements.find((e) => e.type === 'text' && e.role === 'title');
    const article = readArticle(banner);
    const prompt = imagePrompt({
      title: article?.title || (title?.type === 'text' ? title.text.replace(/\n/g, ' ') : banner.name),
      excerpt: article?.excerpt ?? '',
      brief: style.config.brief.trim().slice(0, 3000),
      background: doc.background.slice(0, 7),
      note: ctx.note,
    });
    sse.send({ type: 'status', provider, message: `${label} đang vẽ…` });
    const image = provider === 'openai' ? await generateOpenAiImage(apiKey, model, prompt, sse.signal) : await generateGeminiImage(apiKey, model, prompt, sse.signal);
    tokens = { inputTokens: image.inputTokens, outputTokens: image.outputTokens };
    const clean = await cleanImage(image.data);
    const file = deps.files.create({ data: clean.png, name: `Hình minh họa (${label})`, ownerId: user.id, purpose: 'upload' });
    logGeneration(deps, { userId: user.id, bannerId, kind: 'art', provider, model, ...tokens, images: 1, durationMs: Date.now() - started, status: 'ok' });
    return addArtwork(db, {
      banner_id: bannerId, provider, model, kind: 'image', file_id: file.id, preview_file_id: file.id, svg: null, mark: null,
      concept: ctx.note ? `Ảnh do ${label} tạo theo yêu cầu: ${ctx.note}` : `Ảnh do ${label} tạo`,
    });
  } catch (err) {
    const { status } = describeAiError(err, model);
    logGeneration(deps, { userId: user.id, bannerId, kind: 'art', provider, model, ...tokens, durationMs: Date.now() - started, status, error: err instanceof Error ? err.message.slice(0, 500) : String(err) });
    throw err;
  }
}

/** Ask every chosen provider for a candidate at the same time; each one reports on its own. */
export async function runArtworks(deps: Deps, user: UserRow, bannerId: number, body: ArtworksBody, sse: SseStream<ArtworkEvent>): Promise<void> {
  const ctx: Context = { deps, user, bannerId, note: body.note || undefined, sse };
  try {
    const providers = [...new Set(body.providers)] as ProviderId[];
    await Promise.all(
      providers.map(async (provider) => {
        try {
          const artwork = provider === 'anthropic' ? await drawVector(ctx) : await drawPicture(ctx, provider);
          sse.send({ type: 'artwork', artwork });
        } catch (err) {
          const { message, status } = describeAiError(err, provider === 'anthropic' ? deps.ai.model : deps.settings.model(provider));
          if (status !== 'aborted' && !sse.closed) console.error(`[ai] artwork by ${provider} failed for banner ${bannerId}: ${err instanceof Error ? err.message : String(err)}`);
          sse.send({ type: 'failed', provider, message });
        }
      }),
    );
    sse.send({ type: 'done' });
  } catch (err) {
    sse.send({ type: 'error', message: describeAiError(err, deps.ai.model).message });
  } finally {
    sse.end();
  }
}

/** Put a picture on the banner as its illustration: fitted into the style's illustration area like drawn artwork. */
export function placePicture(doc: BannerDoc, config: StyleConfig, picture: { fileId: string; width: number; height: number; name: string }, m: TextMeasurer): BannerDoc {
  const right = titleInkRight(doc, m);
  // A picture always fills the area, whatever its pixel size.
  const frame = fitFrame({ x: 0, y: 0, w: picture.width, h: picture.height }, config.illustration, right === null ? config.illustration.x : right + TITLE_GAP, Infinity);
  const index = doc.elements.findIndex((e) => e.role === 'illustration');
  const element: ImageElement = {
    id: index >= 0 ? doc.elements[index].id : doc.elements.some((e) => e.id === 'illustration') ? `illustration_${Date.now().toString(36)}` : 'illustration',
    type: 'image',
    role: 'illustration',
    name: picture.name,
    x: r2(frame.originX),
    y: r2(frame.originY),
    w: r2(picture.width * frame.scale),
    h: r2(picture.height * frame.scale),
    src: fileUrl(picture.fileId),
  };
  // A secondary logo stays on the banner; it moves to the picture's top-left corner, where it overlaps the picture as it did the old artwork.
  const elements = doc.elements.map((el) => {
    if (el.role !== 'mark' || el.type !== 'image') return el;
    return { ...el, x: r2(Math.max(config.illustration.x - el.w * 0.5, element.x - el.w * 0.35)), y: r2(Math.max(0, element.y - el.h * 0.25)) };
  });
  if (index >= 0) elements[index] = element;
  else elements.unshift(element);
  return { ...doc, elements };
}

/** The banner with a candidate placed on it. The caller saves the result. */
export function placeCandidate(deps: Deps, doc: BannerDoc, config: StyleConfig, artwork: ArtworkRow): BannerDoc {
  if (artwork.kind === 'svg' && artwork.svg) {
    let mark: MarkPlacement | undefined;
    try {
      mark = artwork.mark ? (JSON.parse(artwork.mark) as MarkPlacement) : undefined;
    } catch {
      mark = undefined;
    }
    return placeArtwork(doc, config, { svg: artwork.svg, concept: artwork.concept ?? '', mark }, serverMeasurer);
  }
  const row = artwork.file_id ? deps.files.row(artwork.file_id) : undefined;
  if (!row) throw new AiError('Không tìm thấy file của hình minh họa này.', 'not_found');
  return placePicture(doc, config, { fileId: row.id, width: row.width, height: row.height, name: `Hình minh họa (${PROVIDERS[artwork.provider]?.label ?? artwork.provider})` }, serverMeasurer);
}
