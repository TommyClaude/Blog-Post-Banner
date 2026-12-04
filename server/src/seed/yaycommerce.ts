// The built-in "YayCommerce" style. Positions and typography were measured on
// the twelve sample banners in server/seed/yaycommerce/references.
import { fileUrl, type BannerDoc, type Palette, type StyleConfig } from '../../../shared/schema';

export interface SeedFile {
  /** Stable file id, also used as the asset key suffix. */
  id: string;
  /** Path relative to server/seed/yaycommerce. */
  path: string;
  name: string;
}

export interface SeedAsset extends SeedFile {
  key: string;
  kind: 'logo' | 'mark' | 'image';
  width: number;
  height: number;
  description: string;
  /** Placement measured on the sample banners, for assets used as the logo. */
  box?: { x: number; y: number; w: number; h: number };
}

/**
 * Where the elements sit in the sample banners. The samples do not keep to the
 * style's padding (108/80/53/80): the disc logo starts above it, the badge ends
 * below it and everything is a pixel right of it.
 */
export const YAY_SAMPLE_LAYOUT = {
  logo: { x: 81.25, y: 72.75 },
  fullLogo: { x: 81.5, y: 108 },
  title: { x: 78, y: 280.65 },
  badge: { x: 81, y: 529 },
  illustration: { x: 620, y: 81, w: 500, h: 466 },
};

/** The white disc logo is 101.5 px wide. The template puts it, like everything else, on the padding box. */
const CIRCLE_LOGO_BOX = { x: 80, y: 108, w: 101.5, h: 101.5 };
/** The full "Yay!Commerce" logo at the size the samples use. */
const FULL_LOGO_BOX = { x: 80, y: 108, w: 285, h: 51.18 };

export const YAY_ASSETS: SeedAsset[] = [
  {
    id: 'yc-yay-circle', key: 'yay-circle', path: 'assets/yay-circle.png', name: 'Logo YayCommerce (tròn)', kind: 'logo', width: 255, height: 255,
    description: 'Yellow YayCommerce mark on a white disc. The default logo, top-left corner.',
    box: CIRCLE_LOGO_BOX,
  },
  {
    id: 'yc-yay-logo-white', key: 'yay-logo-white', path: 'assets/yay-logo-white.png', name: 'Logo YayCommerce đầy đủ (chữ trắng)', kind: 'logo', width: 980, height: 176,
    description: 'Full "Yay!Commerce" logo with a yellow mark and white lettering, for coloured backgrounds.',
    box: FULL_LOGO_BOX,
  },
  {
    id: 'yc-yay-logo-color', key: 'yay-logo-color', path: 'assets/yay-logo-color.png', name: 'Logo YayCommerce đầy đủ (chữ xám)', kind: 'logo', width: 980, height: 176,
    description: 'Full "Yay!Commerce" logo with grey lettering, for white or very light backgrounds.',
    box: FULL_LOGO_BOX,
  },
  {
    id: 'yc-yay-mark', key: 'yay-mark', path: 'assets/yay-mark.png', name: 'Biểu tượng YayCommerce', kind: 'logo', width: 171, height: 171,
    description: 'The yellow YayCommerce mark on its own.',
  },
  {
    id: 'yc-woo-1', key: 'woo-1', path: 'assets/woo-1.png', name: 'Woo style 1 (icon vuông)', kind: 'mark', width: 450, height: 450,
    description: 'Woo app icon: purple rounded square with a white "woo" wordmark. Reads well on any background.',
  },
  {
    id: 'yc-woo-2', key: 'woo-2', path: 'assets/woo-2.png', name: 'Woo style 2 (icon tròn)', kind: 'mark', width: 512, height: 512,
    description: 'Purple disc with a white "W". Reads well on any background; good as a small floating badge.',
  },
  {
    id: 'yc-woo-3', key: 'woo-3', path: 'assets/woo-3.png', name: 'Woo style 3 (chữ tím)', kind: 'mark', width: 720, height: 187,
    description: 'Purple "woo" wordmark without a background. Only legible on white or very light surfaces, so place it over a white card of the artwork.',
  },
  {
    id: 'yc-woo-3-white', key: 'woo-3-white', path: 'assets/woo-3-white.png', name: 'Woo style 3 (chữ trắng)', kind: 'mark', width: 720, height: 187,
    description: 'White "woo" wordmark without a background, for placing directly on a saturated banner background.',
  },
];

export const YAY_REFERENCES: SeedFile[] = Array.from({ length: 12 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0');
  return { id: `yc-ref-${n}`, path: `references/ref-${n}.png`, name: `Banner mẫu ${i + 1}` };
});

/** Background → badge fill pairs sampled from the reference banners. The badge text takes the background colour. */
const PALETTE_PAIRS: Array<[string, string]> = [
  ['#02c5d3', '#e1fff7'],
  ['#fd915c', '#fff5ef'],
  ['#407ffe', '#f8f9ff'],
  ['#ffb5c9', '#fff1f5'],
  ['#3cd3d3', '#e3fdfd'],
  ['#0769fc', '#ebeeff'],
  ['#873eff', '#f7efff'],
  ['#02a1c7', '#f5f9ff'],
  ['#0064f5', '#d7e7ff'],
  ['#5c44ff', '#f2f0ff'],
  ['#ff75a8', '#fff5ff'],
  ['#8381fd', '#dedfff'],
];

/** Palettes added after the first release: brand colours articles are often about, and a few deeper tones. */
export const EXTRA_PALETTES: Array<[string, string, string]> = [
  ['#7f54b3', '#f3ecfb', 'Tím WooCommerce'],
  ['#5e8e3e', '#eef7e6', 'Xanh lá Shopify'],
  ['#2271b1', '#e7f1fa', 'Xanh WordPress'],
  ['#12b886', '#e6fcf5', 'Xanh ngọc lục bảo'],
  ['#0f766e', '#e3f8f5', 'Xanh cổ vịt đậm'],
  ['#1f3a8a', '#e8eeff', 'Xanh navy'],
  ['#3b4a6b', '#eef1f7', 'Xám xanh'],
  ['#f25c54', '#fff0ee', 'Đỏ san hô'],
  ['#d6336c', '#ffeef4', 'Hồng đậm'],
  ['#f08c00', '#fff4e0', 'Cam hổ phách'],
];

/**
 * Yellows. White text reads only on the deeper golds; a bright yellow (the YayCommerce and YayMail yellow)
 * takes a dark title and a white badge with a label in the same yellow instead, as white on it would barely show.
 */
export const YELLOW_PALETTES: Palette[] = [
  { name: 'Vàng nghệ', background: '#e8a400', title: '#ffffff', badgeFill: '#fff6dc', badgeText: '#9a6a00' },
  { name: 'Vàng mù tạt', background: '#d08c00', title: '#ffffff', badgeFill: '#fff3d6', badgeText: '#d08c00' },
  { name: 'Vàng đồng', background: '#b8860b', title: '#ffffff', badgeFill: '#fbf1d9', badgeText: '#b8860b' },
  { name: 'Vàng YayCommerce', background: '#ffc933', title: '#22252e', badgeFill: '#ffffff', badgeText: '#ffc933' },
  { name: 'Vàng chanh nhạt', background: '#ffe066', title: '#22252e', badgeFill: '#ffffff', badgeText: '#ffe066' },
];

export function yayPalettes(): Palette[] {
  return [
    ...PALETTE_PAIRS.map(([background, badgeFill]) => ({ background, title: '#ffffff', badgeFill, badgeText: background })),
    ...EXTRA_PALETTES.map(([background, badgeFill, name]) => ({ name, background, title: '#ffffff', badgeFill, badgeText: background })),
    ...YELLOW_PALETTES,
  ];
}

export const YAY_BRIEF = `Bạn là một chuyên gia thiết kế banner cho blog của YayCommerce (các plugin cho WooCommerce). Phong cách đơn giản, hiện đại, giống các banner mẫu đính kèm.

Bố cục: nền một màu phẳng; logo YayCommerce ở góc trên bên trái; tiêu đề bài viết màu trắng, canh trái, dài 2–3 dòng; category badge (TOP PICKS, TUTORIALS, REVIEWS…) ở góc dưới bên trái; hình minh họa nằm ở nửa bên phải.

Hình minh họa: vector phẳng theo kiểu minh họa SaaS / thương mại điện tử. Thường có một khối chính lớn (thẻ giao diện màu trắng bo góc, cửa hàng, màn hình, bảng điều khiển…) và 2–4 chi tiết nhỏ nổi xung quanh, hơi chồng lên nhau: biểu đồ, giỏ hàng, hộp hàng, phiếu giảm giá, đồng xu, khiên bảo mật, phong thư, nút bấm… Các thẻ có bóng đổ mềm, nhạt. Màu sắc: trắng làm chủ đạo, xám nhạt cho các dòng chữ giả, điểm nhấn vàng/cam, xanh ngọc, tím, hồng, kèm các sắc đậm hoặc nhạt của chính màu nền. Không dùng viền đen, không dùng gradient gắt.

Logo Woo: các bài viết liên quan đến WooCommerce cần hiển thị logo Woo (style 1, 2 hoặc 3) như một nhãn nổi cạnh hình minh họa, thường ở phía trên bên trái của hình. Bài không liên quan đến WooCommerce thì không cần logo Woo.`;

export function yayCommerceTemplate(): BannerDoc {
  return {
    version: 1,
    width: 1200,
    height: 628,
    background: PALETTE_PAIRS[0][0],
    elements: [
      { id: 'logo', type: 'image', role: 'logo', name: 'Logo', ...CIRCLE_LOGO_BOX, src: fileUrl('yc-yay-circle'), assetKey: 'yay-circle' },
      // Poppins SemiBold 53/63.6. The text box starts on the left padding; its two lines sit midway between the logo and the badge (see centreTitle).
      {
        id: 'title', type: 'text', role: 'title', name: 'Tiêu đề', x: 80, y: 302.52, w: 580,
        text: 'Your Blog Post\nTitle Goes Here', fontFamily: 'Poppins', fontWeight: 600, fontSize: 53, lineHeight: 1.2, letterSpacing: 0,
        color: '#ffffff', align: 'left',
      },
      // Category badge: 52.25 px tall, its bottom edge on the bottom padding (628 - 53).
      {
        id: 'badge', type: 'badge', role: 'badge', name: 'Category badge', x: 80, y: 522.75,
        text: 'TUTORIALS', fontFamily: 'Poppins', fontWeight: 600, fontSize: 27, letterSpacing: -0.75, uppercase: true,
        color: PALETTE_PAIRS[0][0], fill: PALETTE_PAIRS[0][1], radius: 6, paddingX: 22, paddingTop: 8.85, paddingBottom: 11,
      },
    ],
  };
}

export function yayCommerceConfig(): StyleConfig {
  return {
    brief: YAY_BRIEF,
    width: 1200,
    height: 628,
    padding: { top: 108, right: 80, bottom: 53, left: 80 },
    fontFamily: 'Poppins',
    palettes: yayPalettes(),
    categories: [
      { label: 'TOP PICKS', hint: 'Roundups and curated lists: "best ...", "top ...", collections of plugins or tools.' },
      { label: 'TUTORIALS', hint: 'How-to guides and step-by-step instructions.' },
      { label: 'REVIEWS', hint: 'Reviews and comparisons of specific plugins, themes or products.' },
    ],
    assets: YAY_ASSETS.map((a) => ({
      key: a.key, name: a.name, kind: a.kind, fileId: a.id, width: a.width, height: a.height, description: a.description,
      ...(a.box ? { box: a.box } : {}),
    })),
    references: YAY_REFERENCES.map((r) => ({ fileId: r.id })),
    template: yayCommerceTemplate(),
    // From the top padding down, centred on the banner's middle line (y = 314): the artwork has the same space above and below it.
    illustration: { x: 620, y: 108, w: 500, h: 412 },
    title: { maxWidth: 580, maxLines: 3 },
  };
}
