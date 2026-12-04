// Pictures from image models (OpenAI, Gemini) as banner illustrations: asking
// a provider for one, and placing it on a banner.
import type { ProviderId } from '../../../shared/api';
import { fileUrl, type BannerDoc, type ImageElement, type StyleConfig } from '../../../shared/schema';
import type { TextMeasurer } from '../../../shared/text';
import type { UserRow } from '../auth';
import type { Deps } from '../app';
import { PROVIDERS } from '../settings';
import { logGeneration } from '../store';
import { AiError, describeAiError } from './client';
import { fitFrame, titleInkRight } from './compose';
import { withPlate } from '../../../shared/doc';
import { cleanImage, generateGeminiImage, generateOpenAiImage, imagePrompt, type ImageProviderId } from './images';

/** Clear space kept between the title and a placed picture. */
const TITLE_GAP = 28;
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Space kept between two logos placed side by side. */
const MARK_GAP = 12;

export interface Picture {
  fileId: string;
  width: number;
  height: number;
  provider: ProviderId;
}

export interface PictureBrief {
  title: string;
  excerpt: string;
  /** The style's definition, for the look of the illustration. */
  brief: string;
  /** Colour of the banner the picture goes on; the picture is cut out of a background of this colour. */
  background: string;
  note?: string;
}

/**
 * Ask an image model for an illustration and store it, cut out of its
 * background. The request is logged with its cost whether it succeeds or not.
 */
export async function generatePicture(
  deps: Deps, user: UserRow, bannerId: number, provider: ImageProviderId, brief: PictureBrief, signal?: AbortSignal, model = deps.settings.model(provider),
): Promise<Picture> {
  const { settings } = deps;
  const label = PROVIDERS[provider].label;
  const apiKey = settings.apiKey(provider);
  if (!apiKey) throw new AiError(`Chưa có API key của ${label}. Quản trị viên nhập API key trong mục "Cài đặt AI".`, 'ai_not_configured');
  const over = settings.overBudget(provider);
  if (over) throw new AiError(over, 'budget_exceeded');

  const started = Date.now();
  let tokens = { inputTokens: 0, outputTokens: 0 };
  try {
    const prompt = imagePrompt({ ...brief, brief: brief.brief.trim().slice(0, 3000), background: brief.background.slice(0, 7) });
    const quality = settings.quality(provider);
    const image = provider === 'openai' ? await generateOpenAiImage(apiKey, model, prompt, signal, quality) : await generateGeminiImage(apiKey, model, prompt, signal, quality);
    tokens = { inputTokens: image.inputTokens, outputTokens: image.outputTokens };
    const clean = await cleanImage(image.data);
    const file = deps.files.create({ data: clean.png, name: `Hình minh họa (${label})`, ownerId: user.id, purpose: 'upload' });
    logGeneration(deps, { userId: user.id, bannerId, kind: 'art', provider, model, ...tokens, images: 1, durationMs: Date.now() - started, status: 'ok' });
    return { fileId: file.id, width: file.width, height: file.height, provider };
  } catch (err) {
    const { status } = describeAiError(err, model);
    logGeneration(deps, { userId: user.id, bannerId, kind: 'art', provider, model, ...tokens, durationMs: Date.now() - started, status, error: err instanceof Error ? err.message.slice(0, 500) : String(err) });
    throw err;
  }
}

/**
 * Put a picture on the banner as its illustration, in place of the current one:
 * fitted into the style's illustration area like drawn artwork, on the area's
 * right edge and centred vertically.
 */
export function placePicture(doc: BannerDoc, config: StyleConfig, picture: Picture, m: TextMeasurer): BannerDoc {
  const right = titleInkRight(doc, m);
  // A picture always fills the area, whatever its pixel size.
  const frame = fitFrame({ x: 0, y: 0, w: picture.width, h: picture.height }, config.illustration, right === null ? config.illustration.x : right + TITLE_GAP, Infinity);
  const index = doc.elements.findIndex((e) => e.role === 'illustration');
  const element: ImageElement = {
    id: index >= 0 ? doc.elements[index].id : doc.elements.some((e) => e.id === 'illustration') ? `illustration_${Date.now().toString(36)}` : 'illustration',
    type: 'image',
    role: 'illustration',
    name: `Hình minh họa (${PROVIDERS[picture.provider]?.label ?? picture.provider})`,
    x: r2(frame.originX),
    y: r2(frame.originY),
    w: r2(picture.width * frame.scale),
    h: r2(picture.height * frame.scale),
    src: fileUrl(picture.fileId),
  };
  // Secondary logos stay on the banner and keep their arrangement: each keeps its place relative to the
  // illustration, moved and scaled with it, so two logos that sat side by side do not end up on top of each other.
  const old = index >= 0 ? doc.elements[index] : null;
  const oldBox = old && 'w' in old && 'h' in old && old.w > 0 && old.h > 0 ? { x: old.x, y: old.y, w: old.w, h: old.h } : null;
  let row = 0;
  const elements = doc.elements.map((original) => {
    if (original.role !== 'mark' || original.type !== 'image') return original;
    // An image model's picture is busy: a logo on it gets a white plate, as on the sample banners, to stay legible.
    // A white logo would vanish on it, so it becomes the style's coloured version of the same logo ("woo-3-white" → "woo-3").
    const coloured = original.assetKey?.endsWith('-white') ? config.assets.find((a) => a.key === original.assetKey!.slice(0, -'-white'.length)) : undefined;
    const el = withPlate(coloured ? { ...original, src: fileUrl(coloured.fileId), assetKey: coloured.key, name: coloured.name } : original, true);
    if (oldBox) {
      const cx = element.x + ((el.x + el.w / 2 - oldBox.x) / oldBox.w) * element.w;
      const cy = element.y + ((el.y + el.h / 2 - oldBox.y) / oldBox.h) * element.h;
      return { ...el, x: r2(cx - el.w / 2), y: r2(cy - el.h / 2) };
    }
    // Without an earlier illustration the logos line up along the picture's top edge.
    const x = element.x + row;
    row += el.w + MARK_GAP;
    return { ...el, x: r2(x), y: r2(Math.max(0, element.y - el.h * 0.25)) };
  });
  // A picture narrower than the old artwork draws the logos' centres closer together; any two that would
  // now touch are moved apart, the right one further right.
  const marks = elements
    .map((el, i) => ({ el, i }))
    .filter(({ el }) => el.role === 'mark' && el.type === 'image')
    .sort((p, q) => p.el.x - q.el.x);
  for (let n = 1; n < marks.length; n++) {
    for (let k = 0; k < n; k++) {
      const cur = elements[marks[n].i] as ImageElement;
      const prev = elements[marks[k].i] as ImageElement;
      const touch = cur.x < prev.x + prev.w + MARK_GAP && prev.x < cur.x + cur.w && cur.y < prev.y + prev.h && prev.y < cur.y + cur.h;
      if (touch) elements[marks[n].i] = { ...cur, x: r2(prev.x + prev.w + MARK_GAP) };
    }
  }
  if (index >= 0) elements[index] = element;
  else elements.unshift(element);
  return { ...doc, elements };
}
