// Server-side normalization of banner documents before they are stored.
import { isKnownFont, nearestWeight } from '../../shared/fonts';
import type { BannerDoc } from '../../shared/schema';
import { badRequest } from './http';
import { sanitizeSvg, SvgError } from './svg';

/**
 * Make a client-supplied document safe to store and render: every SVG is
 * sanitized (artwork that is byte-identical to what is already stored was
 * sanitized before and is skipped) and fonts are limited to the ones we ship.
 */
export function cleanDoc(doc: BannerDoc, defaultFont: string, stored?: BannerDoc): BannerDoc {
  const known = new Set<string>();
  for (const el of stored?.elements ?? []) if (el.type === 'svg') known.add(el.svg);
  return {
    ...doc,
    elements: doc.elements.map((el) => {
      if (el.type === 'svg') {
        if (known.has(el.svg)) return el;
        try {
          return { ...el, svg: sanitizeSvg(el.svg, { defaultFont }).svg };
        } catch (err) {
          throw badRequest(err instanceof SvgError ? `Hình minh họa không hợp lệ: ${err.message}` : 'Hình minh họa không hợp lệ');
        }
      }
      if (el.type === 'text' || el.type === 'badge') {
        return { ...el, fontFamily: isKnownFont(el.fontFamily) ? el.fontFamily : defaultFont, fontWeight: nearestWeight(el.fontWeight) };
      }
      return el;
    }),
  };
}
