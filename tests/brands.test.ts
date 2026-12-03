// Logos of the brands an article is about: found in the library or in Simple Icons,
// offered to the model in auto mode, and looked up on request in chat.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BannerDetailDto, BrandLogoDto, ChatEvent, GenerateEvent } from '../shared/api';
import { brandsCoveredBy, detectBrands, findBrandLogo } from '../server/src/brands';
import { getStyle } from '../server/src/store';
import { Session, startTestApp, type TestApp } from './helpers/app';
import { startMockAnthropic, type MockAnthropic } from './helpers/mock-anthropic';
import { SAMPLE_SVG } from './helpers/style';

let mock: MockAnthropic;
let app: TestApp;
let admin: Session;

const ARTICLE = `How to Migrate from Shopify to WooCommerce\n\n${'Moving a store from Shopify to WooCommerce means exporting products from Shopify. Square payments and Notion notes are not part of it. '.repeat(6)}`;
const answer = (over: Record<string, unknown> = {}) => ({
  type: 'text' as const,
  text: JSON.stringify({
    title_lines: ['How to Migrate', 'from Shopify to', 'WooCommerce'], category: 'TUTORIALS', content_colours: [], background: '#7f54b3', concept: 'Hai cửa hàng',
    marks: [{ asset: 'woo-1', x: 300, y: 20, width: 90 }, { asset: 'brand-shopify', x: 20, y: 20, width: 90 }], svg: SAMPLE_SVG, ...over,
  }),
});
const newBanner = async () => (await admin.json<{ banner: BannerDetailDto }>('POST', '/api/banners', { styleId: 1 })).data.banner;

beforeAll(async () => {
  mock = await startMockAnthropic();
  app = await startTestApp({ anthropicUrl: mock.url });
  admin = new Session(app.url);
  await admin.login();
});
afterAll(async () => {
  await app.close();
  await mock.close();
});
beforeEach(() => {
  mock.requests.length = 0;
});

describe('finding brands', () => {
  it('finds the brands an article is about and skips the ones the style covers and common words', () => {
    const { db } = app.deps;
    const covered = brandsCoveredBy(getStyle(db, 1).config);
    expect(covered.has('woocommerce')).toBe(true);
    const found = detectBrands(db, { title: 'How to Migrate from Shopify to WooCommerce', text: ARTICLE }, covered);
    expect(found).toEqual(['Shopify']);
    // Named only once in passing, a brand is not the subject.
    expect(detectBrands(db, { title: 'Email tips', text: 'We also tried Stripe once.' }, covered)).toEqual([]);
    expect(detectBrands(db, { title: 'Stripe vs PayPal for WooCommerce', text: '' }, covered).sort()).toEqual(['PayPal', 'Stripe']);
  });

  it('draws a Simple Icons brand as an app-icon tile in its colour', async () => {
    const { db, files } = app.deps;
    const logo = findBrandLogo(db, files, 'shopify')!;
    expect(logo).toMatchObject({ name: 'Shopify', source: 'simple-icons', asset: { key: 'brand-shopify', kind: 'mark', width: 120, height: 120 } });
    expect(findBrandLogo(db, files, 'Google Analytics')?.name).toBe('Google Analytics');
    expect(findBrandLogo(db, files, 'no such brand xyz')).toBeNull();
    const res = await admin.request('GET', `/api/files/${logo.asset.fileId}`);
    expect(res.headers.get('content-type')).toBe('image/svg+xml');
    const svg = await res.text();
    expect(svg).toContain('#7ab55c');
    // The tile renders: the brand green in a corner area, the white glyph in the middle.
    const { rasterizeSvg } = await import('../server/src/svg');
    const image = await loadImage(rasterizeSvg(svg, 120).png());
    const ctx = createCanvas(120, 120).getContext('2d');
    ctx.drawImage(image, 0, 0);
    expect([...ctx.getImageData(20, 60, 1, 1).data.slice(0, 3)]).toEqual([0x7a, 0xb5, 0x5c]);
    expect([...ctx.getImageData(60, 2, 1, 1).data.slice(0, 3)]).toEqual([0x7a, 0xb5, 0x5c]);
  });
});

describe('auto mode', () => {
  it('offers the article’s brand logos to the model and places the ones it chooses', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [answer()] });
    const { events } = await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE });
    const event = events.find((e) => e.type === 'variant');
    if (event?.type !== 'variant') throw new Error(JSON.stringify(events.at(-1)));
    const request = mock.requests[0].body;
    const text = request.messages[0].content.at(-1).text as string;
    expect(text).toContain('<brand_logos>');
    expect(text).toContain('brand-shopify (120×120): Shopify logo');
    expect(request.output_config.format.schema.properties.marks.items.properties.asset.enum).toEqual(['woo-1', 'woo-2', 'woo-3', 'woo-3-white', 'brand-shopify', 'other_brand']);
    const marks = event.variant.doc.elements.filter((e) => e.role === 'mark');
    expect(marks.map((m) => m.type === 'image' && m.assetKey)).toEqual(['woo-1', 'brand-shopify']);
    // The prompt cache keeps working: the style part of the request is the same as without brands.
    expect(request.messages[0].content.findLastIndex((b: any) => b.cache_control)).toBe(request.messages[0].content.length - 2);
  });

  it('says so when the article names no brand', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [answer({ marks: [] })] });
    await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: `Email subject lines\n\n${'Write short subject lines. '.repeat(20)}` });
    expect(mock.requests[0].body.messages[0].content.at(-1).text).toContain('No brand logos were found');
  });
});

describe('chat', () => {
  it('looks a logo up and adds it', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [{ type: 'tool_use', id: 'toolu_f', name: 'find_brand_logo', input: { brand: 'Stripe' } }] });
    mock.reply({ blocks: [{ type: 'tool_use', id: 'toolu_g', name: 'add_image', input: { asset: 'brand-stripe', x: 900, y: 100, width: 80 } }] });
    mock.reply({ blocks: [{ type: 'tool_use', id: 'toolu_h', name: 'find_brand_logo', input: { brand: 'Totally Unknown Brand' } }] });
    mock.reply({ blocks: [{ type: 'text', text: 'Đã thêm logo Stripe.' }] });
    const { events } = await admin.events<ChatEvent>(`/api/banners/${banner.id}/chat`, { message: 'Thêm logo Stripe' });
    // The lookup itself changes nothing on the banner: one change, from add_image.
    expect(events.filter((e) => e.type === 'doc')).toHaveLength(1);
    expect(events.some((e) => e.type === 'status' && e.message === 'Đang tìm logo…')).toBe(true);
    const found = mock.requests[1].body.messages.at(-1).content[0];
    expect(found.content).toContain('Found the Stripe logo as asset "brand-stripe"');
    const missing = mock.requests[3].body.messages.at(-1).content[0];
    expect(missing).toMatchObject({ is_error: true, content: expect.stringContaining('No logo was found') });
    const doc = (await admin.json<{ banner: BannerDetailDto }>('GET', `/api/banners/${banner.id}`)).data.banner.variants[0].doc;
    expect(doc.elements.find((e) => e.type === 'image' && e.assetKey === 'brand-stripe')).toMatchObject({ role: 'mark', x: 900, w: 80, h: 80 });
    // The style itself is not changed by a lookup.
    expect(getStyle(app.deps.db, 1).config.assets.some((a) => a.key === 'brand-stripe')).toBe(false);
  });
});

describe('the brand logo library', () => {
  it('lets an administrator add a logo that then wins over Simple Icons, and remove it', async () => {
    const png = createCanvas(300, 100);
    const c = png.getContext('2d');
    c.fillStyle = '#95bf47';
    c.fillRect(0, 0, 300, 100);
    const upload = await admin.json<{ file: { id: string } }>('POST', '/api/files?purpose=style&name=shopify.png', new Uint8Array(png.toBuffer('image/png')));
    const added = await admin.json<{ logo: BrandLogoDto }>('POST', '/api/admin/logos', { name: 'Shopify', aliases: ['Shopify Plus', ' '], fileId: upload.data.file.id });
    expect(added.status).toBe(201);
    expect(added.data.logo).toMatchObject({ name: 'Shopify', aliases: ['Shopify Plus'], width: 300, height: 100 });
    expect((await admin.json('POST', '/api/admin/logos', { name: 'shopify plus', fileId: upload.data.file.id })).status).toBe(400);
    expect((await admin.json('GET', '/api/admin/logos/lookup?name=Shopify%20Plus')).data.result).toMatchObject({ name: 'Shopify', source: 'library' });
    expect((await admin.json('GET', '/api/admin/logos/lookup?name=Stripe')).data.result).toMatchObject({ source: 'simple-icons' });
    expect((await admin.json('GET', '/api/admin/logos/lookup?name=zzzz')).data.result).toBeNull();
    expect(findBrandLogo(app.deps.db, app.deps.files, 'shopify')?.asset).toMatchObject({ key: 'brand-shopify', width: 300, height: 100 });
    expect((await admin.json('GET', '/api/admin/logos')).data.logos).toHaveLength(1);

    expect((await admin.json('DELETE', `/api/admin/logos/${added.data.logo.id}`)).status).toBe(200);
    expect(findBrandLogo(app.deps.db, app.deps.files, 'shopify')?.source).toBe('simple-icons');

    await admin.json('POST', '/api/admin/users', { email: 'brand-user@example.com', name: 'U', password: 'password-123', role: 'user' });
    const user = new Session(app.url);
    await user.login('brand-user@example.com', 'password-123');
    expect((await user.json('GET', '/api/admin/logos')).status).toBe(403);
  });
});

describe('WordPress.org', () => {
  // A stand-in for the plugin directory: one plugin, with its icon served by the same server.
  let wp: import('node:http').Server;
  let calls: string[] = [];
  beforeAll(async () => {
    const http = await import('node:http');
    const icon = createCanvas(256, 256);
    const ic = icon.getContext('2d');
    ic.fillStyle = '#f5c542';
    ic.fillRect(0, 0, 256, 256);
    const png = icon.toBuffer('image/png');
    wp = http.createServer((req, res) => {
      calls.push(req.url ?? '');
      const base = `http://127.0.0.1:${(wp.address() as import('node:net').AddressInfo).port}`;
      if (req.url?.startsWith('/plugins/info/1.2/')) {
        const search = new URL(req.url, base).searchParams.get('request[search]') ?? '';
        const plugins = /yaysmtp/i.test(search)
          ? [
              { name: 'SMTP for Amazon SES &#8211; YaySMTP', slug: 'smtp-amazon-ses', active_installs: 3000, icons: { '1x': `${base}/icons/ses.png` } },
              { name: 'YaySMTP &#8211; WP Mail SMTP with Email Logs', slug: 'yaysmtp', active_installs: 10000, icons: { '2x': `${base}/icons/yaysmtp.png`, '1x': 'https://evil.example/x.png' } },
            ]
          : [];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ plugins }));
        return;
      }
      if (req.url?.startsWith('/icons/')) {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(png);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => wp.listen(0, '127.0.0.1', r));
    process.env.WPORG_API_BASE = `http://127.0.0.1:${(wp.address() as import('node:net').AddressInfo).port}`;
  });
  afterAll(async () => {
    delete process.env.WPORG_API_BASE;
    await new Promise((r) => wp.close(r));
  });
  beforeEach(() => {
    calls = [];
  });

  it('fetches a plugin’s icon once, keeps it in the library and remembers misses', async () => {
    const { db, files } = app.deps;
    const { resolveBrandLogo } = await import('../server/src/brands');
    const found = await resolveBrandLogo(db, files, 'YaySMTP');
    // The plugin whose product name is the brand, not the other add-on that mentions it.
    expect(found).toMatchObject({ name: 'YaySMTP', source: 'wordpress.org', asset: { key: 'brand-yaysmtp', width: 256, height: 256 } });
    expect(calls.filter((c) => c.startsWith('/icons/'))).toEqual(['/icons/yaysmtp.png']);
    calls = [];
    expect((await resolveBrandLogo(db, files, 'yaysmtp'))?.asset.fileId).toBe(found!.asset.fileId);
    expect(calls).toEqual([]);
    expect(await resolveBrandLogo(db, files, 'Unknown Plugin XYZ')).toBeNull();
    expect(await resolveBrandLogo(db, files, 'Unknown Plugin XYZ')).toBeNull();
    expect(calls.filter((c) => c.startsWith('/plugins/'))).toHaveLength(1);
  });

  it('puts a plugin logo the model asks for by name on the banner', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [answer({ marks: [{ asset: 'other_brand', brand: 'YaySMTP', x: 20, y: 20, width: 90 }, { asset: 'other_brand', brand: 'Nope Plugin', x: 300, y: 20, width: 90 }] })] });
    const { events } = await admin.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: `Fix WordPress email delivery\n\n${'Configure SMTP so emails arrive. '.repeat(20)}` });
    const event = events.find((e) => e.type === 'variant');
    if (event?.type !== 'variant') throw new Error(JSON.stringify(events.at(-1)));
    const schema = mock.requests[0].body.output_config.format.schema.properties.marks.items;
    expect(schema.required).toContain('brand');
    expect(schema.properties.asset.enum).toContain('other_brand');
    // The logo that was found is placed, the one that was not is left out.
    expect(event.variant.doc.elements.filter((e) => e.role === 'mark').map((e) => e.type === 'image' && e.assetKey)).toEqual(['brand-yaysmtp']);
  });

  it('imports many names at once', async () => {
    const res = await admin.json<{ results: Array<{ name: string; found: { source: string } | null }> }>('POST', '/api/admin/logos/import', { names: ['YaySMTP', 'Stripe', 'Not A Brand 999', ' '] });
    expect(res.status).toBe(200);
    expect(res.data.results.map((r) => [r.name, r.found?.source ?? null])).toEqual([['YaySMTP', 'wordpress.org'], ['Stripe', 'simple-icons'], ['Not A Brand 999', null]]);
    expect((await admin.json('POST', '/api/admin/logos/import', { names: Array.from({ length: 21 }, (_, i) => `n${i}`) })).status).toBe(400);
  });
});
