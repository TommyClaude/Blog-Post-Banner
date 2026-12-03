// Text layout shared by the browser and the server renderer: line breaking,
// line boxes and the size of auto-sized elements.
import { fontInfo } from './fonts';
import type { BadgeElement, BannerElement, Box, TextElement } from './schema';

export interface FontSpec {
  family: string;
  weight: number;
  /** Font size in px. */
  size: number;
  /** Extra advance after every character, in px (same meaning as CSS letter-spacing). */
  letterSpacing: number;
}

/** Measures the advance width of a single line of text. */
export interface TextMeasurer {
  width(text: string, font: FontSpec): number;
}

export interface Line {
  text: string;
  width: number;
}

/** Line height of a badge label, as a multiple of its font size. */
export const BADGE_LINE_HEIGHT = 1.2;

export function fontSpecOf(el: TextElement | BadgeElement): FontSpec {
  return { family: el.fontFamily, weight: el.fontWeight, size: el.fontSize, letterSpacing: el.letterSpacing };
}

/** The text as it is painted (upper-cased when the element asks for it). */
export function displayText(el: TextElement | BadgeElement): string {
  return el.uppercase ? el.text.toUpperCase() : el.text;
}

function breakLongWord(word: string, maxWidth: number, font: FontSpec, m: TextMeasurer): string[] {
  const parts: string[] = [];
  let current = '';
  for (const ch of Array.from(word)) {
    if (current && m.width(current + ch, font) > maxWidth) {
      parts.push(current);
      current = ch;
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts;
}

/** Greedy word wrap. Explicit line breaks in the text are always kept. */
export function wrapText(text: string, maxWidth: number, font: FontSpec, m: TextMeasurer): Line[] {
  const lines: Line[] = [];
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(' ').filter((w) => w.length > 0);
    if (words.length === 0) {
      lines.push({ text: '', width: 0 });
      continue;
    }
    let current = '';
    const push = () => {
      lines.push({ text: current, width: m.width(current, font) });
      current = '';
    };
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (maxWidth > 0 && m.width(candidate, font) > maxWidth) {
        if (current) push();
        if (m.width(word, font) > maxWidth) {
          const pieces = breakLongWord(word, maxWidth, font, m);
          for (let i = 0; i < pieces.length - 1; i++) {
            current = pieces[i];
            push();
          }
          current = pieces[pieces.length - 1] ?? '';
        } else {
          current = word;
        }
      } else {
        current = candidate;
      }
    }
    push();
  }
  return lines;
}

/**
 * Wrap a single paragraph into the fewest lines that fit `maxWidth`, then narrow
 * the measure as far as that line count allows so the lines come out even.
 */
export function balanceText(text: string, maxWidth: number, font: FontSpec, m: TextMeasurer): Line[] {
  const flat = text.replace(/\s+/g, ' ').trim();
  const greedy = wrapText(flat, maxWidth, font, m);
  if (greedy.length <= 1) return greedy;
  let lo = 0;
  let hi = maxWidth;
  let best = greedy;
  for (let i = 0; i < 18 && hi - lo > 0.5; i++) {
    const mid = (lo + hi) / 2;
    const attempt = wrapText(flat, mid, font, m);
    const fits = attempt.length <= greedy.length && attempt.every((l) => l.width <= maxWidth);
    if (fits) {
      best = attempt;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return best;
}

export interface TextLayout {
  lines: Line[];
  /** Height of one line box in px. */
  lineHeight: number;
  /** Distance from the top of a line box to its baseline. */
  baseline: number;
  width: number;
  height: number;
}

/** Distance from the top of a line box to the alphabetic baseline (CSS half-leading model). */
export function baselineOffset(family: string, fontSize: number, lineHeightPx: number): number {
  const info = fontInfo(family);
  const content = (info.ascent + info.descent) * fontSize;
  return (lineHeightPx - content) / 2 + info.ascent * fontSize;
}

export function layoutText(el: TextElement, m: TextMeasurer): TextLayout {
  const font = fontSpecOf(el);
  const lines = wrapText(displayText(el), el.w, font, m);
  const lineHeight = el.fontSize * el.lineHeight;
  return {
    lines,
    lineHeight,
    baseline: baselineOffset(el.fontFamily, el.fontSize, lineHeight),
    width: el.w,
    height: lines.length * lineHeight,
  };
}

export interface BadgeLayout {
  w: number;
  h: number;
  textWidth: number;
  /** Baseline measured from the top of the badge box. */
  baseline: number;
}

export function layoutBadge(el: BadgeElement, m: TextMeasurer): BadgeLayout {
  const textWidth = m.width(displayText(el), fontSpecOf(el));
  const lineHeight = el.fontSize * BADGE_LINE_HEIGHT;
  return {
    w: textWidth + el.paddingX * 2,
    h: el.paddingTop + lineHeight + el.paddingBottom,
    textWidth,
    baseline: el.paddingTop + baselineOffset(el.fontFamily, el.fontSize, lineHeight),
  };
}

/** Bounding box of an element in banner coordinates. */
export function elementBox(el: BannerElement, m: TextMeasurer): Box {
  switch (el.type) {
    case 'text':
      return { x: el.x, y: el.y, w: el.w, h: layoutText(el, m).height };
    case 'badge': {
      const b = layoutBadge(el, m);
      return { x: el.x, y: el.y, w: b.w, h: b.h };
    }
    default:
      return { x: el.x, y: el.y, w: el.w, h: el.h };
  }
}

/** Width of the widest painted line of a text element (not its wrap width). */
export function textInkWidth(el: TextElement, m: TextMeasurer): number {
  return layoutText(el, m).lines.reduce((max, l) => Math.max(max, l.width), 0);
}
