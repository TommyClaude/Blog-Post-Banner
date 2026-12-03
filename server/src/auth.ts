// Passwords, sessions and the middleware that guards the API.
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { UserDto, UserRole } from '../../shared/api';
import type { Config } from './config';
import { now, type Db } from './db';
import { forbidden, HttpError } from './http';

export const SESSION_COOKIE = 'bb_session';

const SCRYPT_N = 1 << 15;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 32;

function scrypt(password: string, salt: Buffer, N: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, { N, r, p, maxmem: 128 * N * r * 2 }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [N, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0)) return false;
  const expected = Buffer.from(parts[5], 'base64');
  const actual = await scrypt(password, Buffer.from(parts[4], 'base64'), N, r, p);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export interface UserRow {
  id: number;
  email: string;
  name: string;
  role: UserRole;
  password_hash: string;
  disabled: number;
  created_at: string;
  last_login_at: string | null;
}

export function toUserDto(row: UserRow): UserDto {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    disabled: row.disabled === 1,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

export function createSession(db: Db, userId: number, days: number): { token: string; expires: Date } {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + days * 86_400_000);
  db.run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)', hashToken(token), userId, now(), expires.toISOString());
  db.run('DELETE FROM sessions WHERE expires_at < ?', now());
  return { token, expires };
}

export function destroySession(db: Db, token: string): void {
  db.run('DELETE FROM sessions WHERE token_hash = ?', hashToken(token));
}

export function destroyUserSessions(db: Db, userId: number): void {
  db.run('DELETE FROM sessions WHERE user_id = ?', userId);
}

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function cookieIsSecure(req: Request, config: Config): boolean {
  if (config.cookieSecure === 'always') return true;
  if (config.cookieSecure === 'never') return false;
  return req.secure;
}

export function setSessionCookie(req: Request, res: Response, config: Config, token: string, expires: Date): void {
  res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: cookieIsSecure(req, config), expires, path: '/' });
}

export function clearSessionCookie(req: Request, res: Response, config: Config): void {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure: cookieIsSecure(req, config), path: '/' });
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: UserRow;
  }
}

/** Attach the signed-in user (if any) to the request. */
export function sessionMiddleware(db: Db) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const token = readCookie(req, SESSION_COOKIE);
    if (token) {
      const row = db.get<UserRow & { expires_at: string }>(
        `SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
        hashToken(token),
      );
      if (row && row.expires_at > now() && row.disabled === 0) req.user = row;
    }
    next();
  };
}

export function requireUser(req: Request): UserRow {
  if (!req.user) throw new HttpError(401, 'Bạn cần đăng nhập', 'unauthenticated');
  return req.user;
}

export function requireAdmin(req: Request): UserRow {
  const user = requireUser(req);
  if (user.role !== 'admin') throw forbidden();
  return user;
}

/**
 * Cross-site request forgery guard: browsers send Origin on state-changing
 * requests, and it must name this server.
 */
export function originGuard(req: Request, _res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const origin = req.headers.origin;
  if (origin) {
    let host: string | null = null;
    try {
      host = new URL(origin).host;
    } catch {
      host = null;
    }
    if (!host || host !== req.headers.host) return next(new HttpError(403, 'Yêu cầu bị từ chối (sai nguồn gốc)', 'bad_origin'));
  } else if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin' && req.headers['sec-fetch-site'] !== 'none') {
    return next(new HttpError(403, 'Yêu cầu bị từ chối (sai nguồn gốc)', 'bad_origin'));
  }
  next();
}

/** Fixed-window counter used to slow down password guessing and cap AI usage. */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Record one attempt; returns false when the key is over its limit. */
  take(key: string): boolean {
    const t = Date.now();
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= t) {
      if (this.hits.size > 10_000) this.prune(t);
      this.hits.set(key, { count: 1, resetAt: t + this.windowMs });
      return true;
    }
    entry.count += 1;
    return entry.count <= this.limit;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  private prune(t: number): void {
    for (const [key, entry] of this.hits) if (entry.resetAt <= t) this.hits.delete(key);
  }
}
