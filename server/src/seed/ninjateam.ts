// The built-in "NinjaTeam" style. Positions, typography and colours were
// measured on the five sample banners in server/seed/ninjateam/references.
import { fileUrl, type BannerDoc, type Palette, type StyleConfig } from '../../../shared/schema';
import type { SeedAsset, SeedFile } from './yaycommerce';

/**
 * Where the elements sit in the sample banners. Top and bottom follow the padding
 * (86 and 72); on the left the icon is indented by 15 px and the text by 1 px.
 */
export const NINJA_SAMPLE_LAYOUT = {
  logo: { x: 95, y: 86 },
  title: { x: 78, y: 262.5 },
  rule: { x: 81 },
  badge: { x: 81 },
  illustration: { x: 616, y: 119, w: 504, h: 390 },
};

/** The round ninja icon is 90 px wide in every sample. The template puts it on the left padding, in line with the text. */
const ICON_BOX = { x: 80, y: 86, w: 90, h: 90 };
/** The full logo, set to the height of the icon. */
const FULL_LOGO_BOX = { x: 80, y: 91, w: 291.7, h: 80 };

export const NINJA_ASSETS: SeedAsset[] = [
  {
    id: 'nt-ninja-icon', key: 'ninja-icon', path: 'assets/ninja-icon.png', name: 'Logo NinjaTeam (biểu tượng)', kind: 'logo', width: 400, height: 400,
    description: 'Round red ninja head with a bandana knot. The standard logo of this style; works on every pastel background.',
    box: ICON_BOX,
  },
  {
    id: 'nt-ninja-logo', key: 'ninja-logo', path: 'assets/ninja-logo.png', name: 'Logo NinjaTeam (đầy đủ)', kind: 'logo', width: 937, height: 257,
    description: 'Ninja icon followed by the words "NINJA TEAM" in dark grey italics. Use only when the user asks for the full logo.',
    box: FULL_LOGO_BOX,
  },
];

/** Logos of the platforms the articles are about. They are the files the YayCommerce style ships. */
const NINJA_MARKS: Array<Omit<SeedAsset, 'path'>> = [
  { id: 'yc-woo-3', key: 'woo-3', name: 'Woo (chữ tím)', kind: 'mark', width: 720, height: 187, description: 'Purple "woo" wordmark without a background. The usual choice in this style: it reads well on the pale backgrounds.' },
  { id: 'yc-woo-1', key: 'woo-1', name: 'Woo (icon vuông)', kind: 'mark', width: 512, height: 512, description: 'Purple rounded square with the white "woo" wordmark.' },
  { id: 'yc-woo-2', key: 'woo-2', name: 'Woo (icon tròn)', kind: 'mark', width: 512, height: 512, description: 'Purple disc with the white "woo" wordmark.' },
];

export const NINJA_REFERENCES: SeedFile[] = Array.from({ length: 5 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0');
  return { id: `nt-ref-${n}`, path: `references/ref-${n}.png`, name: `Banner mẫu NinjaTeam ${i + 1}` };
});

const TITLE = '#2f3450';

/**
 * Background, title colour and accent. The accent colours the short rule and
 * the category label below it; the label has no box, so its "fill" is the background.
 * The first five come from the sample banners. All share one title colour (the first sample's own is a
 * slightly greener navy), so a banner keeps its title colour when its background changes.
 */
const PALETTES: Array<[string, string, string, string]> = [
  ['#c7feff', TITLE, '#006e75', 'Xanh ngọc nhạt'],
  ['#ffc5f3', TITLE, '#92003b', 'Hồng'],
  ['#ffe4de', TITLE, '#ff7d85', 'Hồng đào'],
  ['#c6e3fc', TITLE, '#1d90f5', 'Xanh dương nhạt'],
  ['#afecdd', TITLE, '#00a4a6', 'Xanh bạc hà'],
  ['#e4dcff', TITLE, '#6741d9', 'Tím oải hương'],
  ['#fff1bf', TITLE, '#b7791f', 'Vàng kem'],
  ['#d7f5cf', TITLE, '#2b8a3e', 'Xanh lá nhạt'],
  ['#ffe0c2', TITLE, '#d9480f', 'Cam nhạt'],
  ['#e3eaf3', TITLE, '#3b5b8c', 'Xám xanh nhạt'],
];

export function ninjaPalettes(): Palette[] {
  return PALETTES.map(([background, title, accent, name]) => ({ name, background, title, badgeFill: background, badgeText: accent }));
}

export const NINJA_BRIEF = `Bạn là một chuyên gia thiết kế banner cho blog của NinjaTeam (plugin WordPress, WooCommerce và các công cụ cho người làm web). Phong cách đơn giản, hiện đại, nhẹ nhàng, giống các banner mẫu đính kèm.

Bố cục: nền một màu pastel rất nhạt; logo NinjaTeam (biểu tượng ninja tròn màu đỏ) ở góc trên bên trái; tiêu đề bài viết màu xanh đen đậm, canh trái, dài 2–3 dòng; bên dưới là một vạch ngang ngắn và nhãn category viết hoa (TOP PICKS, TUTORIALS, REVIEWS…), cả hai cùng một màu nhấn đậm cùng tông với nền. Nhãn category không có khung nền. Hình minh họa nằm ở nửa bên phải.

Màu sắc: nền luôn là tông pastel nhạt, tiêu đề luôn tối màu. Khi lấy màu thương hiệu của chủ đề bài viết làm nền, hãy dùng sắc pastel rất nhạt của màu đó (ví dụ tím Woo thành tím oải hương nhạt), không dùng màu đậm nguyên bản.

Hình minh họa: vector phẳng, gọn và thoáng. Khối chính thường là một cửa sổ giao diện màu trắng bo góc (trang sản phẩm, bảng lịch, danh sách, bảng công cụ thiết kế…) với các dòng chữ giả là thanh bo tròn màu xám xanh rất nhạt, kèm 2–4 thẻ vuông nhỏ màu trắng bo góc nổi quanh mép cửa sổ, mỗi thẻ chứa một biểu tượng đơn giản. Bóng đổ rất nhạt hoặc không có. Điểm nhấn là vài mảng màu tươi (xanh ngọc, hồng, tím nhạt, xanh dương, cam, vàng) trên nền trắng; có thể có 2–3 ngôi sao bốn cánh nhỏ màu trắng. Không dùng viền đen, không dùng gradient gắt.

Logo Woo: bài viết về WooCommerce thì đặt logo Woo như một nhãn nhỏ phía trên cửa sổ chính, hơi chồng lên mép trên của nó. Bài không liên quan đến WooCommerce thì không cần.`;

export function ninjaTeamTemplate(): BannerDoc {
  const [background, title, accent] = PALETTES[0];
  return {
    version: 1,
    width: 1200,
    height: 628,
    background,
    elements: [
      { id: 'logo', type: 'image', role: 'logo', name: 'Logo', ...ICON_BOX, src: fileUrl('nt-ninja-icon'), assetKey: 'ninja-icon' },
      // Poppins SemiBold 50/60, as in two of the samples; the others set the title a little larger or smaller. Its two lines sit midway between the logo and the rule (see centreTitle).
      {
        id: 'title', type: 'text', role: 'title', name: 'Tiêu đề', x: 80, y: 284, w: 530,
        text: 'Your Blog Post\nTitle Goes Here', fontFamily: 'Poppins', fontWeight: 600, fontSize: 50, lineHeight: 1.2, letterSpacing: 0,
        color: title, align: 'left',
      },
      { id: 'rule', type: 'shape', role: 'accent', name: 'Vạch nhấn', x: 80, y: 512, w: 73, h: 4, shape: 'rect', fill: accent, radius: 0 },
      // The category label: a badge without a box, in the accent colour.
      {
        id: 'badge', type: 'badge', role: 'badge', name: 'Nhãn category', x: 80, y: 529,
        text: 'TOP PICKS', fontFamily: 'Poppins', fontWeight: 600, fontSize: 27, letterSpacing: 0.5, uppercase: true,
        color: accent, fill: background, radius: 0, paddingX: 0, paddingTop: 0, paddingBottom: 0,
      },
    ],
  };
}

export function ninjaTeamConfig(): StyleConfig {
  return {
    brief: NINJA_BRIEF,
    width: 1200,
    height: 628,
    padding: { top: 86, right: 80, bottom: 72, left: 80 },
    fontFamily: 'Poppins',
    palettes: ninjaPalettes(),
    categories: [
      { label: 'TOP PICKS', hint: 'Roundups, curated lists and tips: "best ...", "top ...", collections of plugins or tools.' },
      { label: 'TUTORIALS', hint: 'How-to guides and step-by-step instructions.' },
      { label: 'REVIEWS', hint: 'Reviews and comparisons of specific plugins, themes or products.' },
    ],
    assets: [
      ...NINJA_ASSETS.map((a) => ({ key: a.key, name: a.name, kind: a.kind, fileId: a.id, width: a.width, height: a.height, description: a.description, ...(a.box ? { box: a.box } : {}) })),
      ...NINJA_MARKS.map((a) => ({ key: a.key, name: a.name, kind: a.kind, fileId: a.id, width: a.width, height: a.height, description: a.description })),
    ],
    references: NINJA_REFERENCES.map((r) => ({ fileId: r.id })),
    template: ninjaTeamTemplate(),
    // From the top padding down, centred on the banner's middle line (y = 314): the artwork has the same space above and below it.
    illustration: { x: 616, y: 86, w: 504, h: 456 },
    title: { maxWidth: 530, maxLines: 3 },
  };
}
