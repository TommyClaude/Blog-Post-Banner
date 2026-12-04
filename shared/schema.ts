// Banner document and style definitions shared by the editor, the API and the AI code.
import { z } from 'zod';

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
export const HexColor = z.string().regex(HEX_COLOR_RE, 'Màu phải có dạng #rrggbb');

export const FILE_URL_RE = /^\/api\/files\/[A-Za-z0-9_-]{1,64}$/;
const FileUrl = z.string().regex(FILE_URL_RE, 'Ảnh phải là file đã tải lên hệ thống');

const Coord = z.number().min(-20000).max(20000);
const Size = z.number().min(0).max(20000);
export const ElementId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);

/**
 * Roles tell the tool (and the AI) what an element is for, so palettes and
 * generated content can be applied to the right element of any style:
 *  - logo: the brand logo
 *  - title: the post title
 *  - badge: the category badge ("TOP PICKS", "TUTORIALS", ...)
 *  - illustration: the main artwork
 *  - mark: a secondary logo placed near the artwork (e.g. the Woo logo)
 *  - accent: a decoration (a rule, a small shape) that takes the colour of the badge label
 */
export const ROLES = ['logo', 'title', 'badge', 'illustration', 'mark', 'accent'] as const;
export type Role = (typeof ROLES)[number];

const base = {
  id: ElementId,
  name: z.string().max(80).optional(),
  role: z.enum(ROLES).optional(),
  x: Coord,
  y: Coord,
  opacity: z.number().min(0).max(1).optional(),
  hidden: z.boolean().optional(),
  locked: z.boolean().optional(),
};

const fontProps = {
  fontFamily: z.string().min(1).max(60),
  fontWeight: z.number().int().min(100).max(900),
  fontSize: z.number().min(4).max(600),
  letterSpacing: z.number().min(-20).max(100),
  uppercase: z.boolean().optional(),
};

/** Multi-line text. `y` is the top of the first line box; the height follows the content. */
export const TextElement = z.strictObject({
  ...base,
  type: z.literal('text'),
  w: Size,
  text: z.string().max(2000),
  ...fontProps,
  /** Line height as a multiple of the font size. */
  lineHeight: z.number().min(0.6).max(3),
  color: HexColor,
  align: z.enum(['left', 'center', 'right']),
});

/** Single-line label on a rounded box. Its size follows the text and the paddings. */
export const BadgeElement = z.strictObject({
  ...base,
  type: z.literal('badge'),
  text: z.string().max(120),
  ...fontProps,
  color: HexColor,
  fill: HexColor,
  radius: z.number().min(0).max(500),
  paddingX: z.number().min(0).max(400),
  paddingTop: z.number().min(0).max(400),
  paddingBottom: z.number().min(0).max(400),
});

/** Raster image (logo, upload). */
export const ImageElement = z.strictObject({
  ...base,
  type: z.literal('image'),
  w: Size,
  h: Size,
  src: FileUrl,
  /** Key of the style asset this image came from, if any. */
  assetKey: z.string().max(40).optional(),
  /**
   * A rounded plate behind the picture, with a soft shadow, so a logo reads on a busy illustration.
   * The plate fills the element's box; the picture sits inside it, `padding` from each edge.
   */
  plate: z.strictObject({ fill: HexColor, padding: z.number().min(0).max(200), radius: z.number().min(0).max(500) }).optional(),
});

/** Vector artwork, usually drawn by the AI. `svg` is always sanitized markup. */
export const SvgElement = z.strictObject({
  ...base,
  type: z.literal('svg'),
  w: Size,
  h: Size,
  svg: z.string().max(400_000),
  /** One-line description of what the artwork shows. */
  concept: z.string().max(600).optional(),
});

export const ShapeElement = z.strictObject({
  ...base,
  type: z.literal('shape'),
  w: Size,
  h: Size,
  shape: z.enum(['rect', 'ellipse']),
  fill: HexColor,
  radius: z.number().min(0).max(2000).optional(),
});

export const BannerElement = z.discriminatedUnion('type', [TextElement, BadgeElement, ImageElement, SvgElement, ShapeElement]);

export const BannerDoc = z
  .strictObject({
    version: z.literal(1),
    width: z.number().int().min(100).max(4000),
    height: z.number().int().min(100).max(4000),
    background: HexColor,
    /** Painted in order: the first element is at the back. */
    elements: z.array(BannerElement).max(80),
  })
  .superRefine((doc, ctx) => {
    const seen = new Set<string>();
    for (const el of doc.elements) {
      if (seen.has(el.id)) ctx.addIssue({ code: 'custom', message: `Trùng id phần tử: ${el.id}`, path: ['elements'] });
      seen.add(el.id);
    }
  });

export type TextElement = z.infer<typeof TextElement>;
export type BadgeElement = z.infer<typeof BadgeElement>;
export type ImageElement = z.infer<typeof ImageElement>;
export type SvgElement = z.infer<typeof SvgElement>;
export type ShapeElement = z.infer<typeof ShapeElement>;
export type BannerElement = z.infer<typeof BannerElement>;
export type BannerDoc = z.infer<typeof BannerDoc>;

// ---------------------------------------------------------------------------
// Styles

export const Palette = z.strictObject({
  name: z.string().max(40).optional(),
  background: HexColor,
  title: HexColor,
  badgeFill: HexColor,
  badgeText: HexColor,
});
export type Palette = z.infer<typeof Palette>;

export const Box = z.strictObject({ x: Coord, y: Coord, w: Size, h: Size });
export type Box = z.infer<typeof Box>;

export const AssetKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Mã chỉ gồm chữ thường, số và dấu gạch ngang');

export const StyleAsset = z.strictObject({
  key: AssetKey,
  name: z.string().min(1).max(60),
  /** logo: brand logo variants; mark: secondary logos the AI may place by the artwork; image: anything else. */
  kind: z.enum(['logo', 'mark', 'image']),
  fileId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  width: z.number().min(1).max(20000),
  height: z.number().min(1).max(20000),
  /** Tells the AI what the asset looks like and when to use it. */
  description: z.string().max(400),
  /** Where the asset sits when it is used as the banner's logo. */
  box: Box.optional(),
});
export type StyleAsset = z.infer<typeof StyleAsset>;

export const StyleCategory = z.strictObject({
  label: z.string().min(1).max(40),
  /** When to choose this category, for the AI. */
  hint: z.string().max(200).optional(),
});
export type StyleCategory = z.infer<typeof StyleCategory>;

export const StyleConfig = z.strictObject({
  /** Free-text definition of the style, written for the AI designer. */
  brief: z.string().max(8000),
  width: z.number().int().min(100).max(4000),
  height: z.number().int().min(100).max(4000),
  padding: z.strictObject({ top: Size, right: Size, bottom: Size, left: Size }),
  fontFamily: z.string().min(1).max(60),
  palettes: z.array(Palette).min(1).max(40),
  categories: z.array(StyleCategory).max(30),
  assets: z.array(StyleAsset).max(40),
  /** Sample banners shown to the AI as visual references. */
  references: z.array(z.strictObject({ fileId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) })).max(16),
  /** Starting layout of every banner in this style. */
  template: BannerDoc,
  /** Area reserved for the artwork. Generated artwork is fitted into it, right-aligned and vertically centred. */
  illustration: Box,
  title: z.strictObject({
    /** Widest a title line may get before it wraps. */
    maxWidth: z.number().min(50).max(4000),
    maxLines: z.number().int().min(1).max(8),
  }),
});
export type StyleConfig = z.infer<typeof StyleConfig>;

export function fileUrl(fileId: string): string {
  return `/api/files/${fileId}`;
}

export function fileIdFromUrl(url: string): string | null {
  return FILE_URL_RE.test(url) ? url.slice('/api/files/'.length) : null;
}
