// Illustrations from image models (OpenAI, Gemini): the requests, and the
// clean-up that turns a returned picture into artwork that can sit on a banner
// (background removed, empty margin trimmed).
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { ArtProviderDto, ProviderId } from '../../../shared/api';
import { PROVIDER_IDS, PROVIDERS, type Settings, type ImageQuality } from '../settings';
import { AiError } from './client';

export type ImageProviderId = Exclude<ProviderId, 'anthropic'>;

/**
 * What can draw, for the editor's choice list: each provider with its main model and, when an
 * administrator set one, its second model for comparison.
 */
export function artProviders(settings: Settings, anthropicConfigured: boolean, anthropicModel: string): ArtProviderDto[] {
  const out: ArtProviderDto[] = [];
  for (const id of PROVIDER_IDS) {
    const kind = id === 'anthropic' ? 'svg' : 'image';
    const configured = id === 'anthropic' ? anthropicConfigured : settings.apiKey(id) !== null;
    const main = id === 'anthropic' ? anthropicModel : settings.model(id);
    out.push({ id, label: PROVIDERS[id].label, model: main, compare: false, kind, configured });
    const compare = settings.compareModel(id, main);
    if (compare) out.push({ id, label: PROVIDERS[id].label, model: compare, compare: true, kind, configured });
  }
  return out;
}

export interface GeneratedImage {
  data: Buffer;
  inputTokens: number;
  outputTokens: number;
}

/** Base URLs can be redirected (to a gateway, or to a stand-in during tests). */
const openAiBase = () => (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const geminiBase = () => (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');

const REQUEST_TIMEOUT_MS = 180_000;

interface ApiFailure {
  status: number;
  message: string;
  code: string;
}

async function postJson(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<{ ok: true; json: any } | ({ ok: false } & ApiFailure)> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (err) {
    if (signal?.aborted) throw new AiError('Đã hủy yêu cầu.', 'aborted');
    throw new AiError(timeout.aborted ? 'Dịch vụ tạo ảnh không trả lời kịp. Vui lòng thử lại.' : 'Không kết nối được tới dịch vụ tạo ảnh. Vui lòng thử lại.', 'connection');
  }
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON: handled below as an error or an empty answer.
  }
  if (res.ok && json) return { ok: true, json };
  const error = json?.error ?? {};
  return { ok: false, status: res.status, message: String(error.message ?? text).slice(0, 300), code: String(error.code ?? error.status ?? error.type ?? '') };
}

/** Turn an HTTP failure of a provider into a message for the user. */
function failure(label: string, model: string, f: ApiFailure): AiError {
  if (f.code === 'moderation_blocked' || /safety|blocked/i.test(f.code)) return new AiError(`${label} từ chối tạo ảnh cho nội dung này.`, 'refusal');
  if (f.status === 401 || (f.status === 403 && /key/i.test(f.message)) || /API key not valid/i.test(f.message)) {
    return new AiError(`API key của ${label} không hợp lệ. Quản trị viên cần kiểm tra trong mục "Cài đặt AI".`, 'auth');
  }
  if (f.status === 403) return new AiError(`Tài khoản ${label} chưa được phép dùng model "${model}" (${f.message}).`, 'permission');
  if (f.status === 404) return new AiError(`${label} không có model "${model}". Quản trị viên cần kiểm tra tên model trong mục "Cài đặt AI".`, 'model_not_found');
  // A limit of 0 is not usage running out: the account's tier does not include this model at all (Gemini's free tier has no image models).
  if (f.status === 429 && /limit:\s*0\b/i.test(f.message)) {
    return new AiError(`Gói miễn phí của ${label} không cho dùng model "${model}" để tạo ảnh. Quản trị viên cần bật thanh toán (billing) cho tài khoản, hoặc bỏ chọn ${label} khi tạo banner.`, 'tier');
  }
  if (f.status === 429) return new AiError(`${label} đang giới hạn tần suất hoặc tài khoản đã hết hạn mức (${f.message}).`, 'rate_limited');
  if (f.status === 400) return new AiError(`${label} không chấp nhận yêu cầu này (${f.message}).`, 'bad_request');
  return new AiError(`${label} đang gặp sự cố (mã ${f.status}). Vui lòng thử lại sau.`, `api_${f.status}`);
}

export async function generateOpenAiImage(apiKey: string, model: string, prompt: string, signal?: AbortSignal, quality: ImageQuality = 'standard'): Promise<GeneratedImage> {
  const label = PROVIDERS.openai.label;
  const body = { model, prompt, n: 1, size: '1024x1024', quality: quality === 'high' ? 'high' : 'medium', output_format: 'png', background: 'transparent' as string | undefined };
  const headers = { Authorization: `Bearer ${apiKey}` };
  let res = await postJson(`${openAiBase()}/images/generations`, headers, body, signal);
  // Not every image model takes a transparent background; an opaque one is removed afterwards.
  if (!res.ok && res.status === 400 && /background|transparent/i.test(res.message)) {
    res = await postJson(`${openAiBase()}/images/generations`, headers, { ...body, background: undefined }, signal);
  }
  if (!res.ok) throw failure(label, model, res);
  const b64 = res.json.data?.[0]?.b64_json;
  if (typeof b64 !== 'string' || !b64) throw new AiError(`${label} không trả về ảnh nào.`, 'invalid_output');
  const usage = res.json.usage ?? {};
  return { data: Buffer.from(b64, 'base64'), inputTokens: Number(usage.input_tokens) || 0, outputTokens: Number(usage.output_tokens) || 0 };
}

export async function generateGeminiImage(apiKey: string, model: string, prompt: string, signal?: AbortSignal, quality: ImageQuality = 'standard'): Promise<GeneratedImage> {
  const label = PROVIDERS.gemini.label;
  const res = await postJson(
    `${geminiBase()}/interactions`,
    { 'x-goog-api-key': apiKey, 'Api-Revision': '2026-05-20' },
    // No mime_type: the service only returns JPEG and rejects a request for anything else. The picture is converted when its background is cut away.
    {
      model,
      input: [{ type: 'text', text: prompt }],
      response_format: { type: 'image', aspect_ratio: '1:1', image_size: '1K' },
      // Gemini's only quality control: how much it thinks before drawing. Left out, each model uses its default.
      ...(quality === 'high' ? { generation_config: { thinking_level: 'high' } } : {}),
      store: false,
    },
    signal,
  );
  if (!res.ok) throw failure(label, model, res);
  let b64: string | null = null;
  for (const step of Array.isArray(res.json.steps) ? res.json.steps : []) {
    for (const block of Array.isArray(step?.content) ? step.content : []) {
      if (block?.type === 'image' && typeof block.data === 'string' && block.data) b64 = block.data;
    }
  }
  if (!b64) {
    const reason = res.json.errors?.[0]?.message;
    throw new AiError(reason ? `${label} không tạo được ảnh (${String(reason).slice(0, 200)}).` : `${label} không trả về ảnh nào; có thể nội dung đã bị bộ lọc an toàn chặn.`, 'invalid_output');
  }
  const usage = res.json.usage ?? {};
  return { data: Buffer.from(b64, 'base64'), inputTokens: Number(usage.total_input_tokens) || 0, outputTokens: Number(usage.total_output_tokens) || 0 };
}

/** Check a key with a request that costs nothing: list the provider's models. */
export async function testImageKey(id: ImageProviderId, apiKey: string): Promise<{ ok: boolean; message: string }> {
  const label = PROVIDERS[id].label;
  try {
    const res =
      id === 'openai'
        ? await fetch(`${openAiBase()}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(20_000) })
        : await fetch(`${geminiBase()}/models?pageSize=1`, { headers: { 'x-goog-api-key': apiKey }, signal: AbortSignal.timeout(20_000) });
    if (res.ok) return { ok: true, message: `API key của ${label} hoạt động.` };
    if (res.status === 400 || res.status === 401 || res.status === 403) return { ok: false, message: `${label} không chấp nhận API key này (mã ${res.status}).` };
    return { ok: false, message: `${label} trả về lỗi ${res.status}; chưa xác nhận được API key.` };
  } catch {
    return { ok: false, message: `Không kết nối được tới ${label}.` };
  }
}

// ---------------------------------------------------------------------------
// Cleaning up a returned picture

/** How far a channel may be from the background colour and still count as background. */
const BACKGROUND_TOLERANCE = 34;
/** From this distance to the background colour on, an edge pixel is fully artwork. */
const SOLID_DISTANCE = 120;
/** Width, in pixels, of the band along the cut whose pixels are partly background. */
const EDGE_BAND = 3;
const MAX_SIDE = 1024;

export interface CleanImage {
  png: Buffer;
  width: number;
  height: number;
  /** Whether a flat background had to be removed (the picture did not come with transparency). */
  removedBackground: boolean;
}

/**
 * Make a returned picture usable as banner artwork: remove a flat background
 * (everything connected to the picture's edge that has the edge's colour), then
 * trim the empty margin.
 */
export async function cleanImage(data: Buffer): Promise<CleanImage> {
  let image;
  try {
    image = await loadImage(data);
  } catch {
    throw new AiError('Ảnh trả về không đọc được.', 'invalid_output');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const w = Math.max(1, Math.round(image.width * scale));
  const h = Math.max(1, Math.round(image.height * scale));
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, w, h);
  const frame = ctx.getImageData(0, 0, w, h);
  const px = frame.data;

  // A picture whose corners are already transparent came with its own alpha channel.
  const corners = [0, w - 1, (h - 1) * w, h * w - 1];
  const transparent = corners.every((i) => px[i * 4 + 3] < 16);
  if (!transparent) {
    // The background colour is what the four corners agree on (their average).
    const ref = [0, 1, 2].map((c) => corners.reduce((sum, i) => sum + px[i * 4 + c], 0) / corners.length);
    const isBackground = (i: number) =>
      Math.abs(px[i * 4] - ref[0]) <= BACKGROUND_TOLERANCE && Math.abs(px[i * 4 + 1] - ref[1]) <= BACKGROUND_TOLERANCE && Math.abs(px[i * 4 + 2] - ref[2]) <= BACKGROUND_TOLERANCE;
    const seen = new Uint8Array(w * h);
    const stack: number[] = [];
    const push = (i: number) => {
      if (!seen[i] && isBackground(i)) {
        seen[i] = 1;
        stack.push(i);
      }
    };
    for (let x = 0; x < w; x++) {
      push(x);
      push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
      push(y * w);
      push(y * w + w - 1);
    }
    while (stack.length) {
      const i = stack.pop()!;
      px[i * 4 + 3] = 0;
      const x = i % w;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (i >= w) push(i - w);
      if (i < w * (h - 1)) push(i + w);
    }
    // The pixels along the cut are a blend of artwork and background (anti-aliasing, soft shadows, compression
    // noise). Within a few pixels of the cut, each pixel keeps only the part that is artwork: its opacity follows
    // how far its colour is from the background, and the background's share is taken out of its colour, so no
    // fringe of the old background shows on another banner colour.
    const near = new Uint8Array(w * h);
    let edge: number[] = [];
    for (let i = 0; i < w * h; i++) if (seen[i]) edge.push(i);
    for (let step = 0; step < EDGE_BAND && edge.length; step++) {
      const next: number[] = [];
      for (const i of edge) {
        const x = i % w;
        for (const n of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < w * (h - 1) ? i + w : -1]) {
          if (n >= 0 && !seen[n] && !near[n]) {
            near[n] = 1;
            next.push(n);
          }
        }
      }
      edge = next;
    }
    for (let i = 0; i < w * h; i++) {
      if (!near[i]) continue;
      const d = Math.max(Math.abs(px[i * 4] - ref[0]), Math.abs(px[i * 4 + 1] - ref[1]), Math.abs(px[i * 4 + 2] - ref[2]));
      const a = Math.min(1, Math.max(0, (d - BACKGROUND_TOLERANCE) / (SOLID_DISTANCE - BACKGROUND_TOLERANCE)));
      if (a >= 1) continue;
      if (a <= 0.04) {
        px[i * 4 + 3] = 0;
        continue;
      }
      for (let c = 0; c < 3; c++) px[i * 4 + c] = Math.max(0, Math.min(255, Math.round((px[i * 4 + c] - (1 - a) * ref[c]) / a)));
      px[i * 4 + 3] = Math.round(px[i * 4 + 3] * a);
    }
  }

  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] > 12) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) throw new AiError('Ảnh trả về trống.', 'invalid_output');
  ctx.putImageData(frame, 0, 0);
  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const out = createCanvas(cw, ch);
  out.getContext('2d').drawImage(canvas, minX, minY, cw, ch, 0, 0, cw, ch);
  return { png: out.toBuffer('image/png'), width: cw, height: ch, removedBackground: !transparent };
}

/** The request sent to an image model. */
/**
 * The style definition without what it says about logos. Image models draw any logo they are told about,
 * in whatever version they remember (the old WooCommerce speech bubble, for one); the tool adds the real marks itself.
 */
export function briefForPictures(brief: string): string {
  return brief
    .split(/\n\s*\n/)
    .filter((paragraph) => !/logo|woo|shopify|brand mark|thương hiệu/i.test(paragraph))
    .join('\n\n')
    .trim();
}

export function imagePrompt(input: { title: string; excerpt: string; brief: string; background: string; note?: string }): string {
  const brief = briefForPictures(input.brief);
  const parts = [
    'Create one illustration for the header banner of a blog post. It will be cut out and placed on the right half of the banner, next to the title.',
    `Blog post: "${input.title}".${input.excerpt ? ` ${input.excerpt}` : ''}`,
    input.note ? `What the designer asks for: ${input.note}` : '',
    brief ? `House style of the blog (follow what it says about illustrations; ignore what it says about layout, title and badge):\n${brief}` : '',
    'Keep it simple and calm. Exactly one main subject: a large white rounded card, browser window or storefront, drawn with only a few elements inside it (rounded grey bars for text, two to four simple flat icons or product shapes). Around it at most three small details (for example an arrow, a parcel, a check mark), nothing else. No crowds of small objects, no floating gears, documents, sparkles or confetti scattered around, no second scene. Generous empty space around and inside the subject.',
    'Look: modern flat vector illustration in the manner of SaaS and e-commerce websites. Large surfaces white or very light, soft pale shadows, two or three saturated accent colours. Clean geometric shapes, no outlines, no gradients, no 3D rendering, no photo-realism, no people.',
    'Composition: a single compact group centred in a square frame, filling about 75% of it, with empty margin on all sides. Nothing may touch the edge of the frame.',
    `Background: one perfectly flat, uniform colour ${input.background} covering the whole frame, with no gradient, texture, vignette, floor, frame or shadow on it. (If you can output transparency, make the background transparent instead.) The illustration must read clearly on ${input.background}; do not fill large shapes with that colour.`,
    'No logos of any kind: never draw the WooCommerce logo (neither the purple speech bubble with "Woo" nor any "woo" lettering), the Shopify bag, WordPress or any other brand mark, and no app icons that stand for a brand. The banner adds the official logos itself. Also no text, letters, numbers, prices or watermarks.',
  ];
  return parts.filter(Boolean).join('\n\n');
}
