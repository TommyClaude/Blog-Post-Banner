// What an administrator sets up for the AI providers, the colours taken from an
// article's subject, and illustration candidates from several providers.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AiSettingsDto, AppInfoDto, ArtworkEvent, BannerDetailDto, GenerateEvent } from '../shared/api';
import { contrastRatio, paletteForBackground, readableBackground } from '../shared/doc';
import type { BannerDoc } from '../shared/schema';
import { cleanImage } from '../server/src/ai/images';
import { MIGRATIONS, openDb } from '../server/src/db';
import { backfillCosts, upgradeBuiltInStyles } from '../server/src/seed';
import { getStyle, updateStyle } from '../server/src/store';
import { Session, startTestApp, type TestApp } from './helpers/app';
import { startMockAnthropic, type MockAnthropic, type MockBlock } from './helpers/mock-anthropic';
import { samplePicture, startMockImages, type MockImages } from './helpers/mock-images';
import { SAMPLE_SVG } from './helpers/style';

let mock: MockAnthropic;
let images: MockImages;
let app: TestApp;
let admin: Session;

const ARTICLE = `How to Migrate from Shopify to WooCommerce\n\n${'Moving a store from Shopify to WooCommerce means exporting products, customers and orders. '.repeat(12)}`;

const answer = (over: Record<string, unknown> = {}): MockBlock => ({
  type: 'text',
  text: JSON.stringify({
    title_lines: ['How to Migrate', 'from Shopify to', 'WooCommerce'],
    category: 'TUTORIALS',
    content_colours: [{ hex: '#7F54B3', name: 'WooCommerce purple' }, { hex: '#96bf48', name: 'Shopify green' }],
    background: '#7f54b3',
    concept: 'Cửa hàng chuyển từ Shopify sang WooCommerce',
    mark: { asset: 'woo-1', x: 40, y: 20, width: 90 },
    svg: SAMPLE_SVG,
    ...over,
  }),
});

const newBanner = async () => (await admin.json<{ banner: BannerDetailDto }>('POST', '/api/banners', { styleId: 1 })).data.banner;
const reload = async (id: number) => (await admin.json<{ banner: BannerDetailDto }>('GET', `/api/banners/${id}`)).data.banner;
const settings = async () => (await admin.json<AiSettingsDto>('GET', '/api/admin/ai')).data;
const provider = (s: AiSettingsDto, id: string) => s.providers.find((p) => p.id === id)!;
const variantOf = (events: GenerateEvent[]) => {
  const event = events.find((e) => e.type === 'variant');
  if (event?.type !== 'variant') throw new Error('no variant');
  return event;
};

async function pixels(data: Buffer) {
  const image = await loadImage(data);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  return { width: image.width, height: image.height, data: ctx.getImageData(0, 0, image.width, image.height).data };
}

beforeAll(async () => {
  mock = await startMockAnthropic();
  images = await startMockImages();
  process.env.OPENAI_BASE_URL = images.openAiUrl;
  process.env.GEMINI_BASE_URL = images.geminiUrl;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  // The app starts with no key at all: everything is set up through the settings page.
  app = await startTestApp({ anthropicUrl: mock.url, anthropicKey: null, env: { AI_HOURLY_LIMIT: '1000' } });
  admin = new Session(app.url);
  await admin.login();
});

afterAll(async () => {
  await app.close();
  await mock.close();
  await images.close();
});

beforeEach(() => {
  mock.requests.length = 0;
  images.requests.length = 0;
});

describe('AI settings', () => {
  it('starts without keys and keeps the AI features off', async () => {
    const info = (await admin.json<AppInfoDto>('GET', '/api/info')).data;
    expect(info.aiConfigured).toBe(false);
    expect(info.artProviders.map((p) => [p.id, p.kind, p.configured])).toEqual([['anthropic', 'svg', false], ['openai', 'image', false], ['gemini', 'image', false]]);
    const s = await settings();
    expect(s.providers.map((p) => p.keySource)).toEqual([null, null, null]);
    expect(provider(s, 'openai')).toMatchObject({ model: 'gpt-image-2.6-flare', priceIn: 5, priceOut: 30, customPrice: false, budgetUsd: 100, defaultBudgetUsd: 100, customBudget: false });
    expect(s.providers.map((p) => p.budgetUsd)).toEqual([200, 100, 100]);
    expect(provider(s, 'gemini')).toMatchObject({ model: 'gemini-nano-banana-2.1', priceIn: 1.5, priceOut: 30 });
    expect(provider(s, 'anthropic')).toMatchObject({ model: 'claude-opus-5-5', priceIn: 4, priceOut: 20 });
    const banner = await newBanner();
    expect((await admin.json('POST', `/api/banners/${banner.id}/generate`, { text: ARTICLE })).status).toBe(503);
    expect((await admin.json('POST', `/api/banners/${banner.id}/artworks`, { providers: ['openai'] })).status).toBe(503);
  });

  it('is for administrators only', async () => {
    await admin.json('POST', '/api/admin/users', { email: 'ai-user@example.com', name: 'User', password: 'password-123', role: 'user' });
    const user = new Session(app.url);
    await user.login('ai-user@example.com', 'password-123');
    expect((await user.json('GET', '/api/admin/ai')).status).toBe(403);
    expect((await user.json('PUT', '/api/admin/ai/openai', { apiKey: 'sk-stolen-key-0000' })).status).toBe(403);
  });

  it('saves keys encrypted and never shows them again', async () => {
    const key = 'sk-ant-saved-key-9f3a';
    const saved = await admin.request('PUT', '/api/admin/ai/anthropic', { apiKey: key });
    const text = await saved.text();
    expect(saved.status).toBe(200);
    expect(text).not.toContain(key);
    expect(provider(JSON.parse(text), 'anthropic')).toMatchObject({ keySource: 'saved', keyHint: '9f3a' });
    await admin.json('PUT', '/api/admin/ai/openai', { apiKey: 'sk-openai-key-11aa' });
    await admin.json('PUT', '/api/admin/ai/gemini', { apiKey: 'AIza-gemini-key-22bb' });
    expect(await admin.request('GET', '/api/admin/ai').then((r) => r.text())).not.toMatch(/saved-key|openai-key|gemini-key/);

    const stored = app.deps.db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'ai_providers'`)!.value;
    expect(stored).not.toMatch(/saved-key|openai-key|gemini-key/);
    expect(fs.existsSync(path.join(app.deps.config.dataDir, 'secret.key'))).toBe(true);
    expect(app.deps.settings.apiKey('openai')).toBe('sk-openai-key-11aa');

    const info = (await admin.json<AppInfoDto>('GET', '/api/info')).data;
    expect(info.aiConfigured).toBe(true);
    expect(info.artProviders.every((p) => p.configured)).toBe(true);
    expect((await admin.json('PUT', '/api/admin/ai/openai', { apiKey: 'short' })).status).toBe(400);
    expect((await admin.json('PUT', '/api/admin/ai/nobody', { apiKey: 'sk-some-long-key' })).status).toBe(400);
  });

  it('checks a key without spending anything', async () => {
    expect((await admin.json('POST', '/api/admin/ai/openai/test')).data).toMatchObject({ ok: true });
    expect(images.requests.at(-1)).toMatchObject({ path: '/openai/models', headers: { authorization: 'Bearer sk-openai-key-11aa' } });
    images.failNext('/gemini/models', 400, { error: { message: 'API key not valid' } });
    expect((await admin.json('POST', '/api/admin/ai/gemini/test')).data).toMatchObject({ ok: false });
    expect(images.requests.at(-1)?.headers['x-goog-api-key']).toBe('AIza-gemini-key-22bb');
  });

  it('uses the saved key and model for Claude and reports what it cost', async () => {
    await admin.json('PUT', '/api/admin/ai/anthropic', { model: 'claude-sonnet-5-5', budgetUsd: 10 });
    const banner = await newBanner();
    mock.reply({ blocks: [answer()] });
    const { events } = await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE });
    variantOf(events);
    const request = mock.requests[0];
    expect(`${request.headers['x-api-key'] ?? ''} ${request.headers.authorization ?? ''}`).toContain('sk-ant-saved-key-9f3a');
    expect(request.body.model).toBe('claude-sonnet-5-5');

    const p = provider(await settings(), 'anthropic');
    // The stand-in reports 100 input and 50 output tokens; Sonnet costs $2 and $10 per million.
    const cost = (100 * 2 + 50 * 10) / 1e6;
    expect(p.month).toMatchObject({ requests: 1, failed: 0, inputTokens: 100, outputTokens: 50 });
    expect(p.month.costUsd).toBeCloseTo(cost, 9);
    expect(p.unitCostUsd).toBeCloseTo(cost, 9);
    expect(p.unitsLeft).toBe(Math.floor((10 - cost) / cost));
    expect((await settings()).bannersMonth).toBe(1);

    // Prices an administrator enters replace the built-in ones for later requests.
    const custom = provider((await admin.json<AiSettingsDto>('PUT', '/api/admin/ai/anthropic', { priceIn: 3, priceOut: 15 })).data, 'anthropic');
    expect(custom).toMatchObject({ priceIn: 3, priceOut: 15, customPrice: true });
    await admin.json('PUT', '/api/admin/ai/anthropic', { priceIn: null, priceOut: null, model: null });
    expect(provider(await settings(), 'anthropic')).toMatchObject({ model: 'claude-opus-5-5', priceIn: 4, customPrice: false });
  });
});

describe('background from the content', () => {
  it('takes the colour the model ties to the subject and offers the others', async () => {
    const banner = await newBanner();
    expect(banner.contentColors).toEqual([]);
    mock.reply({ blocks: [answer()] });
    const first = variantOf((await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE })).events);
    const doc = first.variant.doc;
    // The WooCommerce purple is one of the style's palettes, so the badge follows that palette.
    expect(doc.background).toBe('#7f54b3');
    expect(doc.elements.find((e) => e.role === 'badge')).toMatchObject({ fill: '#f3ecfb', color: '#7f54b3' });
    expect(first.contentColors).toEqual([{ hex: '#7f54b3', name: 'WooCommerce purple' }, { hex: readableBackground('#96bf48', '#ffffff'), name: 'Shopify green' }]);
    expect((await reload(banner.id)).contentColors).toEqual(first.contentColors);
    const request = mock.requests[0].body.messages[0].content.at(-1).text as string;
    expect(request).toContain('background: your choice');
    expect(request).not.toContain('Already used');

    // The next variant is told which backgrounds are taken; a colour outside the palettes gets a badge built from it.
    mock.reply({ blocks: [answer({ background: '#0F5132', concept: 'Khác' })] });
    const second = variantOf((await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, {})).events);
    expect(mock.requests[1].body.messages[0].content.at(-1).text).toContain('so choose another: #7f54b3.');
    expect(second.variant.doc.background).toBe('#0f5132');
    expect(second.variant.doc.elements.find((e) => e.role === 'badge')).toMatchObject({ color: '#0f5132', fill: paletteForBackground('#0f5132', []).badgeFill });
    expect(second.variant.doc.elements.find((e) => e.role === 'title')).toMatchObject({ color: '#ffffff' });
  });

  it('deepens a colour the white title would not read on, and keeps the colour when asked', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [answer({ background: '#ffe45c', content_colours: [{ hex: '#ffe45c', name: 'Snapchat yellow' }, { hex: 'nonsense', name: 'Broken' }] })] });
    const first = variantOf((await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE })).events);
    expect(first.variant.doc.background).not.toBe('#ffe45c');
    expect(contrastRatio(first.variant.doc.background, '#ffffff')).toBeGreaterThanOrEqual(1.9);
    expect(first.contentColors).toEqual([{ hex: first.variant.doc.background, name: 'Snapchat yellow' }]);

    mock.reply({ blocks: [answer({ background: '#123456', content_colours: [] })] });
    const kept = variantOf((await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { keepPalette: true })).events);
    expect(kept.variant.doc.background).toBe(first.variant.doc.background);
    expect(mock.requests[1].body.messages[0].content.at(-1).text).toContain(`background (fixed by the user; return it as "background"): ${first.variant.doc.background}`);
    // An answer without colours keeps the ones found earlier.
    expect(kept.contentColors).toEqual(first.contentColors);
  });
});

describe('illustration candidates', () => {
  let banner: BannerDetailDto;
  let doc: BannerDoc;

  it('asks every chosen provider and keeps what each one drew', async () => {
    banner = await newBanner();
    mock.reply({ blocks: [answer()] });
    doc = variantOf((await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE })).events).variant.doc;
    mock.requests.length = 0;

    mock.reply({ blocks: [answer({ concept: 'Hộp hàng bay giữa hai cửa hàng' })] });
    const { status, events } = await admin.events<ArtworkEvent>(`/api/banners/${banner.id}/artworks`, { providers: ['anthropic', 'openai', 'gemini'], note: 'hộp hàng và mũi tên' });
    expect(status).toBe(200);
    expect(events.at(-1)).toEqual({ type: 'done' });
    const made = events.filter((e) => e.type === 'artwork').map((e) => (e.type === 'artwork' ? e.artwork : null)!);
    expect(made.map((a) => `${a.provider}:${a.kind}`).sort()).toEqual(['anthropic:svg', 'gemini:image', 'openai:image']);

    // Claude draws for the banner as it is: same wording, same background.
    const claude = mock.requests[0].body.messages[0].content.at(-1).text as string;
    expect(claude).toContain('<fixed_text>');
    expect(claude).toContain(`background (fixed by the user; return it as "background"): ${doc.background}`);
    expect(claude).toContain('hộp hàng và mũi tên');

    const openai = images.requests.find((r) => r.path === '/openai/images/generations')!;
    expect(openai.headers.authorization).toBe('Bearer sk-openai-key-11aa');
    expect(openai.body).toMatchObject({ model: 'gpt-image-2.6-flare', n: 1, size: '1024x1024', background: 'transparent', output_format: 'png' });
    expect(openai.body.prompt).toContain('How to Migrate from Shopify to WooCommerce');
    expect(openai.body.prompt).toContain('hộp hàng và mũi tên');
    const gemini = images.requests.find((r) => r.path === '/gemini/interactions')!;
    expect(gemini.headers['x-goog-api-key']).toBe('AIza-gemini-key-22bb');
    expect(gemini.body).toMatchObject({ model: 'gemini-nano-banana-2.1', response_format: { type: 'image', aspect_ratio: '1:1' }, store: false });
    expect(gemini.body.input[0].text).toContain(doc.background);

    // Both pictures arrive cut out: transparent corners and no empty margin (the sample is a 128 px wide card with a dot).
    for (const a of made.filter((x) => x.kind === 'image')) {
      const file = await admin.request('GET', a.previewUrl);
      const px = await pixels(Buffer.from(await file.arrayBuffer()));
      expect(px.data[3], a.provider).toBe(0);
      expect(px.width, a.provider).toBeLessThan(160);
      expect(px.width, a.provider).toBeGreaterThan(120);
    }
    expect((await reload(banner.id)).artworks.map((a) => a.id).sort()).toEqual(made.map((a) => a.id).sort());

    const s = await settings();
    expect(provider(s, 'openai').total).toMatchObject({ requests: 1, images: 1, inputTokens: 120, outputTokens: 1056 });
    expect(provider(s, 'openai').total.costUsd).toBeCloseTo((120 * 5 + 1056 * 30) / 1e6, 9);
    expect(provider(s, 'gemini').total.costUsd).toBeCloseTo((90 * 1.5 + 1120 * 30) / 1e6, 9);
    expect(provider(s, 'gemini').unitCostUsd).toBeCloseTo((90 * 1.5 + 1120 * 30) / 1e6, 9);
    // Drawing candidates is not counted as generating a banner.
    expect(app.deps.db.all<{ kind: string }>(`SELECT kind FROM generations WHERE banner_id = ? AND kind = 'art'`, banner.id)).toHaveLength(3);
  });

  it('places the chosen candidate on the banner without saving it', async () => {
    const { artworks } = await reload(banner.id);
    const zone = getStyle(app.deps.db, 1).config.illustration;

    const picture = artworks.find((a) => a.provider === 'gemini')!;
    const placed = (await admin.json<{ doc: BannerDoc }>('POST', `/api/banners/${banner.id}/artworks/${picture.id}/place`, { doc })).data.doc;
    const el = placed.elements.find((e) => e.role === 'illustration')!;
    expect(el).toMatchObject({ type: 'image', id: doc.elements.find((e) => e.role === 'illustration')!.id, src: picture.previewUrl });
    if (el.type !== 'image') throw new Error('not an image');
    // Fitted like drawn artwork: on the area's right edge, centred vertically, inside the area.
    expect(el.x + el.w).toBeCloseTo(zone.x + zone.w, 1);
    expect(el.y + el.h / 2).toBeCloseTo(zone.y + zone.h / 2, 1);
    expect(el.h).toBeLessThanOrEqual(zone.h + 0.01);
    expect(placed.elements.map((e) => e.role)).toEqual(doc.elements.map((e) => e.role));
    expect((await reload(banner.id)).variants.at(-1)!.doc).toEqual(doc);

    const vector = artworks.find((a) => a.provider === 'anthropic')!;
    const drawn = (await admin.json<{ doc: BannerDoc }>('POST', `/api/banners/${banner.id}/artworks/${vector.id}/place`, { doc: placed })).data.doc;
    expect(drawn.elements.find((e) => e.role === 'illustration')).toMatchObject({ type: 'svg', concept: 'Hộp hàng bay giữa hai cửa hàng' });
    expect(drawn.elements.some((e) => e.role === 'mark')).toBe(true);

    expect((await admin.json('DELETE', `/api/banners/${banner.id}/artworks/${vector.id}`)).status).toBe(200);
    expect((await admin.json('POST', `/api/banners/${banner.id}/artworks/${vector.id}/place`, { doc })).status).toBe(404);
    // A picture that may already be on a banner keeps its file.
    await admin.json('DELETE', `/api/banners/${banner.id}/artworks/${picture.id}`);
    expect((await admin.request('GET', picture.previewUrl)).status).toBe(200);
    const other = await newBanner();
    expect((await admin.json('POST', `/api/banners/${other.id}/artworks/${artworks[0].id}/place`, { doc })).status).toBe(404);
  });

  it('reports a provider that fails and still returns the others', async () => {
    images.failNext('/gemini/interactions', 400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } });
    // This model does not take a transparent background: the request is sent again without it and the flat background is cut away.
    images.failNext('/openai/images/generations', 400, { error: { message: "Unknown parameter: 'background'.", type: 'invalid_request_error' } });
    const { events } = await admin.events<ArtworkEvent>(`/api/banners/${banner.id}/artworks`, { providers: ['openai', 'gemini'] });
    expect(events.find((e) => e.type === 'failed')).toMatchObject({ provider: 'gemini', message: expect.stringContaining('không hợp lệ') });
    const ok = events.find((e) => e.type === 'artwork');
    if (ok?.type !== 'artwork') throw new Error('no artwork');
    expect(ok.artwork.provider).toBe('openai');
    const calls = images.requests.filter((r) => r.path === '/openai/images/generations');
    expect(calls.map((r) => r.body.background)).toEqual(['transparent', undefined]);
    const px = await pixels(Buffer.from(await (await admin.request('GET', ok.artwork.previewUrl)).arrayBuffer()));
    expect(px.data[3]).toBe(0);
    expect(provider(await settings(), 'gemini').total).toMatchObject({ requests: 2, failed: 1, images: 1 });
  });

  it('refuses a provider without a key', async () => {
    await admin.json('PUT', '/api/admin/ai/gemini', { apiKey: null });
    expect(provider(await settings(), 'gemini').keySource).toBeNull();
    const res = await admin.json('POST', `/api/banners/${banner.id}/artworks`, { providers: ['openai', 'gemini'] });
    expect(res.status).toBe(503);
    expect((await admin.json('POST', `/api/banners/${banner.id}/artworks`, { providers: [] })).status).toBe(400);
  });
});

describe('cleaning a returned picture', () => {
  it('cuts a flat background away and trims the margin', async () => {
    const clean = await cleanImage(samplePicture('#02c5d3', 400));
    expect(clean.removedBackground).toBe(true);
    // The card spans 100..300 horizontally; the dot reaches 320.
    expect(clean.width).toBeGreaterThanOrEqual(217);
    expect(clean.width).toBeLessThanOrEqual(223);
    const px = await pixels(clean.png);
    expect(px.data[3]).toBe(0);
    const centre = (Math.floor(px.height / 2) * px.width + Math.floor(px.width / 3)) * 4;
    expect([...px.data.slice(centre, centre + 4)]).toEqual([255, 255, 255, 255]);
    // Nothing of the old background colour is left on the cut edge.
    let fringe = 0;
    for (let i = 0; i < px.data.length; i += 4) if (px.data[i + 3] > 12 && px.data[i] < 60 && px.data[i + 2] > 150) fringe++;
    expect(fringe).toBe(0);
  });

  it('leaves a transparent picture as it is, apart from the margin', async () => {
    const clean = await cleanImage(samplePicture(null, 400));
    expect(clean.removedBackground).toBe(false);
    expect(clean.width).toBeLessThanOrEqual(223);
  });

  it('scales a large picture down and rejects an empty one', async () => {
    expect((await cleanImage(samplePicture('#ffffff', 2000))).width).toBeLessThanOrEqual(1024);
    const empty = createCanvas(64, 64);
    await expect(cleanImage(empty.toBuffer('image/png'))).rejects.toThrow('trống');
    await expect(cleanImage(Buffer.from('not an image'))).rejects.toThrow('không đọc được');
  });
});

describe('upgrading an existing installation', () => {
  it('adds the new palettes to the built-in style once', () => {
    const { db, settings: s, files, config } = app.deps;
    const style = getStyle(db, 1);
    const old = { ...style.config, palettes: style.config.palettes.slice(0, 12) };
    updateStyle(db, 1, { name: style.name, description: style.description, config: old, archived: false });
    db.run(`DELETE FROM settings WHERE key = 'seed_palettes'`);
    upgradeBuiltInStyles(db, s, files, config);
    const upgraded = getStyle(db, 1).config.palettes;
    expect(upgraded).toHaveLength(22);
    expect(upgraded.slice(0, 12)).toEqual(old.palettes);
    expect(upgraded.map((p) => p.name)).toContain('Xanh lá Shopify');

    // Palettes an administrator removes afterwards do not come back.
    updateStyle(db, 1, { name: style.name, description: style.description, config: old, archived: false });
    upgradeBuiltInStyles(db, s, files, config);
    expect(getStyle(db, 1).config.palettes).toHaveLength(12);
    updateStyle(db, 1, { name: style.name, description: style.description, config: style.config, archived: false });
  });

  it('stops calling a provider whose monthly limit is reached', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [answer()] });
    variantOf((await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE })).events);
    // Limits below what this month already cost.
    await admin.json('PUT', '/api/admin/ai/anthropic', { budgetUsd: 0.000001 });
    await admin.json('PUT', '/api/admin/ai/openai', { budgetUsd: 0.000001 });
    mock.requests.length = 0;
    images.requests.length = 0;
    const refused = await admin.json('POST', `/api/banners/${banner.id}/generate`, {});
    expect(refused.status).toBe(429);
    expect(refused.data.error).toMatchObject({ code: 'budget_exceeded', message: expect.stringContaining('hạn mức') });
    expect((await admin.json('POST', `/api/banners/${banner.id}/chat`, { message: 'đổi nền' })).status).toBe(429);
    const { events } = await admin.events<ArtworkEvent>(`/api/banners/${banner.id}/artworks`, { providers: ['anthropic', 'openai'] });
    expect(events.filter((e) => e.type === 'failed').map((e) => e.type === 'failed' && e.provider).sort()).toEqual(['anthropic', 'openai']);
    expect(events.some((e) => e.type === 'failed' && e.message.includes('hạn mức'))).toBe(true);
    expect(mock.requests).toHaveLength(0);
    expect(images.requests).toHaveLength(0);
    expect(provider(await settings(), 'openai')).toMatchObject({ customBudget: true, unitsLeft: 0 });

    // Back to the defaults: requests go through again.
    await admin.json('PUT', '/api/admin/ai/anthropic', { budgetUsd: null });
    const back = provider((await admin.json<AiSettingsDto>('PUT', '/api/admin/ai/openai', { budgetUsd: null })).data, 'openai');
    expect(back).toMatchObject({ budgetUsd: 100, customBudget: false });
    mock.reply({ blocks: [answer({ background: '#0f5132' })] });
    variantOf((await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, {})).events);
  });

  it('offers a list of models with the recommended one first, and keeps Haiku free of the fallback option', async () => {
    const s0 = await settings();
    expect(s0.providers.map((p) => p.models[0].id)).toEqual(['claude-opus-5-5', 'gpt-image-2.6-flare', 'gemini-nano-banana-2.1']);
    expect(s0.providers.every((p) => p.models.some((m) => m.id === p.model) && p.defaultModel === p.models[0].id)).toBe(true);
    // A model from outside the list stays selectable while it is in use.
    const custom = provider((await admin.json<AiSettingsDto>('PUT', '/api/admin/ai/openai', { model: 'gpt-image-9' })).data, 'openai');
    expect(custom.models.at(-1)).toEqual({ id: 'gpt-image-9', label: 'gpt-image-9 — đang dùng' });
    await admin.json('PUT', '/api/admin/ai/openai', { model: null });

    await admin.json('PUT', '/api/admin/ai/anthropic', { model: 'claude-haiku-5-5' });
    const banner = await newBanner();
    mock.requests.length = 0;
    mock.reply({ blocks: [answer()] });
    variantOf((await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE })).events);
    expect(mock.requests[0].body.model).toBe('claude-haiku-5-5');
    expect(mock.requests[0].body.fallbacks).toBeUndefined();
    expect(mock.requests[0].headers['anthropic-beta'] ?? '').not.toContain('fallback');
    await admin.json('PUT', '/api/admin/ai/anthropic', { model: null });
  });

  it('estimates the cost of requests logged before costs were recorded, once', () => {
    const { db, settings: s } = app.deps;
    db.run(`INSERT INTO generations (user_id, banner_id, kind, provider, model, input_tokens, output_tokens, status, created_at) VALUES (1, 1, 'auto', 'anthropic', 'claude-opus-5-5', 13614, 3869, 'ok', '2026-12-01T00:00:00.000Z')`);
    const { id } = db.get<{ id: number }>('SELECT MAX(id) AS id FROM generations')!;
    db.run(`DELETE FROM settings WHERE key = 'cost_backfill'`);
    backfillCosts(db, s);
    expect(db.get<{ cost_usd: number }>('SELECT cost_usd FROM generations WHERE id = ?', id)!.cost_usd).toBeCloseTo((13614 * 4 + 3869 * 20) / 1e6, 9);
    db.run('UPDATE generations SET cost_usd = 0 WHERE id = ?', id);
    backfillCosts(db, s);
    expect(db.get<{ cost_usd: number }>('SELECT cost_usd FROM generations WHERE id = ?', id)!.cost_usd).toBe(0);
    db.run('DELETE FROM generations WHERE id = ?', id);
  });

  it('migrates a database of the first version and keeps its usage records', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-migrate-'));
    const file = path.join(dir, 'app.db');
    const raw = new DatabaseSync(file);
    raw.exec(MIGRATIONS[0]);
    raw.exec('PRAGMA user_version = 1');
    raw.exec(`INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (1, 'a@b.c', 'A', 'admin', 'x', '2026-01-01')`);
    raw.exec(`INSERT INTO styles (id, name, config, created_at, updated_at) VALUES (1, 'S', '{}', '2026-01-01', '2026-01-01')`);
    raw.exec(`INSERT INTO banners (id, user_id, style_id, name, created_at, updated_at) VALUES (1, 1, 1, 'B', '2026-01-01', '2026-01-01')`);
    raw.exec(`INSERT INTO generations (user_id, banner_id, kind, model, input_tokens, output_tokens, duration_ms, status, created_at) VALUES (1, 1, 'auto', 'claude-opus-5-5', 900, 70, 5, 'ok', '2026-01-02')`);
    raw.close();

    const db = openDb(file);
    expect(db.get('SELECT provider, kind, input_tokens, output_tokens, cost_usd, images FROM generations')).toEqual({ provider: 'anthropic', kind: 'auto', input_tokens: 900, output_tokens: 70, cost_usd: 0, images: 0 });
    expect(db.get('SELECT content_colors FROM banners')).toEqual({ content_colors: null });
    db.run(`INSERT INTO generations (user_id, banner_id, kind, provider, status, created_at) VALUES (1, 1, 'art', 'openai', 'ok', '2026-01-03')`);
    expect(db.all('SELECT id FROM artworks')).toEqual([]);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
