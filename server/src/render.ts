// Server-side rendering of banner documents with the shared canvas renderer.
// Used for text measurement, previews sent to the AI and tests.
import { createCanvas, loadImage, type Image } from '@napi-rs/canvas';
import { renderDoc, type Ctx2D, type RenderEnv } from '../../shared/render';
import { fileIdFromUrl, type BannerDoc, type ImageElement, type SvgElement } from '../../shared/schema';
import type { FontSpec, TextMeasurer } from '../../shared/text';
import { canvasFontAlias } from './fonts';
import { rasterizeSvg } from './svg';

const measureCtx = createCanvas(8, 8).getContext('2d');
const widthCache = new Map<string, number>();

export const serverMeasurer: TextMeasurer = {
  width(text: string, font: FontSpec): number {
    const key = `${font.family}|${font.weight}|${font.size}|${font.letterSpacing}|${text}`;
    let w = widthCache.get(key);
    if (w === undefined) {
      measureCtx.font = `${font.size}px ${canvasFontAlias(font.family, font.weight)}`;
      measureCtx.letterSpacing = `${font.letterSpacing}px`;
      w = measureCtx.measureText(text).width;
      if (widthCache.size > 5000) widthCache.clear();
      widthCache.set(key, w);
    }
    return w;
  },
};

export interface FileSource {
  /** Bytes and MIME type of a stored file, or null when it does not exist. */
  read(fileId: string): { data: Buffer; mime: string } | null;
}

async function loadElementImage(el: ImageElement | SvgElement, scale: number, files: FileSource): Promise<Image | null> {
  try {
    if (el.type === 'svg') {
      return await loadImage(rasterizeSvg(el.svg, Math.max(1, el.w * scale)).png());
    }
    const id = fileIdFromUrl(el.src);
    const file = id ? files.read(id) : null;
    if (!file) return null;
    if (file.mime === 'image/svg+xml') {
      return await loadImage(rasterizeSvg(file.data.toString('utf8'), Math.max(1, el.w * scale)).png());
    }
    return await loadImage(file.data);
  } catch {
    return null;
  }
}

/** Render a banner to PNG at `scale` times its nominal size. */
export async function renderDocToPng(doc: BannerDoc, files: FileSource, scale = 1): Promise<Buffer> {
  const images = new Map<string, Image | null>();
  for (const el of doc.elements) {
    if (el.hidden) continue;
    if (el.type === 'image' || el.type === 'svg') images.set(el.id, await loadElementImage(el, scale, files));
  }
  const canvas = createCanvas(Math.round(doc.width * scale), Math.round(doc.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  const env: RenderEnv = {
    measurer: serverMeasurer,
    font: (family, weight, size) => `${size}px ${canvasFontAlias(family, weight)}`,
    image: (el) => (images.get(el.id) as unknown as CanvasImageSource | null) ?? null,
    letterSpacing: true,
  };
  renderDoc(ctx as unknown as Ctx2D, doc, env);
  return canvas.toBuffer('image/png');
}
