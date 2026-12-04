import { Router } from 'express';
import { z } from 'zod';
import {
  clearSessionCookie, createSession, destroySession, destroyUserSessions, hashPassword, RateLimiter, readCookie, requireUser,
  SESSION_COOKIE, setSessionCookie, toUserDto, verifyPassword, type UserRow,
} from '../auth';
import type { Deps } from '../app';
import type { MyUsageDto } from '../../../shared/api';
import { nextWeekStart, userWeekSpend, userWeeklyLimit } from '../limits';
import { now } from '../db';
import { badRequest, HttpError, parse } from '../http';

const LoginBody = z.strictObject({ email: z.string().trim().min(1).max(200), password: z.string().min(1).max(200) });
const PasswordBody = z.strictObject({ current: z.string().min(1).max(200), next: z.string().min(8, 'Mật khẩu mới cần ít nhất 8 ký tự').max(200) });

// Checked when the email is unknown, so both cases take about the same time.
const DUMMY_HASH = `scrypt$32768$8$1$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(32).toString('base64')}`;

export function authRoutes(deps: Deps): Router {
  const { db, config } = deps;
  const router = Router();
  const loginLimiter = new RateLimiter(10, 15 * 60_000);

  router.post('/login', async (req, res) => {
    const { email, password } = parse(LoginBody, req.body);
    const key = `${req.ip}|${email.toLowerCase()}`;
    if (!loginLimiter.take(key)) throw new HttpError(429, 'Bạn đã thử đăng nhập quá nhiều lần. Vui lòng đợi 15 phút rồi thử lại.', 'rate_limited');
    const row = db.get<UserRow>('SELECT * FROM users WHERE email = ?', email);
    const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !ok) throw new HttpError(401, 'Email hoặc mật khẩu không đúng', 'bad_credentials');
    if (row.disabled) throw new HttpError(403, 'Tài khoản này đã bị khóa. Hãy liên hệ quản trị viên.', 'disabled');
    loginLimiter.reset(key);
    const session = createSession(db, row.id, config.sessionDays);
    db.run('UPDATE users SET last_login_at = ? WHERE id = ?', now(), row.id);
    setSessionCookie(req, res, config, session.token, session.expires);
    res.json({ user: toUserDto({ ...row, last_login_at: now() }) });
  });

  router.post('/logout', (req, res) => {
    const token = readCookie(req, SESSION_COOKIE);
    if (token) destroySession(db, token);
    clearSessionCookie(req, res, config);
    res.json({ ok: true });
  });

  router.get('/me', (req, res) => {
    res.json({ user: req.user ? toUserDto(req.user) : null });
  });

  // The signed-in user's AI spending this week, for the account menu.
  router.get('/usage', (req, res) => {
    const user = requireUser(req);
    const limit = userWeeklyLimit(deps.settings);
    const usage: MyUsageDto = {
      weekCostUsd: userWeekSpend(deps.db, user.id),
      weeklyLimitUsd: user.role === 'admin' || limit <= 0 ? null : limit,
      resetsAt: nextWeekStart(),
    };
    res.json(usage);
  });

  router.post('/password', async (req, res) => {
    const user = requireUser(req);
    const body = parse(PasswordBody, req.body);
    if (!(await verifyPassword(body.current, user.password_hash))) throw badRequest('Mật khẩu hiện tại không đúng', 'bad_credentials');
    db.run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(body.next), user.id);
    // Sign out every other device, then keep this one signed in.
    destroyUserSessions(db, user.id);
    const session = createSession(db, user.id, config.sessionDays);
    setSessionCookie(req, res, config, session.token, session.expires);
    res.json({ ok: true });
  });

  return router;
}
