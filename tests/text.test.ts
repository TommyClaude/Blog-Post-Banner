import { describe, expect, it } from 'vitest';
import { applyPalette, matchPalette, normalizeHex, replaceSvgColor, svgColors } from '../shared/doc';
import type { TextElement } from '../shared/schema';
import { balanceText, elementBox, layoutBadge, layoutText, wrapText, type FontSpec } from '../shared/text';
import { fitTitle } from '../server/src/ai/compose';
import { serverMeasurer as m } from '../server/src/render';
import { yayConfig } from './helpers/style';

const font: FontSpec = { family: 'Poppins', weight: 600, size: 53, letterSpacing: 0 };
const title = yayConfig.template.elements.find((e): e is TextElement => e.type === 'text' && e.role === 'title')!;

describe('text layout', () => {
  it('wraps at the given width and keeps explicit line breaks', () => {
    const lines = wrapText('Ways to Enhance WooCommerce Reports & Analytics', 580, font, m);
    // The same breaks as the sample banner with this title.
    expect(lines.map((l) => l.text)).toEqual(['Ways to Enhance', 'WooCommerce', 'Reports & Analytics']);
    for (const l of lines) expect(l.width).toBeLessThanOrEqual(580);
    expect(wrapText('One\n\nTwo', 580, font, m).map((l) => l.text)).toEqual(['One', '', 'Two']);
  });

  it('breaks a word that is wider than the line', () => {
    const lines = wrapText('Supercalifragilisticexpialidocious', 300, font, m);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(l.width).toBeLessThanOrEqual(300);
    expect(lines.map((l) => l.text).join('')).toBe('Supercalifragilisticexpialidocious');
  });

  it('balances lines without adding any', () => {
    const text = 'Create Product Bundles for Your WooCommerce Store';
    const greedy = wrapText(text, 580, font, m);
    const balanced = balanceText(text, 580, font, m);
    expect(balanced).toHaveLength(greedy.length);
    const widths = (ls: typeof greedy) => ls.map((l) => l.width);
    expect(Math.max(...widths(balanced))).toBeLessThanOrEqual(Math.max(...widths(greedy)));
    expect(balanced.map((l) => l.text).join(' ')).toBe(text);
  });

  it('applies letter spacing to every character', () => {
    const plain = m.width('TOP PICKS', { ...font, size: 27 });
    const tight = m.width('TOP PICKS', { ...font, size: 27, letterSpacing: -0.75 });
    expect(tight).toBeCloseTo(plain - 0.75 * 9, 3);
  });

  it('sizes text and badge elements from their content', () => {
    const layout = layoutText({ ...title, text: 'WooCommerce\nSecurity Plugins' }, m);
    expect(layout.lineHeight).toBeCloseTo(63.6, 5);
    expect(layout.height).toBeCloseTo(127.2, 5);
    // At the samples' position the first baseline sits at y = 331.
    expect(280.65 + layout.baseline).toBeCloseTo(331, 0);
    const badge = yayConfig.template.elements.find((e) => e.type === 'badge')!;
    const box = elementBox(badge, m);
    expect(box.h).toBeCloseTo(52.25, 2);
    // The badge ends on the bottom padding; in the samples it sits 6.25 px lower, with its label's baseline at y = 563.5.
    expect(box.y + box.h).toBeCloseTo(628 - 53, 2);
    if (badge.type === 'badge') expect(badge.y + 6.25 + layoutBadge(badge, m).baseline).toBeCloseTo(563.5, 0);
  });
});

describe('fitTitle', () => {
  const limits = yayConfig.title;

  it('keeps the lines it is given when they fit', () => {
    const out = fitTitle(title, ['Best WooCommerce', 'Lottery Plugins'], limits, m);
    expect(out.text).toBe('Best WooCommerce\nLottery Plugins');
    expect(out.fontSize).toBe(53);
  });

  it('re-wraps lines that are too wide', () => {
    const out = fitTitle(title, ['How to Add Custom Fees to WooCommerce', 'Payment Gateways'], limits, m);
    const lines = out.text.split('\n');
    expect(lines.length).toBeLessThanOrEqual(3);
    for (const line of lines) expect(m.width(line, { ...font, size: out.fontSize })).toBeLessThanOrEqual(580);
    expect(lines.join(' ')).toBe('How to Add Custom Fees to WooCommerce Payment Gateways');
  });

  it('shrinks the type only as far as needed, and never below 72%', () => {
    const long = fitTitle(title, ['The Complete Guide to WooCommerce Subscription Product Bundles'], limits, m);
    expect(long.fontSize).toBeLessThan(53);
    expect(long.fontSize).toBeGreaterThanOrEqual(53 * 0.72);
    expect(long.text.split('\n').length).toBeLessThanOrEqual(3);
    for (const line of long.text.split('\n')) expect(m.width(line, { ...font, size: long.fontSize })).toBeLessThanOrEqual(580);

    const endless = fitTitle(title, [Array.from({ length: 40 }, () => 'WooCommerce').join(' ')], limits, m);
    expect(endless.fontSize).toBeGreaterThanOrEqual(53 * 0.72);
  });

  it('measures upper-cased titles as they are painted', () => {
    const out = fitTitle({ ...title, uppercase: true }, ['woocommerce product', 'bundles'], limits, m);
    for (const line of out.text.split('\n')) expect(m.width(line.toUpperCase(), { ...font, size: out.fontSize })).toBeLessThanOrEqual(580);
    expect(out.text).toBe(out.text.toLowerCase());
  });

  it('ignores an empty answer', () => {
    expect(fitTitle(title, ['', '  '], limits, m)).toBe(title);
  });
});

describe('document helpers', () => {
  it('recolours a document from a palette and recognises the palette again', () => {
    const doc = applyPalette(yayConfig.template, yayConfig.palettes[5]);
    expect(doc.background).toBe('#0769fc');
    const badge = doc.elements.find((e) => e.type === 'badge')!;
    expect(badge.type === 'badge' && [badge.fill, badge.color]).toEqual(['#ebeeff', '#0769fc']);
    expect(matchPalette(doc, yayConfig.palettes)).toBe(5);
    expect(matchPalette({ ...doc, background: '#123456' }, yayConfig.palettes)).toBe(-1);
  });

  it('normalises typed colours', () => {
    expect(normalizeHex('FFF')).toBe('#ffffff');
    expect(normalizeHex(' #0769FC ')).toBe('#0769fc');
    expect(normalizeHex('rgb(7, 105, 252)')).toBe('#0769fc');
    expect(normalizeHex('blue-ish')).toBeNull();
  });

  it('lists and replaces the colours of an illustration', () => {
    const svg = '<svg><rect fill="#FFFFFF"/><rect fill="#ffffff"/><circle fill="#ffc233"/></svg>';
    expect(svgColors(svg)).toEqual(['#ffffff', '#ffc233']);
    expect(replaceSvgColor(svg, '#ffffff', '#101010')).toBe('<svg><rect fill="#101010"/><rect fill="#101010"/><circle fill="#ffc233"/></svg>');
  });
});
