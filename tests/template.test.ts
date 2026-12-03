// The YayCommerce template must reproduce the text layer of the sample banners:
// each sample's title, badge and logo is rendered from the template and compared,
// pixel by pixel, with the sample itself.
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { applyPalette, cloneDoc } from '../shared/doc';
import { fileUrl, StyleConfig } from '../shared/schema';
import { renderDocToPng } from '../server/src/render';
import { YAY_SAMPLE_LAYOUT as AT } from '../server/src/seed/yaycommerce';
import { SEED_DIR, yayConfig, yayFiles } from './helpers/style';

/** Title, category badge and whether the sample uses the full "Yay!Commerce" logo. */
const SAMPLES: Array<[string, string, boolean?]> = [
  ['WooCommerce\nSecurity Plugins', 'TOP PICKS'],
  ['Ways to Enhance\nWooCommerce\nReports & Analytics', 'TUTORIALS'],
  ['Free Jewellery\nWordPress Themes\nwith Unique Design', 'REVIEWS'],
  ['WooCommerce\nAdvanced Shipping', 'REVIEWS'],
  ['Best WooCommerce\nLottery Plugins', 'REVIEWS'],
  ['Best WooCommerce\nMetrics and KPIs', 'TOP PICKS', true],
  ['Create Product\nBundles for Your\nWooCommerce Store', 'TUTORIALS'],
  ['Customizing\nWooCommerce\nSidebar Filters', 'TUTORIALS'],
  ['How to Write\nBest Email\nSubject Lines', 'TUTORIALS'],
  ['Email Verification\nRequired\nat Checkout', 'TUTORIALS', true],
  ['Advanced\nWooCommerce\nCoupon Restrictions', 'TUTORIALS'],
  ['WooCommerce\nProduct Return\nPlugins', 'TOP PICKS'],
];

async function pixels(png: Buffer): Promise<Uint8ClampedArray> {
  const image = await loadImage(png);
  const canvas = createCanvas(1200, 628);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, 1200, 628);
  return ctx.getImageData(0, 0, 1200, 628).data;
}

/** Share of pixels in the region whose colour is clearly different (edges that moved, a wrong fill). */
function mismatch(a: Uint8ClampedArray, b: Uint8ClampedArray, [x0, y0, x1, y1]: [number, number, number, number]): number {
  let off = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * 1200 + x) * 4;
      if ((Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3 > 40) off++;
    }
  }
  return off / ((x1 - x0) * (y1 - y0));
}

describe('YayCommerce style', () => {
  it('keeps every element of the template on the padding box', async () => {
    const { padding, width, height, template, illustration } = yayConfig;
    const png = await pixels(await renderDocToPng(template, yayFiles, 1));
    const bg = [png[0], png[1], png[2]];
    // Bounding box of everything painted.
    let [x0, y0, x1, y1] = [width, height, 0, 0];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (Math.abs(png[i] - bg[0]) + Math.abs(png[i + 1] - bg[1]) + Math.abs(png[i + 2] - bg[2]) > 60) {
          x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1);
        }
      }
    }
    expect(Math.abs(x0 - padding.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(y0 - padding.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(y1 - (height - padding.bottom))).toBeLessThanOrEqual(1);
    // The illustration area starts on the top padding and is centred on the banner's middle line.
    expect(illustration).toEqual({ x: 620, y: padding.top, w: width - padding.right - 620, h: height - 2 * padding.top });
    expect(illustration.y + illustration.h / 2).toBe(height / 2);
  });

  it('is a valid style definition', () => {
    expect(() => StyleConfig.parse(yayConfig)).not.toThrow();
    expect(yayConfig.palettes).toHaveLength(22);
    expect(yayConfig.references).toHaveLength(12);
    expect(yayConfig.assets.filter((a) => a.kind === 'mark').map((a) => a.key)).toEqual(['woo-1', 'woo-2', 'woo-3', 'woo-3-white']);
    for (const asset of yayConfig.assets) expect(yayFiles.read(asset.fileId), asset.key).not.toBeNull();
  });

  it.each(SAMPLES.map((s, i) => [i + 1, ...s] as const))('reproduces the text layer of sample %i', async (n, title, badge, fullLogo) => {
    const fullLogoAsset = yayConfig.assets.find((a) => a.key === 'yay-logo-white')!;
    let doc = applyPalette(cloneDoc(yayConfig.template), yayConfig.palettes[n - 1]);
    doc = {
      ...doc,
      elements: doc.elements.map((el) => {
        // The template keeps to the style's padding; the samples sit slightly off it, so each element goes where its sample has it.
        if (el.type === 'text' && el.role === 'title') return { ...el, ...AT.title, text: title };
        if (el.type === 'badge') return { ...el, ...AT.badge, text: badge };
        if (el.type === 'image' && el.role === 'logo' && fullLogo) return { ...el, ...fullLogoAsset.box!, ...AT.fullLogo, src: fileUrl(fullLogoAsset.fileId), assetKey: fullLogoAsset.key };
        if (el.type === 'image' && el.role === 'logo') return { ...el, ...AT.logo };
        return el;
      }),
    };
    const ours = await pixels(await renderDocToPng(doc, yayFiles, 1));
    const sample = await pixels(fs.readFileSync(path.join(SEED_DIR, 'references', `ref-${String(n).padStart(2, '0')}.png`)));
    const lines = title.split('\n').length;
    const result = {
      logo: mismatch(ours, sample, fullLogo ? [70, 100, 380, 170] : [70, 62, 195, 186]),
      // Only the columns left of the artwork.
      title: mismatch(ours, sample, [70, 285, 330, 285 + lines * 64]),
      badge: mismatch(ours, sample, [70, 520, 300, 590]),
    };
    // Anti-aliasing alone leaves up to about 5% of a region different; text that is
    // 3 px off its place raises that to 15-20%.
    expect(result.logo).toBeLessThan(0.08);
    expect(result.title).toBeLessThan(0.08);
    expect(result.badge).toBeLessThan(0.08);
  });
});
