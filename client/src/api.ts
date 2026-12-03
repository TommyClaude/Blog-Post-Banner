// Thin client for the JSON API and its event streams.
import type { ApiErrorBody, FileDto } from '../../shared/api';
import { currentLang, t } from './i18n';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

let onUnauthorized: (() => void) | null = null;

/** Called when the server says the session is gone, so the app can show the sign-in page. */
export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler;
}

async function toError(res: Response): Promise<ApiError> {
  let message = t('Máy chủ trả về lỗi {status}', { status: res.status });
  let code: string | undefined;
  try {
    const body = (await res.json()) as ApiErrorBody;
    if (body?.error?.message) {
      message = body.error.message;
      code = body.error.code;
    }
  } catch {
    // Not JSON; keep the generic message.
  }
  if (res.status === 401 && code === 'unauthenticated') onUnauthorized?.();
  return new ApiError(message, res.status, code);
}

const offline = () => new ApiError(t('Không kết nối được tới máy chủ. Hãy kiểm tra mạng rồi thử lại.'), 0, 'network');

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { 'X-Lang': currentLang(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw offline();
  }
  if (!res.ok) throw await toError(res);
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),

  /** Upload an image. Style files (logos, sample banners) can only be uploaded by administrators. */
  async upload(file: File, purpose: 'upload' | 'style' = 'upload'): Promise<FileDto> {
    let res: Response;
    try {
      res = await fetch(`/api/files?purpose=${purpose}&name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Lang': currentLang() },
        body: file,
      });
    } catch {
      throw offline();
    }
    if (!res.ok) throw await toError(res);
    return ((await res.json()) as { file: FileDto }).file;
  },

  /** Encode a lossless PNG as a small file: a PNG with fewer colours (as TinyPNG does), or a mozjpeg JPG. */
  async compress(png: Blob, format: 'png' | 'jpg'): Promise<Blob> {
    let res: Response;
    try {
      res = await fetch(`/api/compress/${format}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'image/png', 'X-Lang': currentLang() },
        body: png,
      });
    } catch {
      throw offline();
    }
    if (!res.ok) throw await toError(res);
    return res.blob();
  },

  /** POST a request that is answered with server-sent events; `onEvent` runs for each one. */
  async stream<E>(path: string, body: unknown, onEvent: (event: E) => void, signal?: AbortSignal): Promise<void> {
    let res: Response;
    try {
      res = await fetch(path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Lang': currentLang() },
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw offline();
    }
    if (!res.ok || !res.body || !res.headers.get('content-type')?.startsWith('text/event-stream')) throw await toError(res);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        for (const line of block.split('\n')) {
          if (line.startsWith('data: ')) onEvent(JSON.parse(line.slice(6)) as E);
        }
      }
    }
  },
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return t('Đã xảy ra lỗi. Vui lòng thử lại.');
}
