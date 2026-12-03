import { describe, expect, it } from 'vitest';
import { applyPalette } from '../shared/doc';
import { BannerDoc, type SvgElement } from '../shared/schema';
import { layoutText } from '../shared/text';
import { centreTitle, composeVariant, fitFrame, frameOf, placeArtwork, titleInkRight } from '../server/src/ai/compose';
import { serverMeasurer as m } from '../server/src/render';
import { ninjaTeamConfig } from '../server/src/seed/ninjateam';
import { SvgError } from '../server/src/svg';
import { SAMPLE_SVG, yayConfig } from './helpers/style';

const zone = yayConfig.illustration; // x 620, y 108, w 500, h 412
const base = applyPalette(yayConfig.template, yayConfig.palettes[5]);
const art = (doc: BannerDoc) => doc.elements.find((e): e is SvgElement => e.type === 'svg' && e.role === 'illustration')!;

describe('fitFrame', () => {
  it('right-aligns the artwork and centres it vertically in the illustration area', () => {
    const target = { x: 20, y: 30, w: 400, h: 300 };
    const f = fitFrame(target, zone, zone.x);
    expect(f.scale).toBeCloseTo(1.25, 5); // limited by the width: 500 / 400
    expect(f.originX + (target.x + target.w) * f.scale).toBeCloseTo(1120, 5);
    expect(f.originY + (target.y + target.h / 2) * f.scale).toBeCloseTo(zone.y + zone.h / 2, 5);
  });

  it('never enlarges small artwork by more than 35%', () => {
    expect(fitFrame({ x: 0, y: 0, w: 100, h: 100 }, zone, zone.x).scale).toBe(1.35);
  });

  it('makes room for a wide title, but keeps at least 60% of the area for the artwork', () => {
    const target = { x: 0, y: 0, w: 500, h: 300 };
    const besideTitle = fitFrame(target, zone, 700);
    expect(besideTitle.originX).toBeCloseTo(700, 5);
    expect(besideTitle.scale).toBeCloseTo(420 / 500, 5);
    const capped = fitFrame(target, zone, 1000);
    expect(capped.originX).toBeCloseTo(620 + 200, 5);
  });

  it('is limited by the height for tall artwork', () => {
    const f = fitFrame({ x: 0, y: 0, w: 300, h: zone.h * 2 }, zone, zone.x);
    expect(f.scale).toBeCloseTo(0.5, 5);
    expect(f.originY).toBeCloseTo(zone.y, 5);
  });
});

describe('placeArtwork', () => {
  const placed = placeArtwork(base, yayConfig, { svg: SAMPLE_SVG, concept: '  Thẻ thanh toán \n màu trắng ', mark: { asset: 'woo-1', x: 40, y: 20, width: 90 } }, m);

  it('produces a valid document with sanitized artwork behind the text', () => {
    expect(() => BannerDoc.parse(placed)).not.toThrow();
    expect(placed.elements.map((e) => e.role)).toEqual(['illustration', 'mark', 'logo', 'title', 'badge']);
    const el = art(placed);
    expect(el.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="')).toBe(true);
    expect(el.svg).not.toContain("'");
    expect(el.concept).toBe('Thẻ thanh toán màu trắng');
  });

  it('fits the artwork and the mark into the illustration area, clear of the title', () => {
    const el = art(placed);
    const mark = placed.elements.find((e) => e.role === 'mark')!;
    const frame = frameOf(el)!;
    // The solid shapes of the sample span x 24..400 and the mark starts at x 40, on a 480-unit board.
    const solidLeft = frame.originX + 24 * frame.scale;
    const solidRight = frame.originX + 400 * frame.scale;
    expect(solidRight).toBeCloseTo(1120, 0);
    expect(solidLeft).toBeGreaterThanOrEqual(titleInkRight(placed, m)! + 27);
    // The element box covers the soft shadow too, which may spill a little over the area.
    expect(el.y).toBeGreaterThan(zone.y - 30);
    expect(el.y + el.h).toBeLessThan(zone.y + zone.h + 30);
    expect(mark.type === 'image' && mark.assetKey).toBe('woo-1');
    expect(mark.x).toBeCloseTo(frame.originX + 40 * frame.scale, 1);
    if (mark.type === 'image') expect(mark.w / mark.h).toBeCloseTo(1, 2);
  });

  it('replaces the previous illustration and mark in place', () => {
    const next = placeArtwork(placed, yayConfig, { svg: SAMPLE_SVG.replace('#ffc233', '#00c2a8'), concept: 'Bản khác', mark: { asset: 'woo-2', x: 300, y: 10, width: 60 } }, m);
    expect(next.elements.filter((e) => e.role === 'illustration')).toHaveLength(1);
    expect(next.elements.filter((e) => e.role === 'mark')).toHaveLength(1);
    expect(art(next).id).toBe(art(placed).id);
    expect(art(next).svg).toContain('#00c2a8');
    expect(next.elements.map((e) => e.role)).toEqual(['illustration', 'mark', 'logo', 'title', 'badge']);
  });

  it('removes the mark when asked and leaves it alone otherwise', () => {
    const without = placeArtwork(placed, yayConfig, { svg: SAMPLE_SVG, concept: '', mark: { asset: 'none', x: 0, y: 0, width: 0 } }, m);
    expect(without.elements.some((e) => e.role === 'mark')).toBe(false);
    const untouched = placeArtwork(placed, yayConfig, { svg: SAMPLE_SVG, concept: '' }, m, { keepFrame: true });
    expect(untouched.elements.find((e) => e.role === 'mark')).toEqual(placed.elements.find((e) => e.role === 'mark'));
  });

  it('keeps a moved illustration where the user put it when revising', () => {
    const moved: BannerDoc = { ...placed, elements: placed.elements.map((e) => (e.role === 'illustration' && e.type === 'svg' ? { ...e, x: e.x - 60, y: e.y + 25, w: e.w * 0.8, h: e.h * 0.8 } : e)) };
    const before = frameOf(art(moved))!;
    const revised = placeArtwork(moved, yayConfig, { svg: SAMPLE_SVG.replace("r='36'", "r='20'"), concept: 'Xu nhỏ hơn' }, m, { keepFrame: true });
    const after = frameOf(art(revised))!;
    expect(after.scale).toBeCloseTo(before.scale, 3);
    expect(after.originX).toBeCloseTo(before.originX, 1);
    expect(after.originY).toBeCloseTo(before.originY, 1);
  });

  it('refuses artwork that paints nothing or is not SVG', () => {
    expect(() => placeArtwork(base, yayConfig, { svg: "<svg viewBox='0 0 10 10'><rect width='5' height='5' fill='none'/></svg>", concept: '' }, m)).toThrow(SvgError);
    expect(() => placeArtwork(base, yayConfig, { svg: 'a drawing of a shop', concept: '' }, m)).toThrow(SvgError);
  });
});

describe('centreTitle', () => {
  /** Space between the logo and the top of the title's capitals, and between the last baseline and the badge. */
  const gaps = (doc: BannerDoc) => {
    const title = doc.elements.find((e) => e.role === 'title')!;
    const logo = doc.elements.find((e) => e.role === 'logo')!;
    const badge = doc.elements.find((e) => e.role === 'badge')!;
    if (title.type !== 'text' || logo.type !== 'image') throw new Error('unexpected template');
    const layout = layoutText(title, m);
    const capTop = title.y + layout.baseline - 0.7 * title.fontSize;
    const lastBaseline = title.y + layout.baseline + (layout.lines.length - 1) * layout.lineHeight;
    return { above: capTop - (logo.y + logo.h), below: badge.y - lastBaseline };
  };
  const withTitle = (text: string): BannerDoc => ({ ...base, elements: base.elements.map((e) => (e.role === 'title' && e.type === 'text' ? { ...e, text } : e)) });

  it.each([['two lines', 'Best WooCommerce\nLottery Plugins'], ['three lines', 'How to Migrate\nfrom Shopify to\nWooCommerce'], ['one line', 'Short Title']])('leaves the same gap above and below a title of %s', (_n, text) => {
    const { above, below } = gaps(centreTitle(withTitle(text), m));
    expect(above).toBeGreaterThan(20);
    expect(Math.abs(above - below)).toBeLessThan(0.02);
  });

  it('is where the template has its two-line title', () => {
    for (const config of [yayConfig, ninjaTeamConfig()]) {
      const title = (doc: BannerDoc) => doc.elements.find((e) => e.role === 'title')!;
      expect(title(centreTitle(config.template, m)).y).toBeCloseTo(title(config.template).y, 1);
    }
  });

  it('leaves a title alone that has no logo above it or does not fit', () => {
    const noLogo = { ...base, elements: base.elements.filter((e) => e.role !== 'logo') };
    expect(centreTitle(noLogo, m)).toBe(noLogo);
    const tall = withTitle('One\nTwo\nThree\nFour\nFive\nSix');
    expect(centreTitle(tall, m)).toBe(tall);
  });
});

describe('composeVariant', () => {
  it('centres new wording between the logo and the badge, and leaves kept wording where the user put it', () => {
    const moved = { ...base, elements: base.elements.map((e) => (e.role === 'title' ? { ...e, y: 250 } : e)) };
    const kept = composeVariant(moved, yayConfig, { art: { svg: SAMPLE_SVG, concept: 'x' } }, m);
    expect(kept.elements.find((e) => e.role === 'title')!.y).toBe(250);
    const fresh = composeVariant(moved, yayConfig, { titleLines: ['How to Migrate', 'from Shopify to', 'WooCommerce'], art: { svg: SAMPLE_SVG, concept: 'x' } }, m);
    expect(fresh.elements.find((e) => e.role === 'title')!.y).toBeCloseTo(270.73, 1);
  });

  it('fills in the title, the badge and the artwork', () => {
    const doc = composeVariant(base, yayConfig, { titleLines: ['Add Custom Fees to', 'WooCommerce', 'Payment Gateways'], category: 'TUTORIALS', art: { svg: SAMPLE_SVG, concept: 'x' } }, m);
    expect(() => BannerDoc.parse(doc)).not.toThrow();
    const title = doc.elements.find((e) => e.role === 'title')!;
    const badge = doc.elements.find((e) => e.role === 'badge')!;
    expect(title.type === 'text' && title.text).toBe('Add Custom Fees to\nWooCommerce\nPayment Gateways');
    expect(title.type === 'text' && [title.x, title.fontSize]).toEqual([80, 53]);
    expect(badge.type === 'badge' && badge.text).toBe('TUTORIALS');
    expect(doc.background).toBe('#0769fc');
    // No mark was asked for, so a generated variant has none.
    expect(doc.elements.some((e) => e.role === 'mark')).toBe(false);
  });

  it('starts a new title from the template size, not from an earlier shrunken one', () => {
    const shrunk: BannerDoc = { ...base, elements: base.elements.map((e) => (e.type === 'text' ? { ...e, fontSize: 40 } : e)) };
    const doc = composeVariant(shrunk, yayConfig, { titleLines: ['Best WooCommerce', 'Lottery Plugins'], art: { svg: SAMPLE_SVG, concept: '' } }, m);
    const title = doc.elements.find((e) => e.role === 'title')!;
    expect(title.type === 'text' && title.fontSize).toBe(53);
  });

  it('keeps the wording when only the artwork changes', () => {
    const doc = composeVariant(base, yayConfig, { art: { svg: SAMPLE_SVG, concept: '' } }, m);
    expect(doc.elements.find((e) => e.role === 'title')).toEqual(base.elements.find((e) => e.role === 'title'));
    expect(doc.elements.find((e) => e.role === 'badge')).toEqual(base.elements.find((e) => e.role === 'badge'));
  });
});
