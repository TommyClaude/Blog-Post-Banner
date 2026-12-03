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
import { cleanImage, generateGeminiImage, generateOpenAiImage, imagePrompt, type ImageProviderId } from './images';

/** Clear space kept between the title and a placed picture. */
const TITLE_GAP = 28;
const r2 = (n: number) => Math.round(n * 100) / 100;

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
    const image = provider === 'openai' ? await generateOpenAiImage(apiKey, model, prompt, signal) : await generateGeminiImage(apiKey, model, prompt, signal);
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
  // A secondary logo stays on the banner; it moves to the picture's top-left corner, where it overlaps the picture as it did the old artwork.
  const elements = doc.elements.map((el) => {
    if (el.role !== 'mark' || el.type !== 'image') return el;
    return { ...el, x: r2(Math.max(config.illustration.x - el.w * 0.5, element.x - el.w * 0.35)), y: r2(Math.max(0, element.y - el.h * 0.25)) };
  });
  if (index >= 0) elements[index] = element;
  else elements.unshift(element);
  return { ...doc, elements };
}
