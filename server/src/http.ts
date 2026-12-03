// Small HTTP helpers: typed errors, body validation and server-sent events.
import { langOf, translateBody } from './i18n';
import type { Request, Response } from 'express';
import { z } from 'zod';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, code?: string) => new HttpError(400, message, code);
export const notFound = (message = 'Không tìm thấy') => new HttpError(404, message, 'not_found');
export const forbidden = (message = 'Bạn không có quyền thực hiện thao tác này') => new HttpError(403, message, 'forbidden');

/** Validate request data; the first problem becomes a 400 with a readable message. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const where = issue.path.length ? `${issue.path.join('.')}: ` : '';
  throw badRequest(`Dữ liệu không hợp lệ (${where}${issue.message})`, 'invalid_input');
}

export function idParam(req: Request, name = 'id'): number {
  const value = Number(req.params[name]);
  if (!Number.isInteger(value) || value <= 0) throw notFound();
  return value;
}

export interface SseStream<E> {
  send(event: E): void;
  /** True once the client went away. */
  readonly closed: boolean;
  /** Aborted when the client goes away, so upstream work can stop. */
  readonly signal: AbortSignal;
  end(): void;
}

/** Start a server-sent event stream. Each event is one JSON object in a "data:" line. */
export function openSse<E>(req: Request, res: Response): SseStream<E> {
  const controller = new AbortController();
  let closed = false;
  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  // Comment lines keep idle connections open through proxies while the model thinks.
  const heartbeat = setInterval(() => {
    if (!closed) res.write(': ping\n\n');
  }, 15000);
  res.on('close', () => {
    if (!closed) {
      closed = true;
      controller.abort();
    }
    clearInterval(heartbeat);
  });
  const lang = langOf(req);
  return {
    send(event) {
      if (!closed) res.write(`data: ${JSON.stringify(translateBody(lang, event))}\n\n`);
    },
    get closed() {
      return closed;
    },
    signal: controller.signal,
    end() {
      clearInterval(heartbeat);
      if (!closed) {
        closed = true;
        res.end();
      }
    },
  };
}
