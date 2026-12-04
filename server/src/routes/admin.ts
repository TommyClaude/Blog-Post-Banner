import { Router } from 'express';
import { z } from 'zod';
import type { AdminBannerDto, AdminUserDto, AdminUsersDto, AiSettingsDto, BrandLookupDto, ModelVotesDto, ProviderId, ProviderSettingsDto, UsageDto } from '../../../shared/api';
import { artProviders, testImageKey } from '../ai/images';
import { monthStart, PROVIDER_IDS, PROVIDERS } from '../settings';
import { addBrandLogo, deleteBrandLogo, listBrandLogos, resolveBrandLogo } from '../brands';
import { fileUrl } from '../../../shared/schema';
import { destroyUserSessions, hashPassword, requireAdmin, toUserDto, type UserRow } from '../auth';
import type { Deps } from '../app';
import { now, type Db } from '../db';
import { badRequest, idParam, notFound, parse } from '../http';
import { listBanners, listVariantMeta } from '../store';
import { userWeeklyLimit, weekStart } from '../limits';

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

type StatsRow = UserRow & {
  banner_count: number;
  variant_count: number;
  ai_request_count: number;
  last_banner_at: string | null;
  spend_reset_at: string | null;
  week_cost: number;
  total_cost: number;
};

const USER_STATS = `
  SELECT u.*,
    (SELECT COUNT(*) FROM banners b WHERE b.user_id = u.id) AS banner_count,
    (SELECT COUNT(*) FROM variants v JOIN banners b ON b.id = v.banner_id WHERE b.user_id = u.id) AS variant_count,
    (SELECT COUNT(*) FROM generations g WHERE g.user_id = u.id) AS ai_request_count,
    (SELECT MAX(b.updated_at) FROM banners b WHERE b.user_id = u.id) AS last_banner_at,
    (SELECT COALESCE(SUM(g.cost_usd), 0) FROM generations g WHERE g.user_id = u.id AND g.created_at >= MAX(?, COALESCE(u.spend_reset_at, ''))) AS week_cost,
    (SELECT COALESCE(SUM(g.cost_usd), 0) FROM generations g WHERE g.user_id = u.id) AS total_cost
  FROM users u`;

const toAdminUser = (row: StatsRow): AdminUserDto => ({
  ...toUserDto(row),
  bannerCount: row.banner_count,
  variantCount: row.variant_count,
  aiRequestCount: row.ai_request_count,
  lastBannerAt: row.last_banner_at,
  weekCostUsd: row.week_cost,
  totalCostUsd: row.total_cost,
  limitResetAt: row.spend_reset_at,
});

function getUser(db: Db, id: number): StatsRow {
  const row = db.get<StatsRow>(`${USER_STATS} WHERE u.id = ?`, weekStart(), id);
  if (!row) throw notFound('Không tìm thấy người dùng');
  return row;
}

function activeAdminCount(db: Db, exceptId: number): number {
  return db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0 AND id != ?`, exceptId)!.n;
}

const Price = z.number().min(0).max(100_000).nullable();

const UserLimit = z.strictObject({ weeklyLimitUsd: z.number().min(0).max(100_000) });

function usersList({ db, settings }: Deps): AdminUsersDto {
  return {
    users: db.all<StatsRow>(`${USER_STATS} ORDER BY u.id`, weekStart()).map(toAdminUser),
    weeklyLimitUsd: userWeeklyLimit(settings),
    weekStart: weekStart(),
  };
}
const UpdateProvider = z.strictObject({
  apiKey: z.string().trim().min(8, 'API key quá ngắn').max(500).nullable().optional(),
  model: z.string().trim().max(100).nullable().optional(),
  compareModel: z.string().trim().max(100).nullable().optional(),
  priceIn: Price.optional(),
  priceOut: Price.optional(),
  budgetUsd: z.number().min(0).max(10_000_000).nullable().optional(),
  quality: z.enum(['standard', 'high']).nullable().optional(),
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).nullable().optional(),
});

const ProviderParam = z.enum(['anthropic', 'openai', 'gemini']);

const ImportLogos = z.strictObject({ names: z.array(z.string().max(80)).min(1).max(20) });

const NewLogo = z.strictObject({
  name: z.string().trim().min(1, 'Tên không được để trống').max(60),
  aliases: z.array(z.string().max(60)).max(10).default([]),
  fileId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
});

interface UsageRow {
  provider: ProviderId;
  requests: number;
  failed: number;
  input_tokens: number;
  output_tokens: number;
  images: number;
  cost_usd: number;
}

const NO_USAGE: UsageDto = { requests: 0, failed: 0, inputTokens: 0, outputTokens: 0, images: 0, costUsd: 0 };

function usageSince(db: Db, since: string): Map<ProviderId, UsageDto> {
  const rows = db.all<UsageRow>(
    `SELECT provider, COUNT(*) AS requests, SUM(status != 'ok') AS failed, SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
            SUM(images) AS images, SUM(cost_usd) AS cost_usd
     FROM generations WHERE created_at >= ? GROUP BY provider`,
    since,
  );
  return new Map(rows.map((r) => [r.provider, { requests: r.requests, failed: r.failed, inputTokens: r.input_tokens, outputTokens: r.output_tokens, images: r.images, costUsd: r.cost_usd }]));
}

async function aiSettings({ db, ai, settings }: Deps): Promise<AiSettingsDto> {
  const since = monthStart();
  const month = usageSince(db, since);
  const total = usageSince(db, '');
  const providers: ProviderSettingsDto[] = [];
  for (const id of PROVIDER_IDS) {
    const info = PROVIDERS[id];
    const saved = settings.provider(id);
    const model = id === 'anthropic' ? ai.model : settings.model(id);
    const prices = settings.prices(id, model);
    const keySource = id === 'anthropic' ? await ai.keySource() : settings.savedKey(id) ? 'saved' : settings.apiKey(id) ? 'env' : null;
    // A unit is what the provider is paid for here: a generated banner, or a picture.
    const unit = db.get<{ cost: number | null }>(
      id === 'anthropic'
        ? `SELECT AVG(cost_usd) AS cost FROM generations WHERE provider = ? AND kind = 'auto' AND status = 'ok' AND cost_usd > 0`
        : `SELECT AVG(cost_usd) AS cost FROM generations WHERE provider = ? AND images > 0 AND status = 'ok' AND cost_usd > 0`,
      id,
    )?.cost ?? null;
    const spent = month.get(id)?.costUsd ?? 0;
    providers.push({
      id,
      label: info.label,
      purpose: info.purpose,
      keySource,
      keyHint: keySource === 'saved' ? saved.keyHint : null,
      model,
      compareModel: settings.compareModel(id, model),
      defaultModel: info.defaultModel,
      // A model set outside the list (through ANTHROPIC_MODEL, for instance) stays selectable.
      models: info.models.some((m) => m.id === model) ? info.models : [...info.models, { id: model, label: `${model} — đang dùng` }],
      priceIn: prices.priceIn,
      priceOut: prices.priceOut,
      customPrice: prices.custom,
      budgetUsd: settings.budget(id),
      quality: settings.quality(id),
      effort: id === 'anthropic' ? (settings.effort() ?? ai.effort) : null,
      defaultBudgetUsd: info.defaultBudgetUsd,
      customBudget: saved.budgetUsd !== null,
      month: month.get(id) ?? NO_USAGE,
      total: total.get(id) ?? NO_USAGE,
      unitCostUsd: unit,
      unitsLeft: unit ? Math.floor(Math.max(0, settings.budget(id) - spent) / unit) : null,
      keyUrl: info.keyUrl,
      billingUrl: info.billingUrl,
    });
  }
  const banners = (from: string) => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM generations WHERE kind = 'auto' AND status = 'ok' AND created_at >= ?`, from)!.n;
  return { providers, bannersMonth: banners(since), bannersTotal: banners(''), chatEnabled: settings.chatEnabled() };
}

/**
 * Every AI model that designs variants, set up now or used before: how many designs it made and how users voted
 * on them. The models set up now come first, in the order of the AI settings.
 */
function modelVotes({ db, ai, settings }: Deps): ModelVotesDto[] {
  const key = (provider: string, model: string | null) => `${provider}:${model ?? ''}`;
  const made = new Map<string, number>();
  for (const row of db.all<{ provider: string; model: string | null; n: number }>(
    `SELECT provider, model, COUNT(*) AS n FROM generations WHERE status = 'ok' AND kind IN ('auto', 'art') AND provider IS NOT NULL GROUP BY provider, model`,
  )) made.set(key(row.provider, row.model), row.n);
  const votes = new Map<string, { up: number; down: number }>();
  for (const row of db.all<{ provider: string; model: string | null; up: number; down: number }>(
    'SELECT provider, model, SUM(vote = 1) AS up, SUM(vote = -1) AS down FROM variant_votes GROUP BY provider, model',
  )) votes.set(key(row.provider, row.model), { up: row.up, down: row.down });

  const out: ModelVotesDto[] = [];
  const seen = new Set<string>();
  const add = (provider: ProviderId, model: string, removed: boolean) => {
    const k = key(provider, model);
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ provider, model, generated: made.get(k) ?? 0, up: votes.get(k)?.up ?? 0, down: votes.get(k)?.down ?? 0, removed });
  };
  for (const o of artProviders(settings, true, ai.model)) add(o.id, o.model, false);
  for (const k of new Set([...made.keys(), ...votes.keys()])) {
    const [provider, model] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
    if (model && (PROVIDER_IDS as readonly string[]).includes(provider)) add(provider as ProviderId, model, true);
  }
  return out;
}

const Features = z.strictObject({ chat: z.boolean() });

export function adminRoutes(deps: Deps): Router {
  const { db, files } = deps;
  const router = Router();
  router.use((req, _res, next) => {
    requireAdmin(req);
    next();
  });

  router.get('/users', (_req, res) => {
    res.json(usersList(deps));
  });

  // The weekly AI spending limit of every user (administrators have none).
  router.put('/users/limit', (req, res) => {
    const { weeklyLimitUsd } = parse(UserLimit, req.body);
    deps.settings.set('user_weekly_limit', String(weeklyLimitUsd));
    res.json(usersList(deps));
  });

  // A user starts the week's limit over: what they spent before now no longer counts.
  router.post('/users/:id/reset-limit', (req, res) => {
    const id = idParam(req);
    getUser(db, id);
    db.run('UPDATE users SET spend_reset_at = ? WHERE id = ?', now(), id);
    res.json({ user: toAdminUser(getUser(db, id)) });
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

  // -- Brand logos the AI places on banners

  router.get('/logos', (_req, res) => {
    res.json({ logos: listBrandLogos(db) });
  });

  router.post('/logos', (req, res) => {
    const body = parse(NewLogo, req.body);
    const file = files.row(body.fileId);
    if (!file || file.purpose !== 'style') throw badRequest('Hãy tải file logo lên trước');
    res.status(201).json({ logo: addBrandLogo(db, { name: body.name, aliases: [...new Set(body.aliases.map((a) => a.trim()).filter(Boolean))], fileId: body.fileId }) });
  });

  router.delete('/logos/:id', (req, res) => {
    deleteBrandLogo(db, files, idParam(req));
    res.json({ ok: true });
  });

  // What the AI would find for a brand name, so an administrator can check before adding a logo.
  router.get('/logos/lookup', async (req, res) => {
    const name = typeof req.query.name === 'string' ? req.query.name.slice(0, 80) : '';
    const found = await resolveBrandLogo(db, files, name);
    const result: BrandLookupDto | null = found ? { name: found.name, source: found.source, url: fileUrl(found.asset.fileId) } : null;
    res.json({ result });
  });

  // Many brands at once: each is looked up like the AI would, and WordPress.org icons are kept in the library.
  router.post('/logos/import', async (req, res) => {
    const { names } = parse(ImportLogos, req.body);
    const results: Array<{ name: string; found: BrandLookupDto | null }> = [];
    for (const name of [...new Set(names.map((n) => n.trim()).filter(Boolean))]) {
      const found = await resolveBrandLogo(db, files, name);
      results.push({ name, found: found ? { name: found.name, source: found.source, url: fileUrl(found.asset.fileId) } : null });
    }
    res.json({ results, logos: listBrandLogos(db) });
  });

  // -- AI providers: keys, models, prices, budgets and what has been spent

  // How users voted on each model's designs.
  router.get('/ai/votes', (_req, res) => {
    res.json({ models: modelVotes(deps) });
  });

  // Registered before PUT '/ai/:provider', which would otherwise take 'features' for a provider.
  // Features of the editor an administrator can switch off for everyone.
  router.put('/ai/features', async (req, res) => {
    const body = parse(Features, req.body);
    deps.settings.setChatEnabled(body.chat);
    res.json(await aiSettings(deps));
  });

  router.get('/ai', async (_req, res) => {
    res.json(await aiSettings(deps));
  });

  router.put('/ai/:provider', async (req, res) => {
    const provider = parse(ProviderParam, req.params.provider);
    deps.settings.update(provider, parse(UpdateProvider, req.body));
    res.json(await aiSettings(deps));
  });

  // Checks the key in use with a request that costs nothing (listing the provider's models).
  router.post('/ai/:provider/test', async (req, res) => {
    const provider = parse(ProviderParam, req.params.provider);
    const label = PROVIDERS[provider].label;
    if (provider !== 'anthropic') {
      const key = deps.settings.apiKey(provider);
      res.json(key ? await testImageKey(provider, key) : { ok: false, message: `Chưa có API key của ${label}.` });
      return;
    }
    if (!(await deps.ai.configured())) {
      res.json({ ok: false, message: `Chưa có API key của ${label}.` });
      return;
    }
    try {
      await deps.ai.sdk().models.list({ limit: 1 });
      res.json({ ok: true, message: `API key của ${label} hoạt động.` });
    } catch (err) {
      const status = (err as { status?: number }).status;
      res.json({ ok: false, message: status === 401 || status === 403 ? `${label} không chấp nhận API key này (mã ${status}).` : `Chưa xác nhận được API key của ${label}; không kết nối được hoặc dịch vụ đang lỗi.` });
    }
  });

  return router;
}
