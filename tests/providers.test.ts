// What an administrator sets up for the AI providers, the colours taken from an
// article's subject, and illustration candidates from several providers.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { variantSource, type AdminUserDto, type AdminUsersDto, type AiSettingsDto, type MyUsageDto, type AppInfoDto, type BannerDetailDto, type GenerateEvent, type ModelVotesDto, type VariantDto } from '../shared/api';
import { contrastRatio, DARK_TITLE, paletteForBackground, readableBackground } from '../shared/doc';
import type { BannerDoc } from '../shared/schema';
import { briefForPictures, cleanImage, imagePrompt } from '../server/src/ai/images';
import { MIGRATIONS, openDb } from '../server/src/db';
import { backfillCosts, upgradeBuiltInStyles } from '../server/src/seed';
import { YAY_SAMPLE_LAYOUT } from '../server/src/seed/yaycommerce';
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
    expect(s.providers.map((p) => p.keyUrl)).toEqual(['https://platform.claude.com/settings/keys', 'https://platform.openai.com/api-keys', 'https://aistudio.google.com/apikey']);
    expect(provider(s, 'gemini')).toMatchObject({ model: 'gemini-nano-banana-2.1', priceIn: 1.5, priceOut: 30 });
    expect(provider(s, 'anthropic')).toMatchObject({ model: 'claude-opus-5-5', priceIn: 4, priceOut: 20 });
    const banner = await newBanner();
    expect((await admin.json('POST', `/api/banners/${banner.id}/generate`, { text: ARTICLE })).status).toBe(503);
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

  it('keeps a light brand colour with a dark title, and keeps the colour when asked', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [answer({ background: '#ffe45c', content_colours: [{ hex: '#ffe45c', name: 'Snapchat yellow' }, { hex: 'nonsense', name: 'Broken' }] })] });
    const first = variantOf((await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE })).events);
    // White would barely show on this yellow: the colour stays and the title turns dark.
    expect(first.variant.doc.background).toBe('#ffe45c');
    expect(first.variant.doc.elements.find((e) => e.role === 'title')).toMatchObject({ color: DARK_TITLE });
    expect(contrastRatio(first.variant.doc.background, DARK_TITLE)).toBeGreaterThanOrEqual(4.5);
    // The invalid colour is dropped; the colours of the brands' logos in the article follow the model's.
    expect(first.contentColors[0]).toEqual({ hex: '#ffe45c', name: 'Snapchat yellow' });
    expect(first.contentColors.map((c) => c.name)).not.toContain('Broken');

    mock.reply({ blocks: [answer({ background: '#123456', content_colours: [] })] });
    const kept = variantOf((await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { keepPalette: true })).events);
    expect(kept.variant.doc.background).toBe(first.variant.doc.background);
    expect(mock.requests[1].body.messages[0].content.at(-1).text).toContain(`background (fixed by the user; return it as "background"): ${first.variant.doc.background}`);
    // An answer without colours keeps the ones found earlier.
    expect(kept.contentColors).toEqual(first.contentColors);
  });
});

describe('variants with pictures from image models', () => {
  const variants = (events: GenerateEvent[]) => events.filter((e) => e.type === 'variant').map((e) => (e.type === 'variant' ? e.variant : null)!);

  it('adds one variant per chosen image model, each on its own fitting background', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [answer()] });
    const { status, events } = await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE, pictures: ['openai', 'gemini'] });
    expect(status).toBe(200);
    expect(events.at(-1)).toEqual({ type: 'done' });
    expect(events.filter((e) => e.type === 'notice')).toEqual([]);
    const made = variants(events);
    expect(made).toHaveLength(3);

    // The first is Claude's: vector artwork on the first colour of the subject.
    const [claude, ...pictures] = made;
    expect(claude.doc.background).toBe('#7f54b3');
    expect(claude.doc.elements.find((e) => e.role === 'illustration')?.type).toBe('svg');

    // The others share its wording and take the next fitting colours: the Shopify green, then a palette of the style.
    const green = readableBackground('#96bf48', '#ffffff');
    const palettes = getStyle(app.deps.db, 1).config.palettes.map((p) => p.background);
    const backgrounds = pictures.map((v) => v.doc.background).sort();
    expect(backgrounds).toContain(green);
    expect(new Set([claude.doc.background, ...backgrounds]).size).toBe(3);
    expect(palettes).toContain(backgrounds.find((b) => b !== green));
    const zone = getStyle(app.deps.db, 1).config.illustration;
    for (const v of pictures) {
      expect(v.origin).toBe('auto');
      expect(v.doc.elements.find((e) => e.role === 'title')).toMatchObject({ text: 'How to Migrate\nfrom Shopify to\nWooCommerce' });
      // The badge label takes the background's colour, deepened where it would not read on the box.
      const label = paletteForBackground(v.doc.background, getStyle(app.deps.db, 1).config.palettes).badgeText;
      expect(v.doc.elements.find((e) => e.role === 'badge')).toMatchObject({ text: 'TUTORIALS', color: label });
      expect(v.doc.elements.map((e) => e.role)).toEqual(claude.doc.elements.map((e) => e.role));
      const el = v.doc.elements.find((e) => e.role === 'illustration')!;
      if (el.type !== 'image') throw new Error('not a picture');
      // Fitted like drawn artwork: on the area's right edge, centred vertically, inside the area.
      expect(el.x + el.w).toBeCloseTo(zone.x + zone.w, 1);
      expect(el.y + el.h / 2).toBeCloseTo(zone.y + zone.h / 2, 1);
      expect(el.h).toBeLessThanOrEqual(zone.h + 0.01);
      // The picture arrives cut out: transparent corners and no empty margin.
      const px = await pixels(Buffer.from(await (await admin.request('GET', el.src)).arrayBuffer()));
      expect(px.data[3]).toBe(0);
      expect(px.width).toBeLessThan(160);
    }
    expect(pictures.map((v) => v.concept).sort()).toEqual(['Hình do ChatGPT (OpenAI) vẽ', 'Hình do Gemini (Google) vẽ']);
    // Every variant says which provider and model made it.
    expect(claude).toMatchObject({ provider: 'anthropic', model: 'claude-opus-5-5' });
    expect(pictures.map((v) => `${v.provider}:${v.model}`).sort()).toEqual(['gemini:gemini-nano-banana-2.1', 'openai:gpt-image-2.6-flare']);
    expect(made.map((v) => variantSource(v)).sort()).toEqual(['ChatGPT', 'Claude', 'Gemini']);
    const saved = await reload(banner.id);
    expect(saved.variants).toHaveLength(4);
    expect(saved.variants.map((v) => variantSource(v))).toEqual(expect.arrayContaining(['Mẫu gốc', 'Claude', 'ChatGPT', 'Gemini']));
    // A copy keeps the maker of the variant it was copied from.
    const picture = saved.variants.find((v) => v.provider === 'openai')!;
    const copy = (await admin.json<{ variant: VariantDto }>('POST', `/api/banners/${banner.id}/variants`, { fromVariantId: picture.id })).data.variant;
    expect(copy).toMatchObject({ origin: 'copy', provider: 'openai', model: 'gpt-image-2.6-flare' });

    // Each image model was asked once, for the background of its own variant.
    const openai = images.requests.find((r) => r.path === '/openai/images/generations')!;
    expect(openai.headers.authorization).toBe('Bearer sk-openai-key-11aa');
    expect(openai.body).toMatchObject({ model: 'gpt-image-2.6-flare', n: 1, size: '1024x1024', background: 'transparent', output_format: 'png' });
    expect(openai.body.prompt).toContain('How to Migrate from Shopify to WooCommerce');
    const gemini = images.requests.find((r) => r.path === '/gemini/interactions')!;
    expect(gemini.headers['x-goog-api-key']).toBe('AIza-gemini-key-22bb');
    expect(gemini.body).toMatchObject({ model: 'gemini-nano-banana-2.1', response_format: { type: 'image', aspect_ratio: '1:1' }, store: false });
    // The service returns JPEG only and rejects a request that names another format.
    expect(gemini.body.response_format.mime_type).toBeUndefined();
    const geminiVariant = pictures.find((v) => v.concept?.includes('Gemini'))!;
    expect(gemini.body.input[0].text).toContain(geminiVariant.doc.background);

    const s = await settings();
    expect(provider(s, 'openai').total).toMatchObject({ requests: 1, images: 1, inputTokens: 120, outputTokens: 1056 });
    expect(provider(s, 'openai').total.costUsd).toBeCloseTo((120 * 5 + 1056 * 30) / 1e6, 9);
    expect(provider(s, 'gemini').total.costUsd).toBeCloseTo((90 * 1.5 + 1120 * 30) / 1e6, 9);
    expect(provider(s, 'gemini').unitCostUsd).toBeCloseTo((90 * 1.5 + 1120 * 30) / 1e6, 9);
  });

  it('makes extra variants with the comparison models an administrator set up', async () => {
    await admin.json('PUT', '/api/admin/ai/anthropic', { compareModel: 'claude-fable-5-2' });
    await admin.json('PUT', '/api/admin/ai/openai', { compareModel: 'gpt-image-2.6-sunburst' });
    const s = await settings();
    expect(provider(s, 'anthropic').compareModel).toBe('claude-fable-5-2');
    const info = (await admin.json<AppInfoDto>('GET', '/api/info')).data;
    expect(info.artProviders.map((p) => `${p.id}:${p.model}:${p.compare}`)).toEqual([
      'anthropic:claude-opus-5-5:false', 'anthropic:claude-fable-5-2:true', 'openai:gpt-image-2.6-flare:false', 'openai:gpt-image-2.6-sunburst:true', 'gemini:gemini-nano-banana-2.1:false',
    ]);

    const banner = await newBanner();
    mock.requests.length = 0;
    images.requests.length = 0;
    mock.reply({ blocks: [answer()] });
    mock.reply({ blocks: [answer({ concept: 'Thiết kế của model thứ hai', background: '#1f3a8a' })], model: 'claude-fable-5-2' });
    const pictures = [{ provider: 'anthropic', model: 'claude-fable-5-2' }, { provider: 'openai', model: 'gpt-image-2.6-flare' }, { provider: 'openai', model: 'gpt-image-2.6-sunburst' }];
    const { events } = await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE, pictures });
    expect(events.filter((e) => e.type === 'notice')).toEqual([]);
    const made = events.filter((e) => e.type === 'variant').map((e) => (e.type === 'variant' ? e.variant : null)!);
    expect(made.map((v) => `${v.provider}:${v.model}`).sort()).toEqual(['anthropic:claude-fable-5-2', 'anthropic:claude-opus-5-5', 'openai:gpt-image-2.6-flare', 'openai:gpt-image-2.6-sunburst']);
    // Claude's second model made a design of its own from the same request.
    expect(mock.requests.map((r) => r.body.model).sort()).toEqual(['claude-fable-5-2', 'claude-opus-5-5']);
    // It starts at once, next to the main design, instead of waiting for it.
    expect(mock.requests[0].body.model).toBe('claude-fable-5-2');
    expect(mock.requests[1].body.messages).toEqual(mock.requests[0].body.messages);
    expect(made.find((v) => v.model === 'claude-fable-5-2')).toMatchObject({ concept: 'Thiết kế của model thứ hai', doc: { background: '#1f3a8a' } });
    expect(images.requests.filter((r) => r.path === '/openai/images/generations').map((r) => r.body.model).sort()).toEqual(['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst']);
    // Each run is logged and priced with its own model: Fable costs $8 and $40 per million tokens.
    const fable = app.deps.db.get<{ cost_usd: number }>(`SELECT cost_usd FROM generations WHERE banner_id = ? AND model = 'claude-fable-5-2'`, banner.id)!;
    expect(fable.cost_usd).toBeCloseTo((100 * 8 + 50 * 40) / 1e6, 9);

    // Only models set up in the settings can be asked for.
    mock.requests.length = 0;
    mock.reply({ blocks: [answer()] });
    const other = await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { pictures: [{ provider: 'anthropic', model: 'claude-haiku-5-5' }] });
    expect(other.events.filter((e) => e.type === 'variant')).toHaveLength(1);
    expect(mock.requests).toHaveLength(1);
    await admin.json('PUT', '/api/admin/ai/anthropic', { compareModel: null });
    await admin.json('PUT', '/api/admin/ai/openai', { compareModel: null });
    expect((await admin.json<AppInfoDto>('GET', '/api/info')).data.artProviders.some((p) => p.compare)).toBe(false);
  });

  it('reports an image model that fails and still returns the other variants', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [answer()] });
    images.failNext('/gemini/interactions', 400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } });
    // This model does not take a transparent background: the request is sent again without it and the flat background is cut away.
    images.failNext('/openai/images/generations', 400, { error: { message: "Unknown parameter: 'background'.", type: 'invalid_request_error' } });
    const { events } = await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE, pictures: ['openai', 'gemini'] });
    expect(events.filter((e) => e.type === 'notice')).toEqual([{ type: 'notice', message: expect.stringContaining('Gemini') }]);
    expect(events.find((e) => e.type === 'notice')).toMatchObject({ message: expect.stringContaining('không hợp lệ') });
    expect(events.at(-1)).toEqual({ type: 'done' });
    const made = variants(events);
    expect(made).toHaveLength(2);
    const calls = images.requests.filter((r) => r.path === '/openai/images/generations');
    expect(calls.map((r) => r.body.background)).toEqual(['transparent', undefined]);
    const el = made[1].doc.elements.find((e) => e.role === 'illustration')!;
    if (el.type !== 'image') throw new Error('not a picture');
    const px = await pixels(Buffer.from(await (await admin.request('GET', el.src)).arrayBuffer()));
    expect(px.data[3]).toBe(0);
    expect(provider(await settings(), 'gemini').total).toMatchObject({ requests: 2, failed: 1, images: 1 });
  });

  it('explains a free tier that does not include the image model', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [answer()] });
    images.failNext('/gemini/interactions', 429, { error: { code: 429, message: 'Rate limit exceeded for model gemini-nano-banana-2.1 (limit: 0 requests per day on Free Tier). Please upgrade your tier at https://ai.dev/rate-limit.', status: 'RESOURCE_EXHAUSTED' } });
    const { events } = await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE, pictures: ['gemini'] });
    expect(events.find((e) => e.type === 'notice')).toMatchObject({ message: expect.stringContaining('Gói miễn phí của Gemini (Google) không cho dùng model') });
    expect(events.filter((e) => e.type === 'variant')).toHaveLength(1);
  });

  it('says so when a chosen image model has no key, and makes the banner anyway', async () => {
    await admin.json('PUT', '/api/admin/ai/gemini', { apiKey: null });
    expect(provider(await settings(), 'gemini').keySource).toBeNull();
    const banner = await newBanner();
    mock.reply({ blocks: [answer()] });
    const { events } = await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE, pictures: ['gemini'] });
    expect(variants(events)).toHaveLength(1);
    expect(events.find((e) => e.type === 'notice')).toMatchObject({ message: expect.stringContaining('Chưa có API key của Gemini') });
    expect((await admin.json('POST', `/api/banners/${banner.id}/generate`, { text: ARTICLE, pictures: ['anthropic'] })).status).toBe(400);
    await admin.json('PUT', '/api/admin/ai/gemini', { apiKey: 'AIza-gemini-key-22bb' });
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

  it('cuts the background out of a JPEG, whose compression blurs the flat colour', async () => {
    const clean = await cleanImage(samplePicture('#02c5d3', 400, 'image/jpeg'));
    expect(clean.removedBackground).toBe(true);
    expect(clean.width).toBeGreaterThanOrEqual(214);
    expect(clean.width).toBeLessThanOrEqual(226);
    const px = await pixels(clean.png);
    expect(px.data[3]).toBe(0);
    // No speckles of background are left around the artwork: every row of the top margin is fully transparent.
    let stray = 0;
    for (let i = 3; i < px.width * 4 * 2; i += 4) if (px.data[i] !== 0 && px.data[i - 3] < 60) stray++;
    expect(stray).toBe(0);
  });

  it('leaves a transparent picture as it is, apart from the margin', async () => {
    const clean = await cleanImage(samplePicture(null, 400));
    expect(clean.removedBackground).toBe(false);
    expect(clean.width).toBeLessThanOrEqual(223);
  });

  it('tells image models to keep the picture simple and to draw no logo', () => {
    const prompt = imagePrompt({ title: 'How to Migrate from Shopify to WooCommerce', excerpt: '', brief: getStyle(app.deps.db, 1).config.brief, background: '#7f54b3' });
    expect(prompt).toContain('Keep it simple');
    expect(prompt).toContain('never draw the WooCommerce logo');
    // The style's paragraph about placing the Woo logo is not passed on: image models would draw the logo themselves.
    expect(prompt).not.toMatch(/Logo Woo:|logo YayCommerce/);
    expect(prompt).toContain('Hình minh họa: vector phẳng');
    expect(briefForPictures('A\n\nLogo Woo: put it here.\n\nB')).toBe('A\n\nB');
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
    expect(upgraded).toHaveLength(27);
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
    expect(mock.requests).toHaveLength(0);

    // With Claude back under its limit, the image model over its own limit is skipped with a notice.
    await admin.json('PUT', '/api/admin/ai/anthropic', { budgetUsd: null });
    mock.reply({ blocks: [answer({ background: '#1f3a8a' })] });
    const { events } = await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { pictures: ['openai'] });
    expect(events.filter((e) => e.type === 'variant')).toHaveLength(1);
    expect(events.find((e) => e.type === 'notice')).toMatchObject({ message: expect.stringContaining('hạn mức') });
    expect(images.requests).toHaveLength(0);
    expect(provider(await settings(), 'openai')).toMatchObject({ customBudget: true, unitsLeft: 0 });

    // Back to the defaults: requests go through again.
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

  it('moves a template that still has the first layout onto the padding box, once', () => {
    const { db, settings: s, files, config } = app.deps;
    const style = getStyle(db, 1);
    const at = (id: string) => getStyle(db, 1).config.template.elements.find((e) => e.id === id)!;
    // The layout of the first release, except for a badge the administrator moved by hand.
    const old = {
      ...style.config,
      illustration: YAY_SAMPLE_LAYOUT.illustration,
      template: {
        ...style.config.template,
        elements: style.config.template.elements.map((e) => (e.id === 'logo' ? { ...e, ...YAY_SAMPLE_LAYOUT.logo } : e.id === 'title' ? { ...e, ...YAY_SAMPLE_LAYOUT.title } : e.id === 'badge' ? { ...e, x: 300, y: 400 } : e)),
      },
    };
    updateStyle(db, 1, { name: style.name, description: style.description, config: old, archived: false });
    db.run(`DELETE FROM settings WHERE key = 'seed_margins'`);
    upgradeBuiltInStyles(db, s, files, config);
    expect(at('logo')).toMatchObject({ x: 80, y: 108 });
    expect(at('title').x).toBe(80);
    expect(at('badge')).toMatchObject({ x: 300, y: 400 });
    expect(getStyle(db, 1).config.illustration).toEqual({ x: 620, y: 108, w: 500, h: 412 });

    // It does not run again.
    updateStyle(db, 1, { name: style.name, description: style.description, config: old, archived: false });
    upgradeBuiltInStyles(db, s, files, config);
    expect(at('logo')).toMatchObject(YAY_SAMPLE_LAYOUT.logo);
    updateStyle(db, 1, { name: style.name, description: style.description, config: style.config, archived: false });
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
    raw.exec(`INSERT INTO variants (banner_id, origin, concept, doc, created_at, updated_at) VALUES (1, 'template', NULL, '{}', '2026-01-01', '2026-01-01'), (1, 'auto', 'Thẻ thanh toán', '{}', '2026-01-02', '2026-01-02'), (1, 'auto', 'Hình do Gemini (Google) vẽ', '{}', '2026-01-02', '2026-01-02')`);
    raw.close();

    const db = openDb(file);
    expect(db.get('SELECT provider, kind, input_tokens, output_tokens, cost_usd, images FROM generations')).toEqual({ provider: 'anthropic', kind: 'auto', input_tokens: 900, output_tokens: 70, cost_usd: 0, images: 0 });
    expect(db.get('SELECT content_colors FROM banners')).toEqual({ content_colors: null });
    // Variants made before the maker was recorded are attributed from what is known about them.
    expect(db.all<{ provider: string | null }>('SELECT provider FROM variants ORDER BY id').map((r) => r.provider)).toEqual([null, 'anthropic', 'gemini']);
    db.run(`INSERT INTO generations (user_id, banner_id, kind, provider, status, created_at) VALUES (1, 1, 'art', 'openai', 'ok', '2026-01-03')`);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('votes on AI designs', () => {
  const votes = async () => (await admin.json<{ models: ModelVotesDto[] }>('GET', '/api/admin/ai/votes')).data.models;

  it('records votes per model and keeps them when a variant goes', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [answer()] });
    await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE, pictures: ['openai'] });
    const loaded = await reload(banner.id);
    const template = loaded.variants.find((v) => v.origin === 'template')!;
    const claude = loaded.variants.find((v) => v.origin === 'auto' && v.provider === 'anthropic')!;
    const openai = loaded.variants.find((v) => v.origin === 'auto' && v.provider === 'openai')!;
    expect(claude.vote).toBe(0);

    const before = await votes();
    const row = (list: ModelVotesDto[], id: string) => list.find((m) => m.provider === id && m.model === (id === 'openai' ? openai.model : claude.model))!;
    expect(row(before, 'anthropic').removed).toBe(false);
    expect(row(before, 'openai').removed).toBe(false);

    expect((await admin.json('PUT', `/api/banners/${banner.id}/variants/${openai.id}/vote`, { vote: 1 })).status).toBe(200);
    expect((await admin.json('PUT', `/api/banners/${banner.id}/variants/${claude.id}/vote`, { vote: -1 })).status).toBe(200);
    expect((await admin.json('PUT', `/api/banners/${banner.id}/variants/${template.id}/vote`, { vote: 1 })).status).toBe(400);
    expect((await admin.json('PUT', `/api/banners/${banner.id}/variants/${openai.id}/vote`, { vote: 2 })).status).toBe(400);
    expect((await reload(banner.id)).variants.find((v) => v.id === openai.id)!.vote).toBe(1);

    // The vote stays in the statistics after the variant is deleted.
    await admin.json('DELETE', `/api/banners/${banner.id}/variants/${openai.id}`);
    const after = await votes();
    expect(row(after, 'openai').up - row(before, 'openai').up).toBe(1);
    expect(row(after, 'anthropic').down - row(before, 'anthropic').down).toBe(1);
    expect(row(after, 'openai').generated).toBeGreaterThan(0);

    // Taking a vote back.
    await admin.json('PUT', `/api/banners/${banner.id}/variants/${claude.id}/vote`, { vote: 0 });
    expect(row(await votes(), 'anthropic').down).toBe(row(before, 'anthropic').down);
  });
});

describe('switching Chat with AI off', () => {
  it('hides chat from the app and refuses chat requests until it is on again', async () => {
    expect((await admin.json<AppInfoDto>('GET', '/api/info')).data.chatEnabled).toBe(true);
    const off = await admin.json<AiSettingsDto>('PUT', '/api/admin/ai/features', { chat: false });
    expect(off.data.chatEnabled).toBe(false);
    expect((await admin.json<AppInfoDto>('GET', '/api/info')).data.chatEnabled).toBe(false);
    const banner = await newBanner();
    const refused = await admin.events(`/api/banners/${banner.id}/chat`, { text: 'Đổi màu nền sang xanh' });
    expect(refused.status).toBe(403);
    expect(refused.error.error.code).toBe('chat_disabled');
    expect((await admin.json('PUT', '/api/admin/ai/features', { chat: 'no' })).status).toBe(400);
    await admin.json('PUT', '/api/admin/ai/features', { chat: true });
    expect((await admin.json<AppInfoDto>('GET', '/api/info')).data.chatEnabled).toBe(true);
  });
});

describe('quality of the results', () => {
  it('sends the picture quality and Claude effort chosen in the settings', async () => {
    const s = await settings();
    expect(provider(s, 'openai').quality).toBe('standard');
    expect(provider(s, 'anthropic').effort).toBe('medium');

    const banner = await newBanner();
    images.requests.length = 0;
    mock.reply({ blocks: [answer()] });
    await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE, pictures: ['openai', 'gemini'] });
    const openai = () => images.requests.find((r) => r.path.includes('images/generations'))!.body;
    const gemini = () => images.requests.find((r) => r.path.includes('interactions'))!.body;
    expect(openai().quality).toBe('medium');
    expect(gemini().generation_config).toBeUndefined();

    await admin.json('PUT', '/api/admin/ai/openai', { quality: 'high' });
    await admin.json('PUT', '/api/admin/ai/gemini', { quality: 'high' });
    const after = await admin.json<AiSettingsDto>('PUT', '/api/admin/ai/anthropic', { effort: 'high' });
    expect(provider(after.data, 'anthropic').effort).toBe('high');
    expect((await admin.json('PUT', '/api/admin/ai/anthropic', { effort: 'extreme' })).status).toBe(400);

    images.requests.length = 0;
    mock.requests.length = 0;
    mock.reply({ blocks: [answer()] });
    await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { pictures: ['openai', 'gemini'] });
    expect(openai().quality).toBe('high');
    expect(gemini().generation_config).toEqual({ thinking_level: 'high' });
    expect(mock.requests[0].body.output_config.effort).toBe('high');
    // Higher efforts think longer, so they get more room before the answer would be cut off.
    expect(mock.requests[0].body.max_tokens).toBe(48000);

    await admin.json('PUT', '/api/admin/ai/openai', { quality: null });
    await admin.json('PUT', '/api/admin/ai/gemini', { quality: null });
    await admin.json('PUT', '/api/admin/ai/anthropic', { effort: null });
  });
});

describe('logos that bring their own background', () => {
  it('tells an app icon or a disc from a bare wordmark', async () => {
    const { hasOwnBackground } = await import('../server/src/ai/artworks');
    expect(await hasOwnBackground(app.deps.files, '/api/files/yc-woo-1')).toBe(true);
    expect(await hasOwnBackground(app.deps.files, '/api/files/yc-woo-2')).toBe(true);
    expect(await hasOwnBackground(app.deps.files, '/api/files/yc-woo-3')).toBe(false);
    expect(await hasOwnBackground(app.deps.files, '/api/files/yc-woo-3-white')).toBe(false);
  });
});

describe('weekly limit of each user', () => {
  it('starts weeks on Monday at 0:00 Vietnam time', async () => {
    const { weekStart } = await import('../server/src/limits');
    // Wednesday 2 December 2026, 17:00 in Vietnam.
    expect(weekStart(new Date('2026-12-02T10:00:00Z'))).toBe('2026-11-29T17:00:00.000Z');
    // Monday 30 November 2026, 0:30 in Vietnam, is already in that week; 23:30 on Sunday is not.
    expect(weekStart(new Date('2026-11-29T17:30:00Z'))).toBe('2026-11-29T17:00:00.000Z');
    expect(weekStart(new Date('2026-11-29T16:30:00Z'))).toBe('2026-11-22T17:00:00.000Z');
  });

  it('stops a user who used up the week, shows the spending, and lets an administrator reset it', async () => {
    const created = await admin.json('POST', '/api/admin/users', { email: 'bob@example.com', name: 'Bob', password: 'bob-password-1', role: 'user' });
    const bobId = created.data.user.id as number;
    const bob = new Session(app.url);
    await bob.login('bob@example.com', 'bob-password-1');
    const banner = (await bob.json<{ banner: BannerDetailDto }>('POST', '/api/banners', { styleId: 1 })).data.banner;

    const limited = await admin.json<AdminUsersDto>('PUT', '/api/admin/users/limit', { weeklyLimitUsd: 30 });
    expect(limited.data.weeklyLimitUsd).toBe(30);
    // $31 spent this week, $5 the week before.
    const db = app.deps.db;
    db.run(`INSERT INTO generations (user_id, banner_id, kind, provider, model, status, cost_usd, created_at) VALUES (?, ?, 'auto', 'anthropic', 'claude-opus-5-5', 'ok', 31, ?)`, bobId, banner.id, new Date().toISOString());
    db.run(`INSERT INTO generations (user_id, banner_id, kind, provider, model, status, cost_usd, created_at) VALUES (?, ?, 'auto', 'anthropic', 'claude-opus-5-5', 'ok', 5, '2020-01-01T00:00:00.000Z')`, bobId, banner.id);

    const refused = await bob.events(`/api/banners/${banner.id}/generate`, { text: ARTICLE });
    expect(refused.status).toBe(429);
    expect(refused.error.error).toMatchObject({ code: 'user_limit_reached', message: expect.stringContaining('$31.00 / $30.00') });

    const list = (await admin.json<AdminUsersDto>('GET', '/api/admin/users')).data;
    expect(list.users.find((u) => u.id === bobId)).toMatchObject({ weekCostUsd: 31, totalCostUsd: 36 });

    const reset = await admin.json<{ user: AdminUserDto }>('POST', `/api/admin/users/${bobId}/reset-limit`);
    expect(reset.data.user.weekCostUsd).toBe(0);
    expect(reset.data.user.totalCostUsd).toBe(36);
    mock.reply({ blocks: [answer()] });
    const allowed = await bob.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE });
    expect(allowed.status).toBe(200);

    // The user sees their own spending in the account menu.
    const usage = (await bob.json<MyUsageDto>('GET', '/api/auth/usage')).data;
    expect(usage).toMatchObject({ weeklyLimitUsd: 30 });
    expect(usage.weekCostUsd).toBeGreaterThanOrEqual(0);
    expect(Date.parse(usage.resetsAt)).toBeGreaterThan(Date.now());
    expect((await admin.json<MyUsageDto>('GET', '/api/auth/usage')).data.weeklyLimitUsd).toBeNull();

    // Administrators have no limit; only administrators manage it.
    expect((await bob.json('PUT', '/api/admin/users/limit', { weeklyLimitUsd: 0 })).status).toBe(403);
    await admin.json('DELETE', `/api/admin/users/${bobId}`);
  });
});
