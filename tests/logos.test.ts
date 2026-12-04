// Plugin icons (rounded corners, colours), cut-out edges, light backgrounds and logos beside a picture.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { alphaOf, applyPalette, contrastRatio, DARK_TITLE, paletteForBackground, readableBackground, readableOn, readsOn, shownOn, withAlpha, withPlate } from '../shared/doc';
import { placePicture } from '../server/src/ai/artworks';
import { cleanImage } from '../server/src/ai/images';
import { layoutText } from '../shared/text';
import { serverMeasurer } from '../server/src/render';
import { yayConfig } from './helpers/style';
import { productNamesIn, roundIcon } from '../server/src/brands';

async function pixel(png: Buffer, x: number, y: number) {
  const image = await loadImage(png);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  return [...ctx.getImageData(x, y, 1, 1).data];
}

describe('plugin icons', () => {
  it('rounds the corners of a square icon and leaves a round one as it is', async () => {
    const square = createCanvas(200, 200);
    const s = square.getContext('2d');
    s.fillStyle = '#ffcb0a';
    s.fillRect(0, 0, 200, 200);
    const rounded = await roundIcon(square.toBuffer('image/png'));
    expect((await pixel(rounded, 2, 2))[3]).toBe(0);
    expect((await pixel(rounded, 100, 100))[3]).toBe(255);

    const round = createCanvas(200, 200);
    const r = round.getContext('2d');
    r.fillStyle = '#3d80fd';
    r.beginPath();
    r.arc(100, 100, 100, 0, Math.PI * 2);
    r.fill();
    const png = round.toBuffer('image/png');
    expect(await roundIcon(png)).toBe(png);
  });

  it('finds product names written in camel case in a title', () => {
    expect(productNamesIn('How to Customize WooCommerce Emails with YayMail')).toEqual(['WooCommerce', 'YayMail']);
    expect(productNamesIn('The Best Email Plugins')).toEqual([]);
  });
});

describe('cut-out pictures', () => {
  it('leaves no fringe of the old background along the edge', async () => {
    // A dark square on a pale background, with a soft blended rim between them.
    const canvas = createCanvas(120, 120);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f4f1ea';
    ctx.fillRect(0, 0, 120, 120);
    ctx.fillStyle = '#c9c4b8';
    ctx.fillRect(38, 38, 44, 44);
    ctx.fillStyle = '#20307a';
    ctx.fillRect(40, 40, 40, 40);
    const clean = await cleanImage(canvas.toBuffer('image/png'));
    const image = await loadImage(clean.png);
    const out = createCanvas(image.width, image.height);
    const o = out.getContext('2d');
    o.drawImage(image, 0, 0);
    const px = o.getImageData(0, 0, image.width, image.height).data;
    // Every pixel left visible is either the artwork or, on the rim, mostly transparent: none is a solid pale pixel.
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] > 200) expect(px[i] + px[i + 1] + px[i + 2]).toBeLessThan(400);
    }
  });
});

describe('light backgrounds', () => {
  it('keeps a bright yellow and gives it a dark title', () => {
    expect(readableBackground('#ffcb0a', '#ffffff')).toBe('#ffcb0a');
    const palette = paletteForBackground('#ffcb0a', [], '#ffffff');
    expect(palette.title).toBe(DARK_TITLE);
    expect(contrastRatio(palette.background, palette.title)).toBeGreaterThanOrEqual(4.5);
    // A deeper gold keeps the white title.
    expect(paletteForBackground('#d08c00', [], '#ffffff').title).toBe('#ffffff');
  });
});

describe('logos beside a picture', () => {
  it('keeps two logos side by side when a picture replaces the artwork', () => {
    const doc = {
      ...yayConfig.template,
      elements: [
        ...yayConfig.template.elements,
        { id: 'illustration', type: 'image' as const, role: 'illustration' as const, name: 'Art', x: 640, y: 110, w: 460, h: 400, src: '/api/files/a' },
        { id: 'm1', type: 'image' as const, role: 'mark' as const, name: 'Woo', x: 620, y: 100, w: 120, h: 70, src: '/api/files/w' },
        { id: 'm2', type: 'image' as const, role: 'mark' as const, name: 'YayMail', x: 760, y: 100, w: 80, h: 80, src: '/api/files/y' },
      ],
    };
    const placed = placePicture(doc, yayConfig, { fileId: 'p', width: 1024, height: 1024, provider: 'openai' }, serverMeasurer);
    const [a, b] = placed.elements.filter((e) => e.role === 'mark') as Array<{ x: number; y: number; w: number; h: number }>;
    const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    expect(overlapX).toBeLessThanOrEqual(0);
  });

  it('puts logos on a white plate on a picture, and swaps a white logo for its coloured version', () => {
    const doc = {
      ...yayConfig.template,
      elements: [
        ...yayConfig.template.elements,
        { id: 'illustration', type: 'image' as const, role: 'illustration' as const, name: 'Art', x: 640, y: 110, w: 460, h: 400, src: '/api/files/a' },
        { id: 'm1', type: 'image' as const, role: 'mark' as const, name: 'Woo', x: 620, y: 100, w: 160, h: 41.56, src: '/api/files/yc-woo-3-white', assetKey: 'woo-3-white' },
      ],
    };
    const placed = placePicture(doc, yayConfig, { fileId: 'p', width: 1024, height: 1024, provider: 'gemini' }, serverMeasurer);
    const mark = placed.elements.find((e) => e.role === 'mark')!;
    expect(mark).toMatchObject({ assetKey: 'woo-3', src: '/api/files/yc-woo-3', plate: { fill: '#ffffff' } });
  });
});

describe('logos and the title', () => {
  it('keeps a logo and its plate clear of the title', () => {
    const base = applyPalette(yayConfig.template, yayConfig.palettes[0]);
    const doc = {
      ...base,
      elements: [
        ...base.elements.map((e) => (e.role === 'title' && e.type === 'text' ? { ...e, text: 'WooCommerce Sale\nBadges & Custom\nProduct Labels' } : e)),
        { id: 'illustration', type: 'image' as const, role: 'illustration' as const, name: 'Art', x: 640, y: 110, w: 460, h: 400, src: '/api/files/a' },
        // Placed by the earlier artwork right where the long first line of the title ends.
        { id: 'm1', type: 'image' as const, role: 'mark' as const, name: 'Woo', x: 560, y: 280, w: 120, h: 31, src: '/api/files/yc-woo-3', assetKey: 'woo-3' },
      ],
    };
    const placed = placePicture(doc, yayConfig, { fileId: 'p', width: 1024, height: 1024, provider: 'openai' }, serverMeasurer);
    const title = placed.elements.find((e) => e.role === 'title')!;
    const mark = placed.elements.find((e) => e.role === 'mark')!;
    if (title.type !== 'text' || mark.type !== 'image') throw new Error('missing');
    const inkRight = title.x + layoutText(title, serverMeasurer).lines.reduce((w, l) => Math.max(w, l.width), 0);
    expect(mark.x).toBeGreaterThan(inkRight);
  });
});

describe('plates behind pictures', () => {
  it('grows the box around the picture and shrinks it back', () => {
    const logo: Parameters<typeof withPlate>[0] = { x: 100, y: 50, w: 160, h: 42 };
    const on = withPlate(logo, true);
    expect(on.plate).toMatchObject({ fill: '#ffffff', padding: 12 });
    expect(on).toMatchObject({ x: 88, y: 38, w: 184, h: 66 });
    expect(withPlate(on, false)).toEqual(logo);
    expect(withPlate(on, true, '#000000').plate!.fill).toBe('#000000');
  });
});

describe('badge labels', () => {
  it('take the background colour, deepened only where it would not read on the box', () => {
    // Light grey on a paler grey box would barely show: it turns a deeper grey of the same tint.
    const grey = paletteForBackground('#e3e7ee', [], '#ffffff');
    expect(grey.badgeText).not.toBe('#e3e7ee');
    expect(readsOn(grey.badgeText, grey.badgeFill)).toBe(true);
    // A brand yellow on its white badge reads by its colour alone: the label stays the banner's yellow.
    const yellow = paletteForBackground('#ffcb0a', [], '#ffffff');
    expect(yellow.badgeFill).toBe('#ffffff');
    expect(yellow.badgeText).toBe('#ffcb0a');
    // Saturated colours on their pale tint keep their colour too.
    for (const bg of ['#02c5d3', '#fd915c', '#7f54b3']) expect(paletteForBackground(bg, [], '#ffffff').badgeText).toBe(bg);
    expect(readsOn('#e3e7ee', '#fcfdfd')).toBe(false);
  });

  it('keep a see-through box see-through through a palette change, and readable', () => {
    expect(withAlpha('#ffffff', 0.5)).toBe('#ffffff80');
    expect(alphaOf('#ffffff80')).toBeCloseTo(0.5, 2);
    expect(withAlpha('#ffffff80', 1)).toBe('#ffffff');
    const doc = applyPalette(yayConfig.template, yayConfig.palettes[0]);
    const badge = doc.elements.find((e) => e.role === 'badge')!;
    if (badge.type !== 'badge') throw new Error('no badge');
    const faded = { ...doc, elements: doc.elements.map((e) => (e.id === badge.id ? { ...badge, fill: withAlpha(badge.fill, 0.2) } : e)) };
    const next = applyPalette(faded, paletteForBackground('#e3e7ee', [], '#ffffff'));
    const after = next.elements.find((e) => e.role === 'badge')!;
    if (after.type !== 'badge') throw new Error('no badge');
    expect(alphaOf(after.fill)).toBeCloseTo(0.2, 2);
    expect(readsOn(after.color, shownOn(after.fill, next.background))).toBe(true);
  });
});
