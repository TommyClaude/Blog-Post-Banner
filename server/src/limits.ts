// Weekly spending limit of each user: what their AI requests cost, estimated as in the AI settings, from the start
// of the week (or from the moment an administrator reset it, if later).
import type { Db } from './db';
import type { Settings } from './settings';

/** Default weekly limit of one user, in USD. */
export const DEFAULT_USER_WEEKLY_LIMIT = 30;

/** Weeks start on Monday at 0:00 Vietnam time (UTC+7), whatever the server's own time zone. */
const WEEK_ZONE_OFFSET_MS = 7 * 60 * 60_000;

/** The start of the current week, as an ISO timestamp (UTC) comparable with the stored ones. */
export function weekStart(now = new Date()): string {
  const local = new Date(now.getTime() + WEEK_ZONE_OFFSET_MS);
  const daysSinceMonday = (local.getUTCDay() + 6) % 7;
  const monday = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - daysSinceMonday);
  return new Date(monday - WEEK_ZONE_OFFSET_MS).toISOString();
}

/** The start of next week: when the week's spending starts over. */
export function nextWeekStart(now = new Date()): string {
  return new Date(Date.parse(weekStart(now)) + 7 * 24 * 60 * 60_000).toISOString();
}

/** The weekly limit in USD; 0 means none. */
export function userWeeklyLimit(settings: Settings): number {
  const saved = Number(settings.get('user_weekly_limit'));
  return settings.get('user_weekly_limit') !== null && Number.isFinite(saved) && saved >= 0 ? saved : DEFAULT_USER_WEEKLY_LIMIT;
}

/** What a user's AI requests have cost since the start of the week, or since their last reset if later. */
export function userWeekSpend(db: Db, userId: number): number {
  const row = db.get<{ cost: number }>(
    `SELECT COALESCE(SUM(g.cost_usd), 0) AS cost FROM generations g JOIN users u ON u.id = g.user_id
     WHERE g.user_id = ? AND g.created_at >= MAX(?, COALESCE(u.spend_reset_at, ''))`,
    userId,
    weekStart(),
  );
  return row?.cost ?? 0;
}

/** The message a user sees once the week's limit is used up; null while there is room. Administrators have no limit. */
export function overUserLimit(db: Db, settings: Settings, user: { id: number; role: string }): string | null {
  if (user.role === 'admin') return null;
  const limit = userWeeklyLimit(settings);
  if (limit <= 0) return null;
  const spent = userWeekSpend(db, user.id);
  if (spent < limit) return null;
  return `Bạn đã dùng hết hạn mức AI của tuần này ($${spent.toFixed(2)} / $${limit.toFixed(2)}). Hạn mức mới bắt đầu lúc 0h thứ Hai, hoặc nhờ quản trị viên đặt lại.`;
}
