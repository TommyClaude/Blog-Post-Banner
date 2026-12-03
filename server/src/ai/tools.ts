// The tools the chat assistant uses to change a banner. Each tool has a zod
// schema (the JSON schema sent to the model is derived from it) and a function
// that returns the changed document plus a short report for the model.
import { z } from 'zod';
import { newElementId } from '../../../shared/doc';
import { FONT_WEIGHTS, nearestWeight } from '../../../shared/fonts';
import { BannerDoc, fileUrl, type BannerElement, type StyleAsset, type StyleConfig } from '../../../shared/schema';
import { elementBox, layoutText, type TextMeasurer } from '../../../shared/text';
import { SvgError } from '../svg';
import type { AiTool } from './client';
import { placeArtwork } from './compose';

/** A tool call that cannot be carried out; the message goes back to the model. */
export class ToolError extends Error {}

export interface ToolContext {
  /** The style; brand logos the model looks up are added to its assets for the rest of the turn. */
  config: StyleConfig;
  m: TextMeasurer;
  /** Finds the logo of a brand by name, as an asset; null when there is none. */
  findBrand?: (name: string) => StyleAsset | null;
}

export interface ToolOutcome {
  doc: BannerDoc;
  /** What happened, for the model. */
  report: string;
  /** Short label of the change, for the user. */
  action: string;
  /** Send the model a rendered image of the banner with the report. */
  preview?: boolean;
}

const Hex = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour of the form #rrggbb')
  .transform((v) => v.toLowerCase());
const Px = z.number().min(-4000).max(8000);
const PxSize = z.number().min(1).max(8000);

const n1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

function boxReport(el: BannerElement, m: TextMeasurer): string {
  const b = elementBox(el, m);
  return `x ${n1(b.x)}, y ${n1(b.y)}, ${n1(b.w)}×${n1(b.h)} px`;
}

function titleNote(el: BannerElement, ctx: ToolContext): string {
  if (el.type !== 'text') return '';
  const lines = layoutText(el, ctx.m).lines;
  let note = ` Lines: ${lines.map((l) => `"${l.text}" (${n1(l.width)} px)`).join(', ')}.`;
  if (el.role === 'title') {
    const { maxWidth, maxLines } = ctx.config.title;
    const tooWide = lines.filter((l) => l.width > maxWidth);
    if (tooWide.length) note += ` ${tooWide.length} line(s) are wider than the style's ${n1(maxWidth)} px limit: shorten or re-break the title.`;
    if (lines.length > maxLines) note += ` That is ${lines.length} lines; the style allows ${maxLines}: shorten the title.`;
  }
  return note;
}

function requireElement(doc: BannerDoc, id: string): BannerElement {
  const el = doc.elements.find((e) => e.id === id);
  if (!el) throw new ToolError(`There is no element with id "${id}". Existing ids: ${doc.elements.map((e) => e.id).join(', ') || '(none)'}.`);
  return el;
}

function requireAsset(config: StyleConfig, key: string) {
  const asset = config.assets.find((a) => a.key === key);
  if (!asset) throw new ToolError(`The style has no asset "${key}". Available: ${config.assets.map((a) => a.key).join(', ') || '(none)'}.`);
  return asset;
}

// ---------------------------------------------------------------------------

const SetColors = z.strictObject({
  background: Hex.optional().describe('Background colour of the banner, #rrggbb.'),
  title: Hex.optional().describe('Colour of the title text.'),
  badge_fill: Hex.optional().describe('Fill colour of the category badge.'),
  badge_text: Hex.optional().describe('Colour of the badge label.'),
});

function setColors(doc: BannerDoc, input: z.infer<typeof SetColors>): ToolOutcome {
  if (!input.background && !input.title && !input.badge_fill && !input.badge_text) throw new ToolError('Give at least one colour to change.');
  const elements = doc.elements.map((el): BannerElement => {
    if (el.type === 'text' && el.role === 'title' && input.title) return { ...el, color: input.title };
    if (el.type === 'badge' && el.role === 'badge') return { ...el, fill: input.badge_fill ?? el.fill, color: input.badge_text ?? el.color };
    // Accents (a rule next to the label, for instance) follow the label's colour.
    if (el.type === 'shape' && el.role === 'accent' && input.badge_text) return { ...el, fill: input.badge_text };
    return el;
  });
  const next = { ...doc, background: input.background ?? doc.background, elements };
  const badge = next.elements.find((e) => e.type === 'badge' && e.role === 'badge');
  return {
    doc: next,
    action: 'Đổi màu',
    report: `Colours updated. Background ${next.background}${badge && badge.type === 'badge' ? `, badge fill ${badge.fill}, badge label ${badge.color}` : ''}.`,
  };
}

const UpdateElement = z.strictObject({
  id: z.string().describe('Id of the element to change, from the banner state.'),
  text: z.string().max(2000).optional().describe('New text (text and badge elements). In a title, separate lines with "\\n".'),
  x: Px.optional().describe('Left edge in banner pixels.'),
  y: Px.optional().describe('Top edge in banner pixels.'),
  width: PxSize.optional().describe('Text: the wrap width. Image, illustration or shape: its width; the height follows proportionally unless height is given too.'),
  height: PxSize.optional().describe('Image, illustration or shape: its height; the width follows proportionally unless width is given too.'),
  font_size: z.number().min(6).max(400).optional().describe('Font size in px (text and badge).'),
  font_weight: z.number().optional().describe(`Font weight (text and badge): one of ${FONT_WEIGHTS.join(', ')}.`),
  letter_spacing: z.number().min(-10).max(50).optional().describe('Letter spacing in px (text and badge).'),
  line_height: z.number().min(0.7).max(3).optional().describe('Line height as a multiple of the font size (text).'),
  align: z.enum(['left', 'center', 'right']).optional().describe('Alignment inside the wrap width (text).'),
  color: Hex.optional().describe('Text colour (text and badge).'),
  fill: Hex.optional().describe('Fill colour (badge and shape).'),
  radius: z.number().min(0).max(500).optional().describe('Corner radius (badge and rectangle shapes).'),
  asset: z.string().optional().describe('Image elements: key of the style asset to show instead (a logo variant or a mark).'),
  opacity: z.number().min(0).max(1).optional(),
  hidden: z.boolean().optional().describe('Hide or show the element.'),
  layer: z.enum(['front', 'back']).optional().describe('Move the element in front of or behind all other elements.'),
});

function updateElement(doc: BannerDoc, input: z.infer<typeof UpdateElement>, ctx: ToolContext): ToolOutcome {
  const el = requireElement(doc, input.id);
  const given = (Object.keys(input) as Array<keyof typeof input>).filter((k) => k !== 'id' && input[k] !== undefined);
  if (given.length === 0) throw new ToolError('Give at least one property to change.');

  const allowed: Record<BannerElement['type'], Array<keyof typeof input>> = {
    text: ['text', 'x', 'y', 'width', 'font_size', 'font_weight', 'letter_spacing', 'line_height', 'align', 'color', 'opacity', 'hidden', 'layer'],
    badge: ['text', 'x', 'y', 'font_size', 'font_weight', 'letter_spacing', 'color', 'fill', 'radius', 'opacity', 'hidden', 'layer'],
    image: ['x', 'y', 'width', 'height', 'asset', 'opacity', 'hidden', 'layer'],
    svg: ['x', 'y', 'width', 'height', 'opacity', 'hidden', 'layer'],
    shape: ['x', 'y', 'width', 'height', 'fill', 'radius', 'opacity', 'hidden', 'layer'],
  };
  const unsupported = given.filter((k) => !allowed[el.type].includes(k));
  if (unsupported.length) {
    throw new ToolError(`"${el.id}" is a ${el.type} element; it has no ${unsupported.join(', ')}. It supports: ${allowed[el.type].join(', ')}.`);
  }

  let next: BannerElement = { ...el };
  if (input.x !== undefined) next.x = input.x;
  if (input.y !== undefined) next.y = input.y;
  if (input.opacity !== undefined) next.opacity = input.opacity;
  if (input.hidden !== undefined) next.hidden = input.hidden;

  if (next.type === 'text' || next.type === 'badge') {
    if (input.text !== undefined) next.text = next.type === 'badge' ? input.text.replace(/\s+/g, ' ').trim().slice(0, 120) : input.text;
    if (input.font_size !== undefined) next.fontSize = input.font_size;
    if (input.font_weight !== undefined) next.fontWeight = nearestWeight(input.font_weight);
    if (input.letter_spacing !== undefined) next.letterSpacing = input.letter_spacing;
    if (input.color) next.color = input.color;
  }
  if (next.type === 'text') {
    if (input.width !== undefined) next.w = input.width;
    if (input.line_height !== undefined) next.lineHeight = input.line_height;
    if (input.align) next.align = input.align;
  }
  if (next.type === 'badge' || next.type === 'shape') {
    if (input.fill) next.fill = input.fill;
    if (input.radius !== undefined) next.radius = input.radius;
  }
  if (next.type === 'image' && input.asset !== undefined) {
    const asset = requireAsset(ctx.config, input.asset);
    const placed = input.x !== undefined || input.y !== undefined || input.width !== undefined || input.height !== undefined;
    next.src = fileUrl(asset.fileId);
    next.assetKey = asset.key;
    next.name = asset.name;
    if (next.role === 'logo' && asset.box && !placed) {
      // A logo variant has a standard place in the style.
      Object.assign(next, { x: asset.box.x, y: asset.box.y, w: asset.box.w, h: asset.box.h });
    } else {
      // Otherwise the picture keeps its height and takes the new image's proportions.
      next.w = r2((next.h * asset.width) / asset.height);
    }
  }
  if (next.type === 'image' || next.type === 'svg' || next.type === 'shape') {
    const ratio = next.h > 0 ? next.w / next.h : 1;
    const proportional = next.type !== 'shape';
    if (input.width !== undefined && input.height !== undefined) {
      next.w = input.width;
      next.h = input.height;
    } else if (input.width !== undefined) {
      next.w = input.width;
      if (proportional) next.h = r2(input.width / ratio);
    } else if (input.height !== undefined) {
      next.h = input.height;
      if (proportional) next.w = r2(input.height * ratio);
    }
  }

  let elements = doc.elements.map((e) => (e.id === el.id ? next : e));
  if (input.layer) {
    elements = elements.filter((e) => e.id !== el.id);
    if (input.layer === 'front') elements.push(next);
    else elements.unshift(next);
  }
  return {
    doc: { ...doc, elements },
    action: `Sửa ${el.name ?? el.id}`,
    report: `Updated "${el.id}": ${boxReport(next, ctx.m)}.${titleNote(next, ctx)}`,
  };
}

const DrawIllustration = z.strictObject({
  concept: z.string().max(600).describe('One sentence, in the language the user writes in, describing what the illustration shows.'),
  svg: z.string().min(20).describe('The complete illustration: one <svg> element drawn on the art board, attribute values in single quotes.'),
  keep_position: z
    .boolean()
    .describe('true when revising the current illustration, so it stays exactly where it is on the banner; false for a new composition, which the tool fits into the illustration area again.'),
  marks: z
    .array(
      z.strictObject({
        asset: z.string().describe('Key of a style mark or of a brand logo found with find_brand_logo.'),
        x: z.number(),
        y: z.number(),
        width: z.number(),
      }),
    )
    .max(3)
    .optional()
    .describe('The secondary logos painted over the artwork, in art-board units; they replace the current marks (an empty list removes them). Give them with every new composition. Omit to leave the current marks untouched.'),
});

function drawIllustration(doc: BannerDoc, input: z.infer<typeof DrawIllustration>, ctx: ToolContext): ToolOutcome {
  if (!input.svg.trimEnd().endsWith('</svg>')) throw new ToolError('The svg must be one complete <svg>…</svg> element; this one is cut off or has text after it.');
  for (const mark of input.marks ?? []) requireAsset(ctx.config, mark.asset);
  let next: BannerDoc;
  try {
    next = placeArtwork(doc, ctx.config, { svg: input.svg, concept: input.concept, marks: input.marks }, ctx.m, { keepFrame: input.keep_position });
  } catch (err) {
    if (err instanceof SvgError) throw new ToolError(`The SVG could not be used: ${err.message}`);
    throw err;
  }
  const art = next.elements.find((e) => e.role === 'illustration');
  const marks = next.elements.filter((e) => e.role === 'mark');
  return {
    doc: next,
    action: input.keep_position ? 'Chỉnh hình minh họa' : 'Vẽ hình minh họa mới',
    preview: true,
    report:
      `Illustration placed: ${art ? boxReport(art, ctx.m) : 'n/a'}.` +
      (marks.length ? marks.map((mark) => ` Mark "${mark.type === 'image' ? mark.assetKey : mark.id}": ${boxReport(mark, ctx.m)}.`).join('') : ' No mark on the banner.') +
      ' The image shows the banner as it looks now.',
  };
}

const AddText = z.strictObject({
  text: z.string().min(1).max(2000),
  x: Px,
  y: Px.describe('Top of the first line.'),
  width: PxSize.describe('Wrap width in px.'),
  font_size: z.number().min(6).max(400),
  font_weight: z.number().optional().describe(`One of ${FONT_WEIGHTS.join(', ')}. Default 500.`),
  color: Hex,
  align: z.enum(['left', 'center', 'right']).optional(),
});

function addText(doc: BannerDoc, input: z.infer<typeof AddText>, ctx: ToolContext): ToolOutcome {
  const el: BannerElement = {
    id: newElementId(doc, 'text'),
    type: 'text',
    name: 'Văn bản',
    x: input.x,
    y: input.y,
    w: input.width,
    text: input.text,
    fontFamily: ctx.config.fontFamily,
    fontWeight: nearestWeight(input.font_weight ?? 500),
    fontSize: input.font_size,
    letterSpacing: 0,
    lineHeight: 1.3,
    color: input.color,
    align: input.align ?? 'left',
  };
  return { doc: { ...doc, elements: [...doc.elements, el] }, action: 'Thêm văn bản', report: `Added text element "${el.id}": ${boxReport(el, ctx.m)}.${titleNote(el, ctx)}` };
}

const AddImage = z.strictObject({
  asset: z.string().describe('Key of a style asset (a mark or a logo variant).'),
  x: Px,
  y: Px,
  width: PxSize.describe('Width in px; the height follows the image proportions.'),
});

function addImage(doc: BannerDoc, input: z.infer<typeof AddImage>, ctx: ToolContext): ToolOutcome {
  const asset = requireAsset(ctx.config, input.asset);
  const el: BannerElement = {
    id: newElementId(doc, 'img'),
    type: 'image',
    name: asset.name,
    ...(asset.kind === 'mark' ? { role: 'mark' as const } : {}),
    x: input.x,
    y: input.y,
    w: input.width,
    h: r2((input.width * asset.height) / asset.width),
    src: fileUrl(asset.fileId),
    assetKey: asset.key,
  };
  return { doc: { ...doc, elements: [...doc.elements, el] }, action: `Thêm ${asset.name}`, report: `Added image element "${el.id}" (${asset.key}): ${boxReport(el, ctx.m)}.` };
}

const FindBrandLogo = z.strictObject({
  brand: z.string().min(1).max(80).describe('Name of the brand, e.g. "Shopify", "Stripe", "Elementor".'),
});

function findBrandLogo(doc: BannerDoc, input: z.infer<typeof FindBrandLogo>, ctx: ToolContext): ToolOutcome {
  const asset = ctx.findBrand?.(input.brand) ?? null;
  if (!asset) throw new ToolError(`No logo was found for "${input.brand}". Tell the user; an administrator can add it to the brand logo library.`);
  if (!ctx.config.assets.some((a) => a.key === asset.key)) ctx.config = { ...ctx.config, assets: [...ctx.config.assets, asset] };
  return {
    doc,
    action: '',
    report: `Found the ${input.brand} logo as asset "${asset.key}" (${asset.width}×${asset.height}): ${asset.description} Place it with add_image, or as a mark of draw_illustration.`,
  };
}

const AddShape = z.strictObject({
  shape: z.enum(['rect', 'ellipse']),
  x: Px,
  y: Px,
  width: PxSize,
  height: PxSize,
  fill: Hex,
  radius: z.number().min(0).max(2000).optional().describe('Corner radius of a rectangle.'),
  opacity: z.number().min(0).max(1).optional(),
  layer: z.enum(['front', 'back']).optional().describe('front (default) paints it over everything, back behind everything.'),
});

function addShape(doc: BannerDoc, input: z.infer<typeof AddShape>, ctx: ToolContext): ToolOutcome {
  const el: BannerElement = {
    id: newElementId(doc, 'shape'),
    type: 'shape',
    name: input.shape === 'rect' ? 'Hình chữ nhật' : 'Hình elip',
    x: input.x,
    y: input.y,
    w: input.width,
    h: input.height,
    shape: input.shape,
    fill: input.fill,
    ...(input.radius ? { radius: input.radius } : {}),
    ...(input.opacity !== undefined ? { opacity: input.opacity } : {}),
  };
  const elements = input.layer === 'back' ? [el, ...doc.elements] : [...doc.elements, el];
  return { doc: { ...doc, elements }, action: 'Thêm hình khối', report: `Added shape element "${el.id}": ${boxReport(el, ctx.m)}.` };
}

const RemoveElement = z.strictObject({ id: z.string().describe('Id of the element to delete.') });

function removeElement(doc: BannerDoc, input: z.infer<typeof RemoveElement>): ToolOutcome {
  const el = requireElement(doc, input.id);
  return { doc: { ...doc, elements: doc.elements.filter((e) => e.id !== el.id) }, action: `Xóa ${el.name ?? el.id}`, report: `Removed "${el.id}".` };
}

// ---------------------------------------------------------------------------

interface ToolSpec<S extends z.ZodType> {
  name: string;
  description: string;
  schema: S;
  run(doc: BannerDoc, input: z.infer<S>, ctx: ToolContext): ToolOutcome;
  /** What the user is told while the model is still writing this tool's input. */
  status: string;
}

const spec = <S extends z.ZodType>(s: ToolSpec<S>) => s as unknown as ToolSpec<z.ZodType>;

export const TOOLS: Array<ToolSpec<z.ZodType>> = [
  spec({
    name: 'set_colors',
    description: "Change the banner's main colours: the background, the title colour and the two badge colours. Leave out the ones that stay as they are.",
    schema: SetColors,
    run: setColors,
    status: 'Đang đổi màu…',
  }),
  spec({
    name: 'update_element',
    description:
      'Change one existing element: its text, position, size, typography, colours, picture, visibility or stacking order. Only the properties you pass change. Use it for the title (text with "\\n" between lines), the badge, the logo (asset), a mark, or to move and resize the illustration.',
    schema: UpdateElement,
    run: updateElement,
    status: 'Đang chỉnh sửa…',
  }),
  spec({
    name: 'draw_illustration',
    description:
      'Draw the banner illustration as SVG, replacing the current one. Use it for a new illustration and for any change inside the artwork (adding, removing or recolouring parts of the drawing). Returns a rendered image of the banner.',
    schema: DrawIllustration,
    run: drawIllustration,
    status: 'Đang vẽ hình minh họa…',
  }),
  spec({
    name: 'add_text',
    description: 'Add a new text element in the style font, for example a subtitle or a small label. Do not use it for the title or the badge, which already exist.',
    schema: AddText,
    run: addText,
    status: 'Đang thêm văn bản…',
  }),
  spec({
    name: 'add_image',
    description: 'Add one of the style assets (a mark or a logo variant) as a new image element.',
    schema: AddImage,
    run: addImage,
    status: 'Đang thêm hình…',
  }),
  spec({
    name: 'find_brand_logo',
    description:
      "Look up the official logo of a brand (a product, platform, WordPress plugin or company the banner is about) and make it available as an asset for add_image and for the marks of draw_illustration. Use it whenever the banner needs a brand's logo; never draw a brand logo yourself.",
    schema: FindBrandLogo,
    run: findBrandLogo,
    status: 'Đang tìm logo…',
  }),
  spec({
    name: 'add_shape',
    description: 'Add a plain rectangle or ellipse, for example a decorative background shape.',
    schema: AddShape,
    run: addShape,
    status: 'Đang thêm hình khối…',
  }),
  spec({
    name: 'remove_element',
    description: 'Delete an element from the banner.',
    schema: RemoveElement,
    run: removeElement,
    status: 'Đang xóa phần tử…',
  }),
];

/** Tool definitions in the shape the API expects. */
export function toolDefinitions(): AiTool[] {
  return TOOLS.map((tool) => {
    const { $schema: _draft, ...schema } = z.toJSONSchema(tool.schema, { io: 'input' }) as Record<string, unknown>;
    return {
      name: tool.name,
      description: tool.description,
      input_schema: schema as AiTool['input_schema'],
      // Large inputs (the SVG) stream as they are written instead of arriving in one burst.
      eager_input_streaming: true,
    };
  });
}

export function toolStatus(name: string): string | null {
  return TOOLS.find((t) => t.name === name)?.status ?? null;
}

/**
 * Validate a tool call and apply it. Input that does not match the schema is
 * reported as `invalid` so the caller can hand the raw input back to the model.
 */
export function runTool(name: string, rawInput: unknown, doc: BannerDoc, ctx: ToolContext): ToolOutcome | { invalid: string } {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new ToolError(`Unknown tool "${name}".`);
  const parsed = tool.schema.safeParse(rawInput);
  if (!parsed.success) return { invalid: parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ') };
  const outcome = tool.run(doc, parsed.data, ctx);
  // A tool that only looks something up leaves the banner as it was.
  if (outcome.doc === doc) return outcome;
  const checked = BannerDoc.safeParse(outcome.doc);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    throw new ToolError(`That would make the banner invalid (${issue.path.join('.')}: ${issue.message}).`);
  }
  return { ...outcome, doc: checked.data };
}
