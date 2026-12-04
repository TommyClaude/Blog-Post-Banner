// The two AI flows, run against a local stand-in for the Anthropic API.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BannerDetailDto, ChatEvent, GenerateEvent } from '../shared/api';
import type { BannerDoc, SvgElement, TextElement } from '../shared/schema';
import { Session, startTestApp, type TestApp } from './helpers/app';
import { startMockAnthropic, type MockAnthropic, type MockBlock } from './helpers/mock-anthropic';
import { SAMPLE_SVG } from './helpers/style';

let mock: MockAnthropic;
let app: TestApp;
let user: Session;

const ARTICLE = `How to Add Custom Fees to WooCommerce Payment Gateways\n\n${'Payment gateways charge a processing fee and many stores pass it on to the customer at checkout. '.repeat(12)}`;

const answer = (over: Record<string, unknown> = {}): MockBlock => ({
  type: 'text',
  text: JSON.stringify({
    title_lines: ['Add Custom Fees to', 'WooCommerce', 'Payment Gateways'],
    category: 'TUTORIALS',
    concept: 'Thẻ thanh toán trắng với phí cộng thêm',
    mark: { asset: 'woo-1', x: 40, y: 20, width: 90 },
    svg: SAMPLE_SVG,
    ...over,
  }),
});

const titleOf = (doc: BannerDoc) => doc.elements.find((e): e is TextElement => e.type === 'text' && e.role === 'title')!;
const artOf = (doc: BannerDoc) => doc.elements.find((e): e is SvgElement => e.type === 'svg' && e.role === 'illustration');
const textOf = (content: any): string => (typeof content === 'string' ? content : content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n'));

async function newBanner(): Promise<BannerDetailDto> {
  return (await user.json<{ banner: BannerDetailDto }>('POST', '/api/banners', { styleId: 1 })).data.banner;
}
const reload = async (id: number) => (await user.json<{ banner: BannerDetailDto }>('GET', `/api/banners/${id}`)).data.banner;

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

beforeEach(() => {
  mock.requests.length = 0;
});

describe('auto mode', () => {
  it('turns an article into a new variant', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [{ type: 'thinking', thinking: 'A payment card with a fee.' }, answer()] });
    const { status, events } = await user.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE, url: 'yaycommerce.com/custom-fees/#intro' });
    expect(status).toBe(200);
    expect(events.map((e) => e.type).filter((t) => t !== 'status')).toEqual(['article', 'variant', 'done']);
    expect(events.filter((e) => e.type === 'status').map((e) => e.type === 'status' && e.message)).toEqual(['AI đang lên ý tưởng…', 'AI đang vẽ hình minh họa…']);

    const article = events.find((e) => e.type === 'article');
    expect(article?.type === 'article' && article.article).toMatchObject({ title: 'How to Add Custom Fees to WooCommerce Payment Gateways', url: 'https://yaycommerce.com/custom-fees/' });

    const event = events.find((e) => e.type === 'variant');
    if (event?.type !== 'variant') throw new Error('no variant');
    expect(event.variant).toMatchObject({ origin: 'auto', concept: 'Thẻ thanh toán trắng với phí cộng thêm' });
    expect(event.banner).toMatchObject({ variantCount: 2, currentVariantId: event.variant.id, name: 'How to Add Custom Fees to WooCommerce Payment Gateways', sourceUrl: 'https://yaycommerce.com/custom-fees/' });
    const doc = event.variant.doc;
    // An answer without a colour leaves the first banner in the template's colours.
    expect(doc.background).toBe(banner.variants[0].doc.background);
    expect(titleOf(doc).text).toBe('Add Custom Fees to\nWooCommerce\nPayment Gateways');
    expect(doc.elements.map((e) => e.role)).toEqual(['illustration', 'mark', 'logo', 'title', 'badge']);
    expect(artOf(doc)!.svg).not.toContain("'");

    // The request follows the rules of the current models.
    expect(mock.requests).toHaveLength(1);
    const { body, headers, path } = mock.requests[0];
    expect(path).toContain('/v1/messages');
    expect(headers.authorization).toBe('Bearer test-key');
    expect(String(headers['anthropic-beta'])).toContain('server-side-fallback-2026-07-01');
    expect(body).toMatchObject({ model: 'claude-opus-5-5', stream: true, max_tokens: 32000, fallbacks: 'default' });
    for (const key of ['thinking', 'tool_choice', 'temperature', 'top_p', 'top_k', 'tools', 'betas']) expect(body[key], key).toBeUndefined();
    expect(body.output_config.effort).toBe('medium');
    expect(body.output_config.format.type).toBe('json_schema');
    const schema = body.output_config.format.schema;
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required.sort()).toEqual(['background', 'category', 'concept', 'content_colours', 'marks', 'svg', 'title_lines']);
    // The colours are decided before the drawing, so they come first in the answer.
    expect(Object.keys(schema.properties).indexOf('background')).toBeLessThan(Object.keys(schema.properties).indexOf('svg'));
    expect(schema.properties.category.enum).toEqual(['TOP PICKS', 'TUTORIALS', 'REVIEWS']);
    expect(schema.properties.marks.items.properties.asset.enum).toEqual(['woo-1', 'woo-2', 'woo-3', 'woo-3-white', 'other_brand']);
    expect(JSON.stringify(schema)).not.toMatch(/"(minimum|maximum|minLength|maxLength|minItems|maxItems|pattern)"/);
    expect(body.system).toHaveLength(1);
    expect(body.system[0].cache_control).toEqual({ type: 'ephemeral' });
    const content = body.messages[0].content;
    expect(body.messages).toHaveLength(1);
    expect(content.filter((b: any) => b.type === 'image')).toHaveLength(12);
    // The style pack is cached as one prefix; the article comes after it.
    const cached = content.findLastIndex((b: any) => b.cache_control);
    expect(cached).toBe(content.length - 2);
    const request = content[content.length - 1].text;
    expect(request).toContain('<article>');
    expect(request).toContain('Payment gateways charge a processing fee');
    expect(request).not.toContain('<previous_variants>');

    expect(app.deps.db.get<{ status: string; kind: string; output_tokens: number }>('SELECT status, kind, output_tokens FROM generations WHERE banner_id = ?', banner.id)).toEqual({ status: 'ok', kind: 'auto', output_tokens: 50 });
  });

  it('draws another variant in a new colour without reading the article again', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [answer()] });
    await user.events(`/api/banners/${banner.id}/generate`, { text: ARTICLE });
    mock.reply({ blocks: [answer({ concept: 'Chồng xu vàng cạnh cổng thanh toán', title_lines: ['Charge Extra Fees', 'at Checkout'] })] });
    const { events } = await user.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, {});
    const event = events.find((e) => e.type === 'variant');
    if (event?.type !== 'variant') throw new Error('no variant');
    expect(event.banner.variantCount).toBe(3);
    expect(event.variant.doc.background).not.toBe(banner.variants[0].doc.background);
    expect(titleOf(event.variant.doc).text).toBe('Charge Extra Fees\nat Checkout');
    const request = textOf(mock.requests[1].body.messages[0].content.at(-1).text);
    expect(request).toContain('<previous_variants>');
    expect(request).toContain('Thẻ thanh toán trắng với phí cộng thêm');
    // Both requests share the cached prefix byte for byte.
    expect(JSON.stringify(mock.requests[1].body.messages[0].content.slice(0, -1))).toBe(JSON.stringify(mock.requests[0].body.messages[0].content.slice(0, -1)));
    expect(JSON.stringify(mock.requests[1].body.system)).toBe(JSON.stringify(mock.requests[0].body.system));
  });

  it('can keep the wording and the colours', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [answer()] });
    const first = await user.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE });
    const before = first.events.find((e) => e.type === 'variant');
    if (before?.type !== 'variant') throw new Error('no variant');
    mock.reply({ blocks: [answer({ title_lines: ['Something', 'Else Entirely'], category: 'REVIEWS', concept: 'Khác' })] });
    const { events } = await user.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { keepText: true, keepPalette: true });
    const after = events.find((e) => e.type === 'variant');
    if (after?.type !== 'variant') throw new Error('no variant');
    expect(titleOf(after.variant.doc)).toEqual(titleOf(before.variant.doc));
    expect(after.variant.doc.elements.find((e) => e.role === 'badge')).toEqual(before.variant.doc.elements.find((e) => e.role === 'badge'));
    expect(after.variant.doc.background).toBe(before.variant.doc.background);
    expect(mock.requests[1].body.messages[0].content.at(-1).text).toContain('<fixed_text>');
  });

  it('asks again once when the answer cannot be used', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [{ type: 'text', text: 'Here is your banner!' }] });
    mock.reply({ blocks: [answer()] });
    const ok = await user.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE });
    expect(ok.events.some((e) => e.type === 'variant')).toBe(true);
    expect(ok.events.some((e) => e.type === 'status' && e.message.includes('vẽ lại'))).toBe(true);
    expect(mock.requests).toHaveLength(2);

    const empty = "<svg viewBox='0 0 10 10'><rect width='5' height='5' fill='none'/></svg>";
    mock.reply({ blocks: [answer({ svg: empty })] });
    mock.reply({ blocks: [answer({ svg: empty })] });
    const failed = await user.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, {});
    expect(failed.events.at(-1)).toEqual({ type: 'error', message: 'AI trả về hình minh họa không dùng được (Hình minh họa không có nội dung nhìn thấy được). Hãy bấm tạo lại.' });
    // The second attempt was told what went wrong with the first.
    expect(JSON.stringify(mock.requests.at(-1)!.body.messages[0].content.at(-1))).toContain('Hình minh họa không có nội dung nhìn thấy được');
    expect((await reload(banner.id)).variantCount).toBe(2);

    // An answer cut off for length is not asked for again: it would run out the same way.
    mock.requests.length = 0;
    mock.reply({ blocks: [answer()], stopReason: 'max_tokens' });
    const cut = await user.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, {});
    expect(cut.events.at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('Effort') });
    expect(mock.requests).toHaveLength(1);
    expect(mock.requests[0].body.max_tokens).toBe(32000);
  });

  it('reports a refusal and API failures in plain words', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [], stopReason: 'refusal' });
    const refused = await user.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { text: ARTICLE });
    expect(refused.events.at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('từ chối') });
    expect(mock.requests).toHaveLength(1);

    mock.reply({ error: { status: 401, type: 'authentication_error', message: 'invalid x-api-key' } });
    const auth = await user.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, {});
    expect(auth.events.at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('Cài đặt AI') });

    mock.reply({ error: { status: 404, type: 'not_found_error', message: 'model: claude-opus-5-5' } });
    const missing = await user.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, {});
    expect(missing.events.at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('tên model') });

    const statuses = app.deps.db.all<{ status: string }>('SELECT status FROM generations WHERE banner_id = ? ORDER BY id', banner.id).map((r) => r.status);
    expect(statuses).toEqual(['refusal', 'auth', 'model_not_found']);
    expect((await reload(banner.id)).variantCount).toBe(1);
  });

  it('needs an article', async () => {
    const banner = await newBanner();
    const { events } = await user.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, {});
    expect(events).toEqual([{ type: 'error', message: 'Hãy nhập link bài viết hoặc dán nội dung bài viết.' }]);
    const internal = await user.events<GenerateEvent>(`/api/banners/${banner.id}/generate`, { url: 'http://169.254.169.254/latest/' });
    expect(internal.events).toEqual([{ type: 'error', message: 'Không thể đọc link nội bộ' }]);
    expect(mock.requests).toHaveLength(0);
    expect((await user.json('POST', `/api/banners/${banner.id}/generate`, { nonsense: true })).status).toBe(400);
  });
});

describe('manual mode', () => {
  it('lets the model edit the banner with tools', async () => {
    const banner = await newBanner();
    mock.reply({
      blocks: [
        { type: 'thinking', thinking: 'Recolour, then retitle.' },
        { type: 'text', text: 'Tôi đổi màu nền và tiêu đề nhé.' },
        { type: 'tool_use', id: 'toolu_a', name: 'set_colors', input: { background: '#111827', badge_text: '#111827' } },
        { type: 'tool_use', id: 'toolu_b', name: 'update_element', input: { id: 'title', text: 'Black Friday\nDeals', font_size: 60 } },
      ],
    });
    mock.reply({ blocks: [{ type: 'text', text: 'Xong rồi: nền tối và tiêu đề mới.' }] });
    const { status, events } = await user.events<ChatEvent>(`/api/banners/${banner.id}/chat`, { message: 'Đổi nền sang màu tối và tiêu đề thành Black Friday Deals' });
    expect(status).toBe(200);

    const docs = events.filter((e) => e.type === 'doc');
    expect(docs).toHaveLength(2);
    const last = docs[1].type === 'doc' ? docs[1].doc : null;
    expect(last!.background).toBe('#111827');
    expect(titleOf(last!)).toMatchObject({ text: 'Black Friday\nDeals', fontSize: 60 });
    const reply = events.filter((e) => e.type === 'text').map((e) => (e.type === 'text' ? e.delta : '')).join('');
    expect(reply).toBe('Tôi đổi màu nền và tiêu đề nhé.\n\nXong rồi: nền tối và tiêu đề mới.');
    expect(events.at(-1)).toEqual({ type: 'done' });
    const message = events.find((e) => e.type === 'message');
    if (message?.type !== 'message') throw new Error('no message');
    expect(message.userMessage).toMatchObject({ role: 'user', content: 'Đổi nền sang màu tối và tiêu đề thành Black Friday Deals' });
    expect(message.message).toMatchObject({ role: 'assistant', content: reply });
    expect(message.message.actions).toHaveLength(2);

    // The changes and the conversation are stored.
    const stored = await reload(banner.id);
    expect(stored.variantCount).toBe(1);
    expect(stored.variants[0].doc).toEqual(last);
    // Each change carries the variant's new save time, which the editor uses to refresh thumbnails.
    expect(docs[1].type === 'doc' ? docs[1].updatedAt : null).toBe(stored.variants[0].updatedAt);
    expect(stored.chat.map((m) => m.role)).toEqual(['user', 'assistant']);

    // First request: style pack, then the banner state with a picture, then the user's words.
    const first = mock.requests[0].body;
    expect(first.tools.map((t: any) => t.name)).toEqual(['set_colors', 'update_element', 'draw_illustration', 'add_text', 'add_image', 'find_brand_logo', 'add_shape', 'remove_element']);
    for (const tool of first.tools) {
      expect(tool.eager_input_streaming, tool.name).toBe(true);
      expect(tool.strict, tool.name).toBeUndefined();
      expect(tool.input_schema.type).toBe('object');
    }
    for (const key of ['thinking', 'tool_choice', 'output_config.format']) expect(first[key], key).toBeUndefined();
    expect(first.output_config).toEqual({ effort: 'medium' });
    expect(first.messages).toHaveLength(2);
    const turn = first.messages[1].content;
    expect(turn.map((b: any) => b.type)).toEqual(['text', 'image', 'text']);
    expect(turn[0].text).toContain('"id": "title"');
    expect(turn[2].text).toBe('Đổi nền sang màu tối và tiêu đề thành Black Friday Deals');

    // Second request: the model's turn is echoed as it was, followed by one result per tool call.
    const second = mock.requests[1].body;
    expect(second.messages).toHaveLength(4);
    expect(second.messages[2].role).toBe('assistant');
    expect(second.messages[2].content.map((b: any) => b.type)).toEqual(['thinking', 'text', 'tool_use', 'tool_use']);
    expect(second.messages[2].content[0]).toMatchObject({ thinking: 'Recolour, then retitle.', signature: 'sig_mock' });
    const results = second.messages[3].content;
    expect(results.map((b: any) => [b.type, b.tool_use_id, b.is_error])).toEqual([['tool_result', 'toolu_a', undefined], ['tool_result', 'toolu_b', undefined]]);
  });

  it('continues the conversation with what was said before', async () => {
    const banner = await newBanner();
    mock.reply({ blocks: [{ type: 'text', text: 'Bạn muốn đổi gì trên banner?' }] });
    await user.events(`/api/banners/${banner.id}/chat`, { message: 'Chào bạn' });
    mock.reply({ blocks: [{ type: 'text', text: 'Được.' }] });
    await user.events(`/api/banners/${banner.id}/chat`, { message: 'Badge to hơn chút' });
    const messages = mock.requests[1].body.messages;
    expect(messages.map((m: any) => m.role)).toEqual(['user', 'user', 'assistant', 'user']);
    expect(messages[1].content).toBe('Chào bạn');
    expect(messages[2].content).toBe('Bạn muốn đổi gì trên banner?');
    expect((await reload(banner.id)).chat).toHaveLength(4);
    expect((await user.json('DELETE', `/api/banners/${banner.id}/chat`)).status).toBe(200);
    expect((await reload(banner.id)).chat).toHaveLength(0);
  });

  it('hands invalid tool input back to the model instead of running it', async () => {
    const banner = await newBanner();
    mock.reply({
      blocks: [
        { type: 'tool_use', id: 'toolu_1', name: 'update_element', input: { id: 'title', font_size: 'huge', rotation: 45 } },
        { type: 'tool_use', id: 'toolu_2', name: 'update_element', input: { id: 'no-such-element', x: 10 } },
        { type: 'tool_use', id: 'toolu_3', name: 'launch_rocket', input: {} },
      ],
    });
    mock.reply({ blocks: [{ type: 'tool_use', id: 'toolu_4', name: 'update_element', input: { id: 'title', font_size: 64 } }] });
    mock.reply({ blocks: [{ type: 'text', text: 'Đã tăng cỡ chữ.' }] });
    const { events } = await user.events<ChatEvent>(`/api/banners/${banner.id}/chat`, { message: 'Tiêu đề to hơn' });
    expect(events.filter((e) => e.type === 'doc')).toHaveLength(1);
    const results = mock.requests[1].body.messages.at(-1).content;
    expect(results.map((r: any) => r.is_error)).toEqual([true, true, true]);
    const first = JSON.parse(results[0].content);
    expect(JSON.parse(first.INVALID_JSON)).toEqual({ id: 'title', font_size: 'huge', rotation: 45 });
    expect(first.problems).toContain('font_size');
    expect(titleOf((await reload(banner.id)).variants[0].doc).fontSize).toBe(64);
  });

  it('draws an illustration and shows the model the result', async () => {
    const banner = await newBanner();
    mock.reply({
      blocks: [{ type: 'tool_use', id: 'toolu_d', name: 'draw_illustration', input: { concept: 'Thẻ thanh toán', svg: SAMPLE_SVG, keep_position: false, marks: [{ asset: 'woo-2', x: 30, y: 30, width: 70 }] } }],
    });
    mock.reply({ blocks: [{ type: 'text', text: 'Tôi đã vẽ một thẻ thanh toán.' }] });
    const { events } = await user.events<ChatEvent>(`/api/banners/${banner.id}/chat`, { message: 'Vẽ giúp tôi một thẻ thanh toán' });
    expect(events.some((e) => e.type === 'status' && e.message.includes('vẽ'))).toBe(true);
    const doc = (await reload(banner.id)).variants[0].doc;
    expect(artOf(doc)).toMatchObject({ concept: 'Thẻ thanh toán' });
    expect(doc.elements.find((e) => e.role === 'mark')).toMatchObject({ assetKey: 'woo-2' });
    expect((await reload(banner.id)).variants[0].concept).toBe('Thẻ thanh toán');
    const result = mock.requests[1].body.messages.at(-1).content[0];
    expect(result.content.map((b: any) => b.type)).toEqual(['text', 'image']);
    expect(result.content[1].source.media_type).toBe('image/png');

    // A drawing that cannot be used goes back as an error the model can act on.
    mock.reply({ blocks: [{ type: 'tool_use', id: 'toolu_e', name: 'draw_illustration', input: { concept: 'x', svg: '<svg viewBox="0 0 10 10"><rect width="4" height="4" fill="none"/></svg>', keep_position: true } }] });
    mock.reply({ blocks: [{ type: 'text', text: 'Bản vẽ lỗi, tôi giữ nguyên hình cũ.' }] });
    await user.events<ChatEvent>(`/api/banners/${banner.id}/chat`, { message: 'Vẽ lại' });
    expect(mock.requests.at(-1)!.body.messages.at(-1).content[0].is_error).toBe(true);
    expect(artOf((await reload(banner.id)).variants[0].doc)).toMatchObject({ concept: 'Thẻ thanh toán' });
  });

  it('ignores what a declined model produced when the API fell back to another model', async () => {
    const banner = await newBanner();
    mock.reply({
      blocks: [
        { type: 'thinking', thinking: 'from the first model' },
        { type: 'tool_use', id: 'toolu_old', name: 'set_colors', input: { background: '#ff0000' } },
        { type: 'fallback', from: 'claude-opus-5-5', to: 'claude-opus-4-8' },
        { type: 'thinking', thinking: 'from the fallback model' },
        { type: 'tool_use', id: 'toolu_new', name: 'set_colors', input: { background: '#00aa55' } },
      ],
    });
    mock.reply({ blocks: [{ type: 'text', text: 'Đã đổi sang màu xanh lá.' }] });
    await user.events<ChatEvent>(`/api/banners/${banner.id}/chat`, { message: 'Nền xanh lá' });
    expect((await reload(banner.id)).variants[0].doc.background).toBe('#00aa55');
    const echoed = mock.requests[1].body.messages.at(-2).content;
    expect(echoed.map((b: any) => b.type)).toEqual(['fallback', 'thinking', 'tool_use']);
    expect(echoed[2].id).toBe('toolu_new');
    expect(mock.requests[1].body.messages.at(-1).content.map((r: any) => r.tool_use_id)).toEqual(['toolu_new']);
  });

  it('does not run tools after a refusal or a cut-off answer', async () => {
    const banner = await newBanner();
    const before = banner.variants[0].doc.background;
    mock.reply({ blocks: [{ type: 'tool_use', id: 'toolu_r', name: 'set_colors', input: { background: '#000000' } }], stopReason: 'refusal' });
    const refused = await user.events<ChatEvent>(`/api/banners/${banner.id}/chat`, { message: 'Làm gì đó' });
    expect(refused.events.at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('từ chối') });
    mock.reply({ blocks: [{ type: 'tool_use', id: 'toolu_m', name: 'set_colors', input: { background: '#000000' } }], stopReason: 'max_tokens' });
    const cut = await user.events<ChatEvent>(`/api/banners/${banner.id}/chat`, { message: 'Làm gì đó' });
    expect(cut.events.at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('quá dài') });
    const stored = await reload(banner.id);
    expect(stored.variants[0].doc.background).toBe(before);
    // Nothing changed, so nothing was added to the conversation.
    expect(stored.chat).toHaveLength(0);
  });

  it('stops a model that never finishes', async () => {
    const banner = await newBanner();
    for (let i = 0; i < 8; i++) mock.reply({ blocks: [{ type: 'tool_use', id: `toolu_${i}`, name: 'update_element', input: { id: 'title', x: 80 + i } }] });
    const { events } = await user.events<ChatEvent>(`/api/banners/${banner.id}/chat`, { message: 'Dịch tiêu đề' });
    expect(mock.requests).toHaveLength(8);
    expect(events.at(-1)).toEqual({ type: 'done' });
    const message = events.find((e) => e.type === 'message');
    expect(message?.type === 'message' && message.message.content).toBe('Đã cập nhật banner.');
  });

  it('validates the request and checks who owns the banner', async () => {
    const banner = await newBanner();
    expect((await user.json('POST', `/api/banners/${banner.id}/chat`, { message: '   ' })).status).toBe(400);
    expect((await user.json('POST', '/api/banners/999999/chat', { message: 'hi' })).status).toBe(404);
    expect(mock.requests).toHaveLength(0);
  });
});

describe('reference images in chat', () => {
  it('sends the attached images to the model and keeps them with the message', async () => {
    const banner = await newBanner();
    const png = createCanvas(2400, 1200);
    const ctx = png.getContext('2d');
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 2400, 1200);
    const upload = await user.json<{ file: { id: string; url: string } }>('POST', '/api/files?purpose=upload&name=ref.png', new Uint8Array(png.toBuffer('image/png')));
    expect(upload.status).toBe(201);
    mock.reply({ blocks: [{ type: 'text', text: 'Tôi đã xem hình tham khảo.' }] });
    const { events } = await user.events<ChatEvent>(`/api/banners/${banner.id}/chat`, { message: 'Làm giống hình này', images: [upload.data.file.id] });
    const stored = events.find((e) => e.type === 'message');
    if (stored?.type !== 'message') throw new Error('no message');
    expect(stored.userMessage).toMatchObject({ content: 'Làm giống hình này', images: [upload.data.file.url] });

    const last = mock.requests[0].body.messages.at(-1).content as any[];
    const images = last.filter((b) => b.type === 'image');
    // The banner preview, then the attachment, scaled so its longest side is 1568 px.
    expect(images).toHaveLength(2);
    const attached = await loadImage(Buffer.from(images[1].source.data, 'base64'));
    expect([attached.width, attached.height]).toEqual([1568, 784]);
    expect(last.some((b) => b.type === 'text' && b.text.includes('reference image'))).toBe(true);
    expect(last.at(-1)).toEqual({ type: 'text', text: 'Làm giống hình này' });

    // A message with only an image is allowed; the next turn only mentions the earlier attachment.
    mock.reply({ blocks: [{ type: 'text', text: 'OK' }] });
    await user.events<ChatEvent>(`/api/banners/${banner.id}/chat`, { images: [upload.data.file.id] });
    const second = mock.requests[1].body.messages;
    expect(second.filter((m: any) => typeof m.content === 'string' && m.content.includes('[1 reference image(s) were attached to this message]'))).toHaveLength(1);
    expect((await reload(banner.id)).chat.filter((m) => m.images.length)).toHaveLength(2);
  });

  it('refuses images that are not the user\'s own uploads, and empty messages', async () => {
    const banner = await newBanner();
    // A style file belongs to no user.
    const { events } = await user.events<ChatEvent>(`/api/banners/${banner.id}/chat`, { message: 'xem', images: ['yc-ref-01'] });
    expect(events.at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('hình đính kèm') });
    expect((await user.json('POST', `/api/banners/${banner.id}/chat`, { message: '  ' })).status).toBe(400);
    expect((await user.json('POST', `/api/banners/${banner.id}/chat`, { message: 'x', images: ['a', 'b', 'c', 'd', 'e'] })).status).toBe(400);
  });
});

describe('usage limits', () => {
  it('caps the AI requests a user can make per hour', async () => {
    const limited = await startTestApp({ anthropicUrl: mock.url, env: { AI_HOURLY_LIMIT: '2' } });
    try {
      const s = new Session(limited.url);
      await s.login();
      const banner = (await s.json('POST', '/api/banners', { styleId: 1 })).data.banner;
      for (let i = 0; i < 2; i++) {
        mock.reply({ blocks: [{ type: 'text', text: 'ok' }] });
        expect((await s.events(`/api/banners/${banner.id}/chat`, { message: 'hi' })).status).toBe(200);
      }
      const over = await s.json('POST', `/api/banners/${banner.id}/chat`, { message: 'hi' });
      expect(over.status).toBe(429);
      expect(over.data.error.code).toBe('rate_limited');
    } finally {
      await limited.close();
    }
  });
});
