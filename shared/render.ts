// Paints a banner document onto a Canvas 2D context. This is the only renderer:
// the editor stage, the PNG export, thumbnails and the server-side previews all
// call it, each with its own RenderEnv.
import type { BannerDoc, BannerElement, ImageElement, SvgElement } from './schema';
import { displayText, fontSpecOf, layoutBadge, layoutText, type TextMeasurer } from './text';

export interface RenderEnv {
  measurer: TextMeasurer;
  /** Value for ctx.font. Environments differ in how they select a weight. */
  font(family: string, weight: number, sizePx: number): string;
  /** A decoded image for the element, or null while it is still loading. */
  image(el: ImageElement | SvgElement): CanvasImageSource | null;
  /** Whether the context implements the `letterSpacing` property. */
  letterSpacing: boolean;
}

export interface RenderOptions {
  /** Id of a text or badge element whose text must not be painted (it is being edited in place). */
  hideTextOf?: string | null;
}

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function fillLine(ctx: Ctx2D, env: RenderEnv, text: string, x: number, y: number, letterSpacing: number): void {
  if (!text) return;
  if (!letterSpacing) {
    ctx.fillText(text, x, y);
    return;
  }
  if (env.letterSpacing) {
    ctx.letterSpacing = `${letterSpacing}px`;
    ctx.fillText(text, x, y);
    ctx.letterSpacing = '0px';
    return;
  }
  // Fallback for engines without ctx.letterSpacing: advance glyph by glyph.
  let cx = x;
  for (const ch of Array.from(text)) {
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + letterSpacing;
  }
}

export function roundRectPath(ctx: Ctx2D, x: number, y: number, w: number, h: number, radius: number): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

/** The plate behind a picture: a rounded box with a soft shadow below it. */
function drawPlate(ctx: Ctx2D, el: { x: number; y: number; w: number; h: number }, plate: { fill: string; radius: number }): void {
  // Shadow sizes are in device pixels, not affected by the transform: they are scaled by hand so a 2x export looks the same.
  const scale = ctx.getTransform().a || 1;
  ctx.save();
  ctx.shadowColor = 'rgba(15, 18, 28, 0.16)';
  ctx.shadowBlur = 18 * scale;
  ctx.shadowOffsetY = 4 * scale;
  ctx.fillStyle = plate.fill;
  roundRectPath(ctx, el.x, el.y, el.w, el.h, plate.radius);
  ctx.fill();
  ctx.restore();
}

function drawElement(ctx: Ctx2D, el: BannerElement, env: RenderEnv, opts: RenderOptions): void {
  ctx.globalAlpha = el.opacity ?? 1;
  switch (el.type) {
    case 'text': {
      if (opts.hideTextOf === el.id) return;
      const layout = layoutText(el, env.measurer);
      ctx.font = env.font(el.fontFamily, el.fontWeight, el.fontSize);
      ctx.fillStyle = el.color;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      layout.lines.forEach((line, i) => {
        let x = el.x;
        if (el.align === 'center') x += (el.w - line.width) / 2;
        else if (el.align === 'right') x += el.w - line.width;
        fillLine(ctx, env, line.text, x, el.y + i * layout.lineHeight + layout.baseline, el.letterSpacing);
      });
      return;
    }
    case 'badge': {
      const b = layoutBadge(el, env.measurer);
      ctx.fillStyle = el.fill;
      roundRectPath(ctx, el.x, el.y, b.w, b.h, el.radius);
      ctx.fill();
      if (opts.hideTextOf === el.id) return;
      ctx.font = env.font(el.fontFamily, el.fontWeight, el.fontSize);
      ctx.fillStyle = el.color;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      fillLine(ctx, env, displayText(el), el.x + el.paddingX, el.y + b.baseline, fontSpecOf(el).letterSpacing);
      return;
    }
    case 'image':
    case 'svg': {
      const img = env.image(el);
      if (el.w <= 0 || el.h <= 0) return;
      const plate = el.type === 'image' ? el.plate : undefined;
      if (!plate) {
        if (img) ctx.drawImage(img, el.x, el.y, el.w, el.h);
        return;
      }
      drawPlate(ctx, el, plate);
      if (!img) return;
      // The picture keeps its proportions inside the plate.
      const p = Math.min(plate.padding, el.w / 2 - 1, el.h / 2 - 1);
      const boxW = el.w - 2 * p;
      const boxH = el.h - 2 * p;
      const size = img as { width?: number; height?: number };
      const ratio = size.width && size.height ? size.width / size.height : boxW / boxH;
      const w = Math.min(boxW, boxH * ratio);
      const h = w / ratio;
      ctx.drawImage(img, el.x + (el.w - w) / 2, el.y + (el.h - h) / 2, w, h);
      return;
    }
    case 'shape': {
      ctx.fillStyle = el.fill;
      if (el.shape === 'ellipse') {
        ctx.beginPath();
        ctx.ellipse(el.x + el.w / 2, el.y + el.h / 2, el.w / 2, el.h / 2, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        roundRectPath(ctx, el.x, el.y, el.w, el.h, el.radius ?? 0);
        ctx.fill();
      }
      return;
    }
  }
}

/**
 * Paint `doc` at the context's current transform. Callers scale the context
 * first (zoom, device pixel ratio, 2x export).
 */
export function renderDoc(ctx: Ctx2D, doc: BannerDoc, env: RenderEnv, opts: RenderOptions = {}): void {
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.globalAlpha = 1;
  ctx.fillStyle = doc.background;
  ctx.fillRect(0, 0, doc.width, doc.height);
  for (const el of doc.elements) {
    if (el.hidden) continue;
    drawElement(ctx, el, env, opts);
  }
  ctx.restore();
}
