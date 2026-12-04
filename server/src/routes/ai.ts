import { Router } from 'express';
import type { ChatEvent, GenerateEvent } from '../../../shared/api';
import { ChatBody, runChat } from '../ai/chat';
import { GenerateBody, runGenerate } from '../ai/generate';
import { RateLimiter, requireUser, type UserRow } from '../auth';
import { overUserLimit } from '../limits';
import type { Deps } from '../app';
import { HttpError, idParam, openSse, parse } from '../http';
import { langOf } from '../i18n';
import { getBannerRow } from '../store';

/** The AI endpoints of a banner. Both answer with a stream of server-sent events. */
export function aiRoutes(deps: Deps): Router {
  const router = Router();
  const limiter = new RateLimiter(deps.config.ai.hourlyLimit, 60 * 60_000);
  // One AI request per banner at a time: two would overwrite each other's changes.
  const busy = new Set<number>();

  /** Checks that must fail as ordinary HTTP errors, before the event stream opens. */
  async function admit(user: UserRow, bannerId: number): Promise<void> {
    const userId = user.id;
    getBannerRow(deps.db, bannerId, userId);
    await deps.ai.requireConfigured();
    const over = deps.settings.overBudget('anthropic');
    if (over) throw new HttpError(429, over, 'budget_exceeded');
    const spent = overUserLimit(deps.db, deps.settings, user);
    if (spent) throw new HttpError(429, spent, 'user_limit_reached');
    if (busy.has(bannerId)) throw new HttpError(409, 'AI đang xử lý banner này. Vui lòng đợi xong rồi thử lại.', 'busy');
    if (!limiter.take(String(userId))) {
      throw new HttpError(429, `Bạn đã dùng hết ${deps.config.ai.hourlyLimit} lượt AI trong một giờ. Vui lòng thử lại sau.`, 'rate_limited');
    }
  }

  router.post('/:id/generate', async (req, res) => {
    const user = requireUser(req);
    const bannerId = idParam(req);
    const body = parse(GenerateBody, req.body);
    await admit(user, bannerId);
    busy.add(bannerId);
    try {
      await runGenerate(deps, user, bannerId, body, openSse<GenerateEvent>(req, res), langOf(req));
    } finally {
      busy.delete(bannerId);
    }
  });

  router.post('/:id/chat', async (req, res) => {
    const user = requireUser(req);
    if (!deps.settings.chatEnabled()) throw new HttpError(403, 'Quản trị viên đã tắt tính năng Chat với AI', 'chat_disabled');
    const bannerId = idParam(req);
    const body = parse(ChatBody, req.body);
    await admit(user, bannerId);
    busy.add(bannerId);
    try {
      await runChat(deps, user, bannerId, body, openSse<ChatEvent>(req, res));
    } finally {
      busy.delete(bannerId);
    }
  });

  return router;
}
