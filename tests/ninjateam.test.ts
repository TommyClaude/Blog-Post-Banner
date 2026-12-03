// The built-in NinjaTeam style: its template must reproduce the text layer of
// the sample banners, and its colours follow the style's own pairing (a pale
// background, a dark title, and one deep accent for the rule and the label).
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BannerDetailDto, GenerateEvent, StyleDto } from '../shared/api';
import { accentOf, applyPalette, cloneDoc, contrastRatio, paletteForBackground } from '../shared/doc';
import { StyleConfig } from '../shared/schema';
import { renderDocToPng, type FileSource } from '../server/src/render';
import { upgradeBuiltInStyles } from '../server/src/seed';
import { NINJA_ASSETS, NINJA_REFERENCES, NINJA_SAMPLE_LAYOUT as AT, ninjaTeamConfig } from '../server/src/seed/ninjateam';
import { Session, startTestApp, type TestApp } from './helpers/app';
import { startMockAnthropic, type MockAnthropic } from './helpers/mock-anthropic';
import { SAMPLE_SVG } from './helpers/style';

const DIR = path.resolve('server/seed/ninjateam');
const config = ninjaTeamConfig();
const files: FileSource = {
  read(id) {
    const file = [...NINJA_ASSETS, ...NINJA_REFERENCES].find((f) => f.id === id);
    return file ? { data: fs.readFileSync(path.join(DIR, file.path)), mime: 'image/png' } : null;
  },
};

/**
 * Wording of the two samples whose title is set at 50 px, the size the template uses.
 * The samples are not uniform: the first and the third use about 54 px, the fourth about 48.5 px.
 */
const SAMPLES: Array<[number, string, string]> = [
  [2, 'How to Edit\nWooCommerce\nProduct Page', 'REVIEWS'],
  [5, 'How to Bulk Edit\nin WooCommerce', 'TUTORIALS'],
];

async function pixels(png: Buffer): Promise<Uint8ClampedArray> {
  const image = await loadImage(png);
  const canvas = createCanvas(1200, 628);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, 1200, 628);
  return ctx.getImageData(0, 0, 1200, 628).data;
}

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

describe('NinjaTeam style', () => {
  it('is a valid style definition', () => {
    expect(() => StyleConfig.parse(config)).not.toThrow();
    expect(config.palettes).toHaveLength(10);
    expect(config.references).toHaveLength(5);
    expect(config.assets.filter((a) => a.kind === 'logo').map((a) => a.key)).toEqual(['ninja-icon', 'ninja-logo']);
    for (const asset of config.assets.filter((a) => a.kind === 'logo')) expect(files.read(asset.fileId), asset.key).not.toBeNull();
    // Every palette: a pale background the dark title reads on, and an accent that reads on it too.
    for (const p of config.palettes) {
      expect(p.badgeFill, p.name).toBe(p.background);
      expect(contrastRatio(p.background, p.title), p.name).toBeGreaterThan(7);
      expect(contrastRatio(p.background, p.badgeText), p.name).toBeGreaterThan(2);
    }
  });

  it.each(SAMPLES)('reproduces the text layer of sample %i', async (n, title, label) => {
    let doc = applyPalette(cloneDoc(config.template), config.palettes[n - 1]);
    // The template lines everything up on the left padding; the samples indent the icon, so each element goes where its sample has it.
    doc = {
      ...doc,
      elements: doc.elements.map((e) =>
        e.type === 'text' && e.role === 'title' ? { ...e, ...AT.title, text: title } : e.type === 'badge' && e.role === 'badge' ? { ...e, ...AT.badge, text: label } : e.role === 'logo' ? { ...e, ...AT.logo } : e.role === 'accent' ? { ...e, ...AT.rule } : e,
      ),
    };
    const ours = await pixels(await renderDocToPng(doc, files, 1));
    const sample = await pixels(files.read(`nt-ref-0${n}`)!.data);
    // Left column, clear of the artwork: logo, title, rule and label.
    expect(mismatch(ours, sample, [60, 60, 240, 200]), 'logo').toBeLessThan(0.03);
    // The samples' glyphs are a pixel taller than ours at the same width, which shows on every edge.
    expect(mismatch(ours, sample, [60, 250, 560, 470]), 'title').toBeLessThan(0.06);
    expect(mismatch(ours, sample, [60, 500, 400, 570]), 'rule and label').toBeLessThan(0.04);
  });

  it('lines the template up on the padding box', () => {
    const { padding, width, height, template, illustration } = config;
    const at = (id: string) => template.elements.find((e) => e.id === id)!;
    expect(at('logo')).toMatchObject({ x: padding.left, y: padding.top });
    expect(at('rule').x).toBe(padding.left);
    expect(illustration).toEqual({ x: 616, y: padding.top, w: width - padding.right - 616, h: height - 2 * padding.top });
    expect(illustration.y + illustration.h / 2).toBe(height / 2);
  });

  it('recolours the rule with the label and builds a palette for a new pastel', () => {
    const pink = applyPalette(config.template, config.palettes[1]);
    expect(pink.background).toBe('#ffc5f3');
    expect(pink.elements.find((e) => e.role === 'accent')).toMatchObject({ fill: '#92003b' });
    expect(pink.elements.find((e) => e.role === 'badge')).toMatchObject({ fill: '#ffc5f3', color: '#92003b' });

    const made = paletteForBackground('#e9ddf7', config.palettes, '#2f3450');
    expect(made).toMatchObject({ background: '#e9ddf7', title: '#2f3450', badgeFill: '#e9ddf7', badgeText: accentOf('#e9ddf7') });
    expect(contrastRatio(made.background, made.badgeText)).toBeGreaterThan(4);
    // The accent keeps the hue: a lavender background gives a violet, not a grey.
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(made.badgeText.slice(i, i + 2), 16));
    expect(b).toBeGreaterThan(r);
    expect(r).toBeGreaterThan(g);
    expect(accentOf('#eeeeee')).toBe('#3b4a6b');
  });
});

describe('NinjaTeam style in the app', () => {
  let mock: MockAnthropic;
  let app: TestApp;
  let user: Session;

  beforeAll(async () => {
    mock = await startMockAnthropic();
    app = await startTestApp({ anthropicUrl: mock.url });
    user = new Session(app.url);
    await user.login();
  });

  afterAll(async () => {
    await app.close();
    await mock.close();
  });

  it('is added once, with its files', async () => {
    const { styles } = (await user.json<{ styles: StyleDto[] }>('GET', '/api/styles')).data;
    const ninja = styles.find((s) => s.name === 'NinjaTeam')!;
    expect(ninja.config.assets.map((a) => a.key)).toEqual(['ninja-icon', 'ninja-logo', 'woo-3', 'woo-1', 'woo-2']);
    for (const file of [...ninja.config.assets, ...ninja.config.references]) expect((await user.request('GET', `/api/files/${file.fileId}`)).status, file.fileId).toBe(200);
    const { db, settings, files: store, config: appConfig } = app.deps;
    upgradeBuiltInStyles(db, settings, store, appConfig);
    expect(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM styles WHERE name = 'NinjaTeam'`)!.n).toBe(1);
  });

  it('generates a banner in the pastel the model picks, with rule and label in one accent', async () => {
    const { styles } = (await user.json<{ styles: StyleDto[] }>('GET', '/api/styles')).data;
    const ninja = styles.find((s) => s.name === 'NinjaTeam')!;
    const banner = (await user.json<{ banner: BannerDetailDto }>('POST', '/api/banners', { styleId: ninja.id })).data.banner;
    expect(banner.variants[0].doc.elements.map((e) => e.role)).toEqual(['logo', 'title', 'accent', 'badge']);
    mock.reply({
      blocks: [{
        type: 'text',
        text: JSON.stringify({
          title_lines: ['How to Bulk Edit', 'in WooCommerce'], category: 'TUTORIALS',
          content_colours: [{ hex: '#e9ddf7', name: 'WooCommerce lavender' }], background: '#e9ddf7',
          concept: 'Bảng sản phẩm với nút sửa hàng loạt', mark: { asset: 'woo-3', x: 60, y: 0, width: 150 }, svg: SAMPLE_SVG,
        }),
      }],
    });
    const { events } = await user.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: `How to Bulk Edit in WooCommerce\n\n${'Editing products one by one takes hours. '.repeat(20)}` });
    const event = events.find((e) => e.type === 'variant');
    if (event?.type !== 'variant') throw new Error(`no variant: ${JSON.stringify(events.at(-1))}`);
    const doc = event.variant.doc;
    const accent = accentOf('#e9ddf7');
    expect(doc.background).toBe('#e9ddf7');
    expect(doc.elements.find((e) => e.role === 'title')).toMatchObject({ color: '#2f3450', text: 'How to Bulk Edit\nin WooCommerce' });
    expect(doc.elements.find((e) => e.role === 'accent')).toMatchObject({ fill: accent });
    expect(doc.elements.find((e) => e.role === 'badge')).toMatchObject({ fill: '#e9ddf7', color: accent, text: 'TUTORIALS' });
    expect(doc.elements.find((e) => e.role === 'mark')).toMatchObject({ assetKey: 'woo-3' });
    // The model is told about the style's pastel palettes, its marks and the rule.
    const text = (mock.requests[0].body.messages[0].content as any[]).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    expect(text).toContain('# Style: NinjaTeam');
    expect(text).toContain('Accent (shape, takes the colour of the badge label)');
    expect(text).toContain('badge fill #c7feff, badge text #006e75');
    expect((mock.requests[0].body.messages[0].content as any[]).filter((b) => b.type === 'image')).toHaveLength(5);
    expect(mock.requests[0].body.output_config.format.schema.properties.marks.items.properties.asset.enum).toEqual(['woo-3', 'woo-1', 'woo-2', 'other_brand']);
  });
});
