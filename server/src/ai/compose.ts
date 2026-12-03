// Turns what the AI returns (wording, artwork, a position for a secondary logo)
// into banner elements. The title is checked against the style's limits; the
// artwork is sanitized, measured and fitted into the style's illustration area.
import { cloneDoc, newElementId } from '../../../shared/doc';
import { fileUrl, type BannerDoc, type Box, type ImageElement, type StyleAsset, type StyleConfig, type SvgElement, type TextElement } from '../../../shared/schema';
import { balanceText, elementBox, fontSpecOf, layoutText, type FontSpec, type TextMeasurer } from '../../../shared/text';
import { measureInk, parseViewBox, sanitizeSvg, SvgError, withViewBox } from '../svg';

/** How far the title type may shrink, relative to its starting size, to fit the style's limits. */
const MIN_TITLE_SCALE = 0.72;
/** Artwork drawn small is enlarged to fill the area, but not beyond this factor. */
const MAX_ART_SCALE = 1.35;
/** Clear space kept between the end of the widest title line and the artwork. */
const TITLE_GAP = 28;
/** Margin, in art-board units, kept around the painted pixels when the artwork is trimmed. */
const CROP_PAD = 1;

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Secondary logos one banner carries at most. */
export const MAX_MARKS = 3;

/**
 * Set the title to the given lines. Lines that are too wide (or too many) for
 * the style are re-wrapped evenly; the type shrinks only when re-wrapping alone
 * is not enough.
 */
export function fitTitle(el: TextElement, lines: string[], limits: StyleConfig['title'], m: TextMeasurer): TextElement {
  const clean = lines.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (clean.length === 0) return el;
  const spec = (size: number): FontSpec => ({ ...fontSpecOf(el), size });
  // Measure the text the way it is painted, but keep the stored text in its own case.
  const painted: TextMeasurer = { width: (text, font) => m.width(el.uppercase ? text.toUpperCase() : text, font) };
  const maxWidth = el.w > 0 ? Math.min(limits.maxWidth, el.w) : limits.maxWidth;
  const fits = (ls: string[], size: number) => ls.length <= limits.maxLines && ls.every((l) => painted.width(l, spec(size)) <= maxWidth);

  if (fits(clean, el.fontSize)) return { ...el, text: clean.join('\n') };

  const flat = clean.join(' ');
  let chosen = { lines: clean, size: el.fontSize };
  for (let size = el.fontSize; size >= el.fontSize * MIN_TITLE_SCALE; size -= 1) {
    chosen = { lines: balanceText(flat, maxWidth, spec(size), painted).map((l) => l.text), size };
    if (fits(chosen.lines, size)) break;
  }
  return { ...el, text: chosen.lines.join('\n'), fontSize: chosen.size };
}

/** Height of a capital letter as a share of the font size; close enough for the fonts the tool ships. */
const CAP_HEIGHT = 0.7;

/**
 * Move the title so its letters sit midway between the logo above it and the
 * badge (or the rule over it) below, with the same gap on both sides. A title
 * without both neighbours, or one that does not fit between them, stays put.
 */
export function centreTitle(doc: BannerDoc, m: TextMeasurer): BannerDoc {
  const title = doc.elements.find((e): e is TextElement => e.type === 'text' && e.role === 'title' && !e.hidden);
  const logo = doc.elements.find((e) => e.role === 'logo' && !e.hidden);
  if (!title || !logo) return doc;
  const logoBox = elementBox(logo, m);
  const top = logoBox.y + logoBox.h;
  // What the title rests on: the highest badge or accent below the logo.
  const below = doc.elements.filter((e) => (e.role === 'badge' || e.role === 'accent') && !e.hidden && e.y > top).map((e) => e.y);
  if (below.length === 0) return doc;
  const bottom = Math.min(...below);
  const layout = layoutText(title, m);
  // The painted block runs from the top of the first line's capitals to the last baseline.
  const ink = CAP_HEIGHT * title.fontSize + (layout.lines.length - 1) * layout.lineHeight;
  if (ink > bottom - top) return doc;
  const inkTop = (top + bottom - ink) / 2;
  const y = r2(inkTop - (layout.baseline - CAP_HEIGHT * title.fontSize));
  return y === title.y ? doc : { ...doc, elements: doc.elements.map((e) => (e === title ? { ...title, y } : e)) };
}

/** Right edge of the widest painted title line, or null when the banner has no visible title. */
export function titleInkRight(doc: BannerDoc, m: TextMeasurer): number | null {
  let right: number | null = null;
  for (const el of doc.elements) {
    if (el.hidden || el.type !== 'text' || el.role !== 'title') continue;
    const widest = layoutText(el, m).lines.reduce((w, l) => Math.max(w, l.width), 0);
    const edge = el.align === 'left' ? el.x + widest : el.align === 'center' ? el.x + (el.w + widest) / 2 : el.x + el.w;
    right = right === null ? edge : Math.max(right, edge);
  }
  return right;
}

/** Where the art board (the coordinate system the AI draws in) sits on the banner. */
export interface ArtFrame {
  originX: number;
  originY: number;
  /** Banner pixels per art-board unit. */
  scale: number;
}

/** Recover the art-board frame of an illustration that is already on the banner. */
export function frameOf(el: SvgElement): ArtFrame | null {
  const rootTag = el.svg.slice(0, el.svg.indexOf('>') + 1);
  const viewBox = parseViewBox(/\sviewBox="([^"]*)"/.exec(rootTag)?.[1]);
  if (!viewBox || !(el.w > 0)) return null;
  const scale = el.w / viewBox.w;
  return { originX: el.x - viewBox.x * scale, originY: el.y - viewBox.y * scale, scale };
}

/**
 * Scale `target` (in art-board units) to fill the illustration area, with its
 * right edge on the area's right edge and its centre on the area's vertical
 * centre. `minLeft` is the leftmost x the artwork may reach.
 */
export function fitFrame(target: Box, zone: Box, minLeft: number, maxScale = MAX_ART_SCALE): ArtFrame {
  const zoneRight = zone.x + zone.w;
  // However wide the title is, the artwork keeps at least 60% of the area's width.
  const left = Math.min(Math.max(zone.x, minLeft), zone.x + zone.w * 0.4);
  const scale = Math.min((zoneRight - left) / Math.max(target.w, 1), zone.h / Math.max(target.h, 1), maxScale);
  return {
    scale,
    originX: zoneRight - (target.x + target.w) * scale,
    originY: zone.y + zone.h / 2 - (target.y + target.h / 2) * scale,
  };
}

function unionBox(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Position of a secondary logo, in art-board units. */
export interface MarkPlacement {
  /** Key of a style asset, or "none" for no mark. */
  asset: string;
  x: number;
  y: number;
  width: number;
}

export interface Artwork {
  svg: string;
  concept: string;
  /** One secondary logo; omit (with `marks`) to leave the banner's current marks untouched. */
  mark?: MarkPlacement;
  /** Several secondary logos (the style's marks, brand logos); takes the place of `mark`. An empty list removes the marks. */
  marks?: MarkPlacement[];
}

/**
 * Put AI artwork on the banner, replacing the current illustration. With
 * `keepFrame` the new artwork takes over the art-board frame of the old one, so
 * a small revision stays exactly where the user placed the picture.
 */
export function placeArtwork(doc: BannerDoc, config: StyleConfig, art: Artwork, m: TextMeasurer, options: { keepFrame?: boolean } = {}): BannerDoc {
  const clean = sanitizeSvg(art.svg, { defaultFont: config.fontFamily });
  const ink = measureInk(clean.svg, clean.viewBox);
  if (!ink) throw new SvgError('Hình minh họa không có nội dung nhìn thấy được');
  const board = clean.viewBox;

  const previousIndex = doc.elements.findIndex((e) => e.role === 'illustration');
  const previous = previousIndex >= 0 ? doc.elements[previousIndex] : undefined;

  const placements = art.marks ?? (art.mark ? [art.mark] : undefined);
  const placed: Array<{ asset: StyleAsset; box: Box }> = [];
  for (const p of placements ?? []) {
    const asset = p.asset !== 'none' ? config.assets.find((a) => a.key === p.asset) : undefined;
    if (!asset || placed.some((q) => q.asset.key === asset.key) || placed.length >= MAX_MARKS) continue;
    const w = Math.max(24, Math.min(p.width, board.w * 0.7));
    const h = (w * asset.height) / asset.width;
    // A mark far outside the board would shrink the whole composition; keep most of it on the board.
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    placed.push({ asset, box: { x: clamp(p.x, board.x - w * 0.25, board.x + board.w - w * 0.75), y: clamp(p.y, board.y - h * 0.25, board.y + board.h - h * 0.75), w, h } });
  }

  let frame = options.keepFrame && previous?.type === 'svg' ? frameOf(previous) : null;
  if (!frame) {
    const right = titleInkRight(doc, m);
    const target = placed.reduce((box, p) => unionBox(box, p.box), ink.solid);
    frame = fitFrame(target, config.illustration, right === null ? config.illustration.x : right + TITLE_GAP);
  }
  const s = frame.scale;

  // Trim the art board to what is actually painted (shadows included).
  const crop: Box = { x: ink.full.x - CROP_PAD, y: ink.full.y - CROP_PAD, w: ink.full.w + CROP_PAD * 2, h: ink.full.h + CROP_PAD * 2 };
  const concept = art.concept.replace(/\s+/g, ' ').trim().slice(0, 600);
  const illustration: SvgElement = {
    id: previous?.id ?? (doc.elements.some((e) => e.id === 'illustration') ? newElementId(doc, 'art') : 'illustration'),
    type: 'svg',
    role: 'illustration',
    name: 'Hình minh họa',
    x: r2(frame.originX + crop.x * s),
    y: r2(frame.originY + crop.y * s),
    w: r2(crop.w * s),
    h: r2(crop.h * s),
    svg: withViewBox(clean.svg, crop),
    ...(concept ? { concept } : {}),
  };

  let elements = doc.elements.slice();
  if (previousIndex >= 0) elements[previousIndex] = illustration;
  else elements.unshift(illustration);

  if (placements) {
    elements = elements.filter((e) => e.role !== 'mark');
    placed.forEach(({ asset, box }, i) => {
      const mark: ImageElement = {
        id: elements.some((e) => e.id === 'mark') ? newElementId({ ...doc, elements }, 'mark') : 'mark',
        type: 'image',
        role: 'mark',
        name: asset.name,
        x: r2(frame.originX + box.x * s),
        y: r2(frame.originY + box.y * s),
        w: r2(box.w * s),
        h: r2(box.h * s),
        src: fileUrl(asset.fileId),
        assetKey: asset.key,
      };
      // Directly above the artwork, below the title and the badge, in the order they were given.
      elements.splice(elements.indexOf(illustration) + 1 + i, 0, mark);
    });
  }
  return { ...doc, elements };
}

export interface VariantInput {
  /** New title, one string per line; omit to keep the text. */
  titleLines?: string[];
  /** New badge label; omit to keep it. */
  category?: string;
  art: Artwork;
}

/** Build the document of a generated variant from the banner it is based on. */
export function composeVariant(base: BannerDoc, config: StyleConfig, input: VariantInput, m: TextMeasurer): BannerDoc {
  let doc = cloneDoc(base);
  // A new title starts from the template's type size, not from a size an earlier, longer title was shrunk to.
  const templateTitle = config.template.elements.find((e): e is TextElement => e.type === 'text' && e.role === 'title');
  doc = {
    ...doc,
    elements: doc.elements.map((el) => {
      if (input.titleLines && el.type === 'text' && el.role === 'title') {
        return fitTitle({ ...el, fontSize: templateTitle?.fontSize ?? el.fontSize }, input.titleLines, config.title, m);
      }
      if (input.category && el.type === 'badge' && el.role === 'badge') return { ...el, text: input.category };
      return el;
    }),
  };
  // New wording has its own number of lines, so the title finds its place between the logo and the badge again.
  if (input.titleLines) doc = centreTitle(doc, m);
  return placeArtwork(doc, config, { ...input.art, marks: input.art.marks ?? (input.art.mark ? [input.art.mark] : []) }, m);
}
