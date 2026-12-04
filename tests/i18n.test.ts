// English versions of the server's messages: requests with `X-Lang: en` get them
// translated, other requests keep the Vietnamese text.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BannerDetailDto, GenerateEvent } from '../shared/api';
import { EN_EXACT, EN_PATTERNS } from '../server/src/i18n/en';
import { translate } from '../server/src/i18n';
import { Session, startTestApp, type TestApp } from './helpers/app';
import { startMockAnthropic, type MockAnthropic } from './helpers/mock-anthropic';
import { SAMPLE_SVG } from './helpers/style';

const EN = { 'X-Lang': 'en' };
const ROOT = path.resolve(__dirname, '..');

/** One Vietnamese message for each pattern of EN_PATTERNS, with the English it must become. */
const SAMPLES: Array<[string, string]> = [
  ['Bạn đã dùng hết hạn mức AI của tuần này ($31.20 / $30.00). Hạn mức mới bắt đầu lúc 0h thứ Hai, hoặc nhờ quản trị viên đặt lại.', "You've used up this week's AI allowance ($31.20 / $30.00). It starts again on Monday at 0:00 (Vietnam time), or an administrator can reset it."],
  ['AI trả về hình minh họa không dùng được (SVG có quá nhiều phần tử). Hãy bấm tạo lại.', "AI returned an illustration that can't be used (The SVG has too many elements). Please generate again."],
  ['Dữ liệu không hợp lệ: elements.0.w Too small', 'Invalid data: elements.0.w Too small'],
  ['Thư viện đã có logo cho "Shopify"', 'The library already has a logo for "Shopify"'],
  // parse(): custom zod messages, with and without a path, then any other issue
  ['Dữ liệu không hợp lệ (Màu phải có dạng #rrggbb)', 'Invalid data (Colors must be in #rrggbb format)'],
  ['Dữ liệu không hợp lệ (elements.0.src: Ảnh phải là file đã tải lên hệ thống)', 'Invalid data (elements.0.src: Images must be files uploaded to the app)'],
  ['Dữ liệu không hợp lệ (assets.1.key: Mã chỉ gồm chữ thường, số và dấu gạch ngang)', 'Invalid data (assets.1.key: Keys can only contain lowercase letters, numbers and hyphens)'],
  ['Dữ liệu không hợp lệ (email: Email không hợp lệ)', 'Invalid data (email: Enter a valid email address)'],
  ['Dữ liệu không hợp lệ (password: Mật khẩu cần ít nhất 8 ký tự)', 'Invalid data (password: Password must be at least 8 characters)'],
  ['Dữ liệu không hợp lệ (next: Mật khẩu mới cần ít nhất 8 ký tự)', 'Invalid data (next: New password must be at least 8 characters)'],
  ['Dữ liệu không hợp lệ (name: Tên không được để trống)', "Invalid data (name: Name can't be empty)"],
  ['Dữ liệu không hợp lệ (name: Tên style không được để trống)', "Invalid data (name: Style name can't be empty)"],
  ['Dữ liệu không hợp lệ (apiKey: API key quá ngắn)', 'Invalid data (apiKey: API key is too short)'],
  ['Dữ liệu không hợp lệ (message: Hãy nhập nội dung)', 'Invalid data (message: Please enter a message)'],
  ['Dữ liệu không hợp lệ (elements: Trùng id phần tử: title)', 'Invalid data (elements: Duplicate element ID: title)'],
  ['Dữ liệu không hợp lệ (images: Đính kèm tối đa 4 hình)', 'Invalid data (images: You can attach up to 4 images)'],
  ['Dữ liệu không hợp lệ (role: Invalid option: expected one of "admin"|"user")', 'Invalid data (role: Invalid option: expected one of "admin"|"user")'],
  ['Trùng id phần tử: title', 'Duplicate element ID: title'],
  // docs.ts / svg.ts
  ['Hình minh họa không hợp lệ: SVG lồng quá sâu', 'Invalid illustration: The SVG is nested too deeply'],
  ['Hình minh họa không hợp lệ: SVG có quá nhiều phần tử', 'Invalid illustration: The SVG has too many elements'],
  ['Hình minh họa không hợp lệ: SVG trống', 'Invalid illustration: The SVG is empty'],
  ['Hình minh họa không hợp lệ: SVG quá lớn', 'Invalid illustration: The SVG is too large'],
  ['Hình minh họa không hợp lệ: Không tìm thấy thẻ <svg>', 'Invalid illustration: No <svg> tag found'],
  ['Hình minh họa không hợp lệ: SVG không hợp lệ', 'Invalid illustration: Invalid SVG'],
  ['Hình minh họa không hợp lệ: SVG thiếu viewBox', 'Invalid illustration: The SVG has no viewBox'],
  ['Hình minh họa không hợp lệ: Hình minh họa không có nội dung nhìn thấy được', 'Invalid illustration: The illustration has nothing visible'],
  ['Hình minh họa không hợp lệ: Không vẽ được SVG: Unsupported image type', "Invalid illustration: Couldn't draw the SVG: Unsupported image type"],
  ['Hình minh họa không hợp lệ: something else', 'Invalid illustration: something else'],
  ['Không vẽ được SVG: Unsupported image type', "Couldn't draw the SVG: Unsupported image type"],
  // routes/ai.ts, settings.ts
  ['Bạn đã dùng hết 30 lượt AI trong một giờ. Vui lòng thử lại sau.', "You've used all 30 AI requests for this hour. Please try again later."],
  [
    'ChatGPT (OpenAI) đã dùng hết hạn mức $20 của tháng này. Quản trị viên có thể nâng hạn mức trong mục "Cài đặt AI".',
    'ChatGPT (OpenAI) has used up its monthly limit of $20. An admin can raise the limit in "AI settings".',
  ],
  // routes/styles.ts
  ['Font "Comic Sans" không có trong hệ thống', 'Font "Comic Sans" isn\'t available'],
  ['Trùng mã logo/asset: woo-1', 'Duplicate logo/asset key: woo-1'],
  ['Không tìm thấy file của asset "Woo logo"', 'Couldn\'t find the file of asset "Woo logo"'],
  ['Không tìm thấy ảnh của phần tử "Logo"', 'Couldn\'t find the image of element "Logo"'],
  ['Style này đang được dùng cho 1 banner nên không thể xóa. Bạn có thể lưu trữ (ẩn) style thay vì xóa.', "This style is used by 1 banner, so it can't be deleted. You can archive (hide) the style instead."],
  ['Style này đang được dùng cho 12 banner nên không thể xóa. Bạn có thể lưu trữ (ẩn) style thay vì xóa.', "This style is used by 12 banners, so it can't be deleted. You can archive (hide) the style instead."],
  // ai/article.ts
  ['Trang web từ chối truy cập (mã 403). Bạn có thể dán nội dung bài viết vào ô bên dưới.', 'The website refused access (code 403). You can paste the article text in the box below.'],
  ['Trang web trả về lỗi 500', 'The website returned error 500'],
  // ai/client.ts
  ['Tài khoản API không có quyền dùng model "claude-opus-5-5".', 'This API account doesn\'t have access to the model "claude-opus-5-5".'],
  ['Không tìm thấy model "claude-x". Quản trị viên cần kiểm tra tên model trong mục "Cài đặt AI".', 'Model "claude-x" not found. An admin needs to check the model name in "AI settings".'],
  ['Dịch vụ AI không chấp nhận yêu cầu này (prompt is too long).', "The AI service didn't accept this request (prompt is too long)."],
  // API keys
  ['Chưa có API key của Gemini (Google). Quản trị viên nhập API key trong mục "Cài đặt AI".', 'There\'s no API key for Gemini (Google) yet. An admin can enter one in "AI settings".'],
  ['Chưa có API key của ChatGPT (OpenAI).', "There's no API key for ChatGPT (OpenAI) yet."],
  ['Chưa xác nhận được API key của Claude (Anthropic); không kết nối được hoặc dịch vụ đang lỗi.', "Couldn't confirm the API key for Claude (Anthropic): the connection failed or the service is having problems."],
  ['API key của ChatGPT (OpenAI) hoạt động.', 'The API key for ChatGPT (OpenAI) works.'],
  ['ChatGPT (OpenAI) không chấp nhận API key này (mã 401).', "ChatGPT (OpenAI) didn't accept this API key (code 401)."],
  ['Gemini (Google) trả về lỗi 500; chưa xác nhận được API key.', "Gemini (Google) returned error 500, so the API key couldn't be confirmed."],
  ['Không kết nối được tới Gemini (Google).', "Couldn't connect to Gemini (Google)."],
  // ai/images.ts
  ['ChatGPT (OpenAI) từ chối tạo ảnh cho nội dung này.', 'ChatGPT (OpenAI) declined to create an image for this content.'],
  ['API key của ChatGPT (OpenAI) không hợp lệ. Quản trị viên cần kiểm tra trong mục "Cài đặt AI".', 'The API key for ChatGPT (OpenAI) is invalid. An admin needs to check it in "AI settings".'],
  [
    'Tài khoản ChatGPT (OpenAI) chưa được phép dùng model "gpt-image-2" (Your organization must be verified).',
    'The ChatGPT (OpenAI) account isn\'t allowed to use the model "gpt-image-2" yet (Your organization must be verified).',
  ],
  [
    'Gemini (Google) không có model "gemini-x". Quản trị viên cần kiểm tra tên model trong mục "Cài đặt AI".',
    'Gemini (Google) has no model "gemini-x". An admin needs to check the model name in "AI settings".',
  ],
  [
    'Gói miễn phí của Gemini (Google) không cho dùng model "gemini-3-pro-image" để tạo ảnh. Quản trị viên cần bật thanh toán (billing) cho tài khoản, hoặc bỏ chọn Gemini (Google) khi tạo banner.',
    'Gemini (Google)\'s free tier doesn\'t allow the model "gemini-3-pro-image" for images. An admin needs to turn on billing for the account, or deselect Gemini (Google) when creating banners.',
  ],
  ['Gemini (Google) đang giới hạn tần suất hoặc tài khoản đã hết hạn mức (Quota exceeded).', 'Gemini (Google) is rate limiting requests, or the account has run out of quota (Quota exceeded).'],
  ['ChatGPT (OpenAI) không chấp nhận yêu cầu này (Invalid size (1x1)).', "ChatGPT (OpenAI) didn't accept this request (Invalid size (1x1))."],
  ['ChatGPT (OpenAI) đang gặp sự cố (mã 502). Vui lòng thử lại sau.', 'ChatGPT (OpenAI) is having problems (code 502). Please try again later.'],
  ['Gemini (Google) không trả về ảnh nào; có thể nội dung đã bị bộ lọc an toàn chặn.', "Gemini (Google) didn't return an image; its safety filter may have blocked the content."],
  ['ChatGPT (OpenAI) không trả về ảnh nào.', "ChatGPT (OpenAI) didn't return an image."],
  ['Gemini (Google) không tạo được ảnh (IMAGE_SAFETY).', "Gemini (Google) couldn't create the image (IMAGE_SAFETY)."],
];

describe('translation table', () => {
  it('leaves Vietnamese and unknown messages alone', () => {
    expect(translate('vi', 'Không tìm thấy')).toBe('Không tìm thấy');
    expect(translate('en', 'Không tìm thấy')).toBe('Not found');
    expect(translate('en', 'Something nobody wrote down')).toBe('Something nobody wrote down');
  });

  it('has anchored patterns that each translate a sample message', () => {
    for (const [pattern] of EN_PATTERNS) {
      expect(pattern).toBeInstanceOf(RegExp);
      expect(() => new RegExp(pattern.source, pattern.flags)).not.toThrow();
      expect(pattern.source.startsWith('^'), pattern.source).toBe(true);
      expect(pattern.source.endsWith('$'), pattern.source).toBe(true);
      expect(pattern.flags).not.toContain('g');
      // Each pattern is exercised by a sample that it is the first to match.
      const sample = SAMPLES.find(([vi]) => EN_EXACT[vi] === undefined && EN_PATTERNS.find(([p]) => p.test(vi))?.[0] === pattern);
      expect(sample, `no sample for ${pattern.source}`).toBeDefined();
    }
    for (const [vi, en] of SAMPLES) expect(translate('en', vi), vi).toBe(en);
  });

  it('has no English left in Vietnamese or Vietnamese in English', () => {
    const vietnamese = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;
    for (const en of Object.values(EN_EXACT)) expect(en, en).not.toMatch(vietnamese);
    for (const [, en] of EN_PATTERNS) if (typeof en === 'string') expect(en, en).not.toMatch(vietnamese);
  });

  it('covers every fixed message thrown in the server source', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts')) files.push(full);
      }
    };
    walk(path.join(ROOT, 'server/src'));
    walk(path.join(ROOT, 'shared'));
    const literal = String.raw`(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|\x60((?:[^\x60\\]|\\.)*)\x60)`;
    const calls = new RegExp(String.raw`(?:badRequest|notFound|forbidden|fail|new AiError|new SvgError)\(\s*${literal}|new HttpError\(\s*\d+\s*,\s*${literal}`, 'g');
    const missing: string[] = [];
    let count = 0;
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      for (const m of source.matchAll(calls)) {
        const text = m.slice(1).find((g) => g !== undefined)!.replace(/\\(.)/g, '$1');
        if (text.includes('${')) continue;
        count++;
        if (translate('en', text) === text) missing.push(`${path.relative(ROOT, file)}: ${text}`);
      }
    }
    expect(count).toBeGreaterThan(40);
    expect(missing).toEqual([]);
  });
});

describe('responses with X-Lang: en', () => {
  let mock: MockAnthropic;
  let app: TestApp;
  let admin: Session;

  beforeAll(async () => {
    mock = await startMockAnthropic();
    app = await startTestApp({ anthropicUrl: mock.url });
    admin = new Session(app.url);
    expect(await admin.login()).toBe(200);
  });

  afterAll(async () => {
    await app.close();
    await mock.close();
  });

  const errorOf = async (res: Response) => ((await res.json()) as { error: { message: string; code?: string } }).error;

  it('translates a 404 only when asked', async () => {
    const en = await admin.request('GET', '/api/banners/999999', undefined, EN);
    expect(en.status).toBe(404);
    expect(await errorOf(en)).toEqual({ message: 'Banner not found', code: 'not_found' });

    const vi = await admin.request('GET', '/api/banners/999999');
    expect(vi.status).toBe(404);
    expect((await errorOf(vi)).message).toBe('Không tìm thấy banner');

    const unknown = await admin.request('GET', '/api/no-such-route', undefined, EN);
    expect((await errorOf(unknown)).message).toBe('Not found');
  });

  it('translates validation errors from parse()', async () => {
    const res = await admin.request('POST', '/api/admin/users', { email: 'not-an-email', name: 'Lan', password: 'long-enough-password', role: 'user' }, EN);
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toEqual({ message: 'Invalid data (email: Enter a valid email address)', code: 'invalid_input' });

    // zod's own messages are English already; only the wrapper changes.
    const other = await admin.request('POST', '/api/admin/users', { email: 'lan@example.com', name: 'Lan', password: 'long-enough-password', role: 'owner' }, EN);
    expect((await errorOf(other)).message).toMatch(/^Invalid data \(role: .+\)$/);
  });

  it('translates a wrong-password sign-in', async () => {
    const guest = new Session(app.url);
    const res = await guest.request('POST', '/api/auth/login', { email: 'admin@example.com', password: 'wrong-password' }, EN);
    expect(res.status).toBe(401);
    expect(await errorOf(res)).toEqual({ message: 'Incorrect email or password', code: 'bad_credentials' });
  });

  it('translates a message with the provider name in it', async () => {
    const en = await admin.request('POST', '/api/admin/ai/openai/test', undefined, EN);
    expect(await en.json()).toEqual({ ok: false, message: "There's no API key for ChatGPT (OpenAI) yet." });
    const vi = await admin.request('POST', '/api/admin/ai/openai/test');
    expect(await vi.json()).toEqual({ ok: false, message: 'Chưa có API key của ChatGPT (OpenAI).' });
  });

  it('translates the messages of an event stream', async () => {
    const banner = (await admin.json<{ banner: BannerDetailDto }>('POST', '/api/banners', { styleId: 1 })).data.banner;
    const article = `How to Add Custom Fees to WooCommerce\n\n${'Payment gateways charge a processing fee and many stores pass it on to the customer. '.repeat(12)}`;
    const stream = async (body: unknown) => {
      const res = await admin.request('POST', `/api/banners/${banner.id}/generate`, body, EN);
      expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/);
      return (await res.text())
        .split('\n\n')
        .map((chunk) => chunk.split('\n').find((line) => line.startsWith('data: ')))
        .filter((line): line is string => Boolean(line))
        .map((line) => JSON.parse(line.slice(6)) as GenerateEvent);
    };

    mock.reply({
      blocks: [
        {
          type: 'text',
          text: JSON.stringify({
            title_lines: ['Add Custom Fees to', 'WooCommerce'],
            category: 'TUTORIALS',
            concept: 'A payment card with a fee',
            mark: { asset: 'woo-1', x: 40, y: 20, width: 90 },
            svg: SAMPLE_SVG,
          }),
        },
      ],
    });
    const ok = await stream({ text: article });
    expect(ok.filter((e) => e.type === 'status').map((e) => e.type === 'status' && e.message)).toEqual(['AI is coming up with ideas…', 'AI is drawing the illustration…']);
    expect(ok.at(-1)?.type).toBe('done');

    mock.reply({ error: { status: 401, type: 'authentication_error', message: 'invalid x-api-key' } });
    const failed = await stream({ text: article });
    const error = failed.find((e) => e.type === 'error');
    expect(error?.type === 'error' && error.message).toBe('The Anthropic API key is invalid or has expired. An admin needs to check the API key in "AI settings".');
  });
});
