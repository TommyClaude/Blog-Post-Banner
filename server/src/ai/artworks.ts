// Pictures from image models (OpenAI, Gemini) as banner illustrations: asking
// a provider for one, and placing it on a banner.
import type { ProviderId } from '../../../shared/api';
import { fileIdFromUrl, fileUrl, type BannerDoc, type ImageElement, type StyleConfig, type TextElement } from '../../../shared/schema';
import { layoutText } from '../../../shared/text';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { FileStore } from '../files';
import { rasterizeSvg } from '../svg';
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
/** Share of a picture's area that is opaque, by file id; a logo drawn on its own tile or disc is mostly opaque. */
const opaqueShares = new Map<string, number>();

/** Opaque logos fill at least this share of their box: a tile or a disc does, a wordmark or a bare icon does not. */
const OWN_BACKGROUND_SHARE = 0.6;

/**
 * Whether a logo image brings its own background (the Woo app icon, a plugin icon on its tile). Such a logo reads on
 * any picture and gets no plate. Measured once per file, on a small copy of the image.
 */
export async function hasOwnBackground(files: FileStore, src: string): Promise<boolean> {
  const id = fileIdFromUrl(src);
  if (!id) return false;
  let share = opaqueShares.get(id);
  if (share === undefined) {
    share = 0;
    try {
      const file = files.read(id);
      if (file) {
        const image = await loadImage(file.mime === 'image/svg+xml' ? rasterizeSvg(file.data.toString('utf8'), 96).png() : file.data);
        const w = 64;
        const h = Math.max(1, Math.round((64 * image.height) / image.width));
        const canvas = createCanvas(w, h);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0, w, h);
        const px = ctx.getImageData(0, 0, w, h).data;
        let opaque = 0;
        for (let i = 3; i < px.length; i += 4) if (px[i] > 200) opaque++;
        share = opaque / (w * h);
      }
    } catch {
      share = 0;
    }
    opaqueShares.set(id, share);
  }
  return share >= OWN_BACKGROUND_SHARE;
}

/**
 * The logos (marks) of a design that bring their own background, as a set of their image sources, for placePicture.
 */
export async function marksWithBackground(files: FileStore, doc: BannerDoc): Promise<Set<string>> {
  const out = new Set<string>();
  for (const el of doc.elements) {
    if (el.role === 'mark' && el.type === 'image' && (await hasOwnBackground(files, el.src))) out.add(el.src);
  }
  return out;
}

export function placePicture(doc: BannerDoc, config: StyleConfig, picture: Picture, m: TextMeasurer, ownBackground: Set<string> = new Set()): BannerDoc {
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
    // An image model's picture is busy: a logo on it gets a white plate, as on the sample banners, to stay legible,
    // unless the logo brings a background of its own (an app icon, a plugin's tile).
    // A white logo would vanish on the plate, so it becomes the style's coloured version of the same logo ("woo-3-white" → "woo-3").
    if (ownBackground.has(original.src)) return original;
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
  // No logo (with its plate) reaches into the title: one that would is moved right, to the gap the picture keeps.
  if (right !== null) {
    const limit = right + TITLE_GAP;
    const titles = doc.elements.filter((e): e is TextElement => !e.hidden && e.type === 'text' && e.role === 'title');
    for (const { i } of marks) {
      const mark = elements[i] as ImageElement;
      const besideTitle = titles.some((t) => mark.y < t.y + layoutText(t, m).height && t.y < mark.y + mark.h);
      if (besideTitle && mark.x < limit) elements[i] = { ...mark, x: r2(limit) };
    }
  }
  if (index >= 0) elements[index] = element;
  else elements.unshift(element);
  return { ...doc, elements };
}
