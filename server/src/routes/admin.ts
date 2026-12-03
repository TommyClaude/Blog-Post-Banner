import { Router } from 'express';
import { z } from 'zod';
import type { AdminBannerDto, AdminUserDto } from '../../../shared/api';
import { destroyUserSessions, hashPassword, requireAdmin, toUserDto, type UserRow } from '../auth';
import type { Deps } from '../app';
import { now, type Db } from '../db';
import { badRequest, idParam, notFound, parse } from '../http';
import { listBanners, listVariantMeta } from '../store';

const Email = z.string().trim().toLowerCase().email('Email không hợp lệ').max(200);
const Password = z.string().min(8, 'Mật khẩu cần ít nhất 8 ký tự').max(200);
const Name = z.string().trim().min(1, 'Tên không được để trống').max(100);
const Role = z.enum(['admin', 'user']);

const CreateUser = z.strictObject({ email: Email, name: Name, password: Password, role: Role });
const UpdateUser = z.strictObject({
  email: Email.optional(),
  name: Name.optional(),
  password: Password.optional(),
  role: Role.optional(),
  disabled: z.boolean().optional(),
});

type StatsRow = UserRow & { banner_count: number; variant_count: number; ai_request_count: number; last_banner_at: string | null };

const USER_STATS = `
  SELECT u.*,
    (SELECT COUNT(*) FROM banners b WHERE b.user_id = u.id) AS banner_count,
    (SELECT COUNT(*) FROM variants v JOIN banners b ON b.id = v.banner_id WHERE b.user_id = u.id) AS variant_count,
    (SELECT COUNT(*) FROM generations g WHERE g.user_id = u.id) AS ai_request_count,
    (SELECT MAX(b.updated_at) FROM banners b WHERE b.user_id = u.id) AS last_banner_at
  FROM users u`;

const toAdminUser = (row: StatsRow): AdminUserDto => ({
  ...toUserDto(row),
  bannerCount: row.banner_count,
  variantCount: row.variant_count,
  aiRequestCount: row.ai_request_count,
  lastBannerAt: row.last_banner_at,
});

function getUser(db: Db, id: number): StatsRow {
  const row = db.get<StatsRow>(`${USER_STATS} WHERE u.id = ?`, id);
  if (!row) throw notFound('Không tìm thấy người dùng');
  return row;
}

function activeAdminCount(db: Db, exceptId: number): number {
  return db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0 AND id != ?`, exceptId)!.n;
}

export function adminRoutes({ db, files }: Deps): Router {
  const router = Router();
  router.use((req, _res, next) => {
    requireAdmin(req);
    next();
  });

  router.get('/users', (_req, res) => {
    res.json({ users: db.all<StatsRow>(`${USER_STATS} ORDER BY u.id`).map(toAdminUser) });
  });

  router.post('/users', async (req, res) => {
    const body = parse(CreateUser, req.body);
    if (db.get('SELECT 1 FROM users WHERE email = ?', body.email)) throw badRequest('Email này đã được dùng cho một tài khoản khác', 'email_taken');
    const { id } = db.run('INSERT INTO users (email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?)', body.email, body.name, body.role, await hashPassword(body.password), now());
    res.status(201).json({ user: toAdminUser(getUser(db, id)) });
  });

  router.patch('/users/:id', async (req, res) => {
    const admin = requireAdmin(req);
    const id = idParam(req);
    const body = parse(UpdateUser, req.body);
    const target = getUser(db, id);

    const losesAdmin = (body.role !== undefined && body.role !== 'admin') || body.disabled === true;
    if (target.role === 'admin' && losesAdmin) {
      if (id === admin.id) throw badRequest('Bạn không thể tự khóa hoặc tự hạ quyền tài khoản của mình');
      if (activeAdminCount(db, id) === 0) throw badRequest('Cần giữ lại ít nhất một quản trị viên đang hoạt động');
    }
    if (body.email && body.email !== target.email.toLowerCase() && db.get('SELECT 1 FROM users WHERE email = ? AND id != ?', body.email, id)) {
      throw badRequest('Email này đã được dùng cho một tài khoản khác', 'email_taken');
    }

    db.run(
      'UPDATE users SET email = ?, name = ?, role = ?, disabled = ? WHERE id = ?',
      body.email ?? target.email, body.name ?? target.name, body.role ?? target.role, (body.disabled ?? target.disabled === 1) ? 1 : 0, id,
    );
    if (body.password) db.run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(body.password), id);
    // A new password or a lock ends the user's existing sessions.
    if ((body.password && id !== admin.id) || body.disabled === true) destroyUserSessions(db, id);
    res.json({ user: toAdminUser(getUser(db, id)) });
  });

  router.delete('/users/:id', (req, res) => {
    const admin = requireAdmin(req);
    const id = idParam(req);
    const target = getUser(db, id);
    if (id === admin.id) throw badRequest('Bạn không thể xóa tài khoản của chính mình');
    if (target.role === 'admin' && activeAdminCount(db, id) === 0) throw badRequest('Cần giữ lại ít nhất một quản trị viên đang hoạt động');
    files.deleteUploadsOf(id);
    // Banners, variants, chat history and sessions go with the user (ON DELETE CASCADE).
    db.run('DELETE FROM users WHERE id = ?', id);
    res.json({ ok: true });
  });

  router.get('/users/:id/banners', (req, res) => {
    const id = idParam(req);
    const user = getUser(db, id);
    const banners: AdminBannerDto[] = listBanners(db, id).map((b) => ({ ...b, variants: listVariantMeta(db, b.id) }));
    res.json({ user: toAdminUser(user), banners });
  });

  return router;
}
