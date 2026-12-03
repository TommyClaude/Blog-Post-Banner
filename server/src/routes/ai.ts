import { Router } from 'express';
import { z } from 'zod';
import type { ArtworkEvent, ChatEvent, GenerateEvent } from '../../../shared/api';
import { BannerDoc } from '../../../shared/schema';
import { ArtworksBody, placeCandidate, runArtworks } from '../ai/artworks';
import { AiError } from '../ai/client';
import { SvgError } from '../svg';
import { ChatBody, runChat } from '../ai/chat';
import { GenerateBody, runGenerate } from '../ai/generate';
import { RateLimiter, requireUser } from '../auth';
import type { Deps } from '../app';
import { HttpError, idParam, openSse, parse } from '../http';
import { getArtwork, getBannerRow, getStyle } from '../store';
import { badRequest } from '../http';

/** The AI endpoints of a banner. Both answer with a stream of server-sent events. */
export function aiRoutes(deps: Deps): Router {
  const router = Router();
  const limiter = new RateLimiter(deps.config.ai.hourlyLimit, 60 * 60_000);
  // One AI request per banner at a time: two would overwrite each other's changes.
  const busy = new Set<number>();
  const artBusy = new Set<number>();

  /** Checks that must fail as ordinary HTTP errors, before the event stream opens. */
  async function admit(userId: number, bannerId: number): Promise<void> {
    getBannerRow(deps.db, bannerId, userId);
    await deps.ai.requireConfigured();
    const over = deps.settings.overBudget('anthropic');
    if (over) throw new HttpError(429, over, 'budget_exceeded');
    if (busy.has(bannerId)) throw new HttpError(409, 'AI đang xử lý banner này. Vui lòng đợi xong rồi thử lại.', 'busy');
    if (!limiter.take(String(userId))) {
      throw new HttpError(429, `Bạn đã dùng hết ${deps.config.ai.hourlyLimit} lượt AI trong một giờ. Vui lòng thử lại sau.`, 'rate_limited');
    }
  }

  router.post('/:id/generate', async (req, res) => {
    const user = requireUser(req);
    const bannerId = idParam(req);
    const body = parse(GenerateBody, req.body);
    await admit(user.id, bannerId);
    busy.add(bannerId);
    try {
      await runGenerate(deps, user, bannerId, body, openSse<GenerateEvent>(req, res));
    } finally {
      busy.delete(bannerId);
    }
  });

  router.post('/:id/chat', async (req, res) => {
    const user = requireUser(req);
    const bannerId = idParam(req);
    const body = parse(ChatBody, req.body);
    await admit(user.id, bannerId);
    busy.add(bannerId);
    try {
      await runChat(deps, user, bannerId, body, openSse<ChatEvent>(req, res));
    } finally {
      busy.delete(bannerId);
    }
  });

  router.post('/:id/artworks', async (req, res) => {
    const user = requireUser(req);
    const bannerId = idParam(req);
    const body = parse(ArtworksBody, req.body);
    getBannerRow(deps.db, bannerId, user.id);
    const available = new Set<string>();
    if (await deps.ai.configured()) available.add('anthropic');
    for (const id of ['openai', 'gemini'] as const) if (deps.settings.apiKey(id)) available.add(id);
    const missing = body.providers.filter((p) => !available.has(p));
    if (missing.length) throw new HttpError(503, 'Nhà cung cấp AI được chọn chưa có khóa API. Quản trị viên nhập khóa trong mục "Cài đặt AI".', 'ai_not_configured');
    if (artBusy.has(bannerId)) throw new HttpError(409, 'AI đang vẽ hình cho banner này. Vui lòng đợi xong rồi thử lại.', 'busy');
    // Every provider asked counts as one AI request.
    for (let i = 0; i < new Set(body.providers).size; i++) {
      if (!limiter.take(String(user.id))) {
        throw new HttpError(429, `Bạn đã dùng hết ${deps.config.ai.hourlyLimit} lượt AI trong một giờ. Vui lòng thử lại sau.`, 'rate_limited');
      }
    }
    artBusy.add(bannerId);
    try {
      await runArtworks(deps, user, bannerId, body, openSse<ArtworkEvent>(req, res));
    } finally {
      artBusy.delete(bannerId);
    }
  });

  // Returns the given document with a candidate placed on it. Nothing is saved: the editor takes the result as an edit.
  router.post('/:id/artworks/:artworkId/place', (req, res) => {
    const user = requireUser(req);
    const bannerId = idParam(req);
    const banner = getBannerRow(deps.db, bannerId, user.id);
    const artwork = getArtwork(deps.db, bannerId, idParam(req, 'artworkId'));
    const { doc } = parse(z.strictObject({ doc: BannerDoc }), req.body);
    try {
      res.json({ doc: BannerDoc.parse(placeCandidate(deps, doc, getStyle(deps.db, banner.style_id).config, artwork)) });
    } catch (err) {
      if (err instanceof SvgError || err instanceof AiError) throw badRequest(err.message);
      throw err;
    }
  });

  router.delete('/:id/artworks/:artworkId', (req, res) => {
    const user = requireUser(req);
    const bannerId = idParam(req);
    getBannerRow(deps.db, bannerId, user.id);
    const artwork = getArtwork(deps.db, bannerId, idParam(req, 'artworkId'));
    deps.db.run('DELETE FROM artworks WHERE id = ?', artwork.id);
    // A picture may already be on a banner, so its file stays; the preview of vector artwork is not used anywhere else.
    if (artwork.kind === 'svg') deps.files.delete(artwork.preview_file_id);
    res.json({ ok: true });
  });

  return router;
}
