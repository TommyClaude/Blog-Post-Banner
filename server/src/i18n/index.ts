// Language of the messages the server sends to the browser. Messages are written
// in Vietnamese; an English interface (header X-Lang: en) gets them translated here,
// at the two places they leave the server: JSON responses and event streams.
import type { NextFunction, Request, Response } from 'express';
import { EN_EXACT, EN_PATTERNS } from './en';

export type Lang = 'vi' | 'en';

export function langOf(req: Request): Lang {
  return req.get('x-lang') === 'en' ? 'en' : 'vi';
}

/** A Vietnamese message in the given language. Unknown messages pass through unchanged. */
export function translate(lang: Lang, message: string): string {
  if (lang !== 'en') return message;
  const exact = EN_EXACT[message];
  if (exact !== undefined) return exact;
  for (const [pattern, english] of EN_PATTERNS) {
    const match = message.match(pattern);
    if (!match) continue;
    return typeof english === 'string' ? message.replace(pattern, english) : english((m) => translate(lang, m), ...match.slice(1));
  }
  return message;
}

/** Translate the `message` fields of a response or an event: top level and under `error`. */
export function translateBody<T>(lang: Lang, body: T): T {
  if (lang !== 'en' || !body || typeof body !== 'object') return body;
  const out = { ...(body as Record<string, unknown>) };
  if (typeof out.message === 'string') out.message = translate(lang, out.message);
  const error = out.error as Record<string, unknown> | undefined;
  if (error && typeof error === 'object' && typeof error.message === 'string') out.error = { ...error, message: translate(lang, error.message) };
  return out as T;
}

/** Translates every JSON response of the request into its language. */
export function languageMiddleware(req: Request, res: Response, next: NextFunction): void {
  const lang = langOf(req);
  res.locals.lang = lang;
  if (lang === 'en') {
    const json = res.json.bind(res);
    res.json = (body?: unknown) => json(translateBody(lang, body));
  }
  next();
}
