import { Router } from 'express';
import { z } from 'zod';
import { applyPalette, cloneDoc } from '../../../shared/doc';
import { BannerDoc } from '../../../shared/schema';
import { requireUser } from '../auth';
import type { Deps } from '../app';
import { now } from '../db';
import { cleanDoc } from '../docs';
import { badRequest, idParam, notFound, parse } from '../http';
import { renderDocToPng } from '../render';
import {
  addVariant, createBanner, DEFAULT_BANNER_NAME, getBannerDetail, getBannerRow, getBannerSummary, getStyle, getVariant, listBanners, resetVariant,
  saveVariantDoc,
} from '../store';

const CreateBody = z.strictObject({ styleId: z.number().int().positive(), name: z.string().trim().max(120).optional() });
const PatchBody = z.strictObject({ name: z.string().trim().min(1, 'Tên không được để trống').max(120).optional(), currentVariantId: z.number().int().positive().optional() });
const SaveBody = z.strictObject({ doc: BannerDoc });
const CopyBody = z.strictObject({ fromVariantId: z.number().int().positive() });

const VoteBody = z.strictObject({ vote: z.union([z.literal(-1), z.literal(0), z.literal(1)]) });

export function bannerRoutes({ db }: Deps): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const user = requireUser(req);
    res.json({ banners: listBanners(db, user.id) });
  });

  router.post('/', (req, res) => {
    const user = requireUser(req);
    const body = parse(CreateBody, req.body);
    const style = getStyle(db, body.styleId);
    if (style.archived) throw badRequest('Style này đã được lưu trữ, không thể tạo banner mới');
    // Rotate through the style's palettes so new banners do not all start in the same colour.
    const { n } = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM banners WHERE user_id = ?', user.id)!;
    const palette = style.config.palettes[n % style.config.palettes.length];
    const doc = applyPalette(cloneDoc(style.config.template), palette);
    const id = createBanner(db, { userId: user.id, styleId: style.id, name: body.name || DEFAULT_BANNER_NAME, doc });
    res.status(201).json({ banner: getBannerDetail(db, id, user.id) });
  });

  router.get('/:id', (req, res) => {
    const user = requireUser(req);
    res.json({ banner: getBannerDetail(db, idParam(req), user.id) });
  });

  router.patch('/:id', (req, res) => {
    const user = requireUser(req);
    const id = idParam(req);
    const body = parse(PatchBody, req.body);
    getBannerRow(db, id, user.id);
    if (body.name !== undefined) db.run('UPDATE banners SET name = ?, updated_at = ? WHERE id = ?', body.name, now(), id);
    if (body.currentVariantId !== undefined) {
      const variant = getVariant(db, body.currentVariantId);
      if (!variant || variant.bannerId !== id) throw notFound('Không tìm thấy mẫu');
      db.run('UPDATE banners SET current_variant_id = ?, updated_at = ? WHERE id = ?', variant.id, now(), id);
    }
    res.json({ banner: getBannerSummary(db, id, user.id) });
  });

  router.delete('/:id', (req, res) => {
    const user = requireUser(req);
    const id = idParam(req);
    getBannerRow(db, id, user.id);
    db.run('DELETE FROM banners WHERE id = ?', id);
    res.json({ ok: true });
  });

  // Autosave of the editor.
  router.put('/:id/variants/:variantId', (req, res) => {
    const user = requireUser(req);
    const id = idParam(req);
    const variantId = idParam(req, 'variantId');
    const banner = getBannerRow(db, id, user.id);
    const stored = getVariant(db, variantId);
    if (!stored || stored.bannerId !== id) throw notFound('Không tìm thấy mẫu');
    const style = getStyle(db, banner.style_id);
    const doc = cleanDoc(parse(SaveBody, req.body).doc, style.config.fontFamily, stored.doc);
    res.json({ updatedAt: saveVariantDoc(db, id, variantId, doc) });
  });

  // Duplicate a variant so the original stays untouched.
  router.post('/:id/variants', (req, res) => {
    const user = requireUser(req);
    const id = idParam(req);
    getBannerRow(db, id, user.id);
    const source = getVariant(db, parse(CopyBody, req.body).fromVariantId);
    if (!source || source.bannerId !== id) throw notFound('Không tìm thấy mẫu');
    const variant = addVariant(db, { bannerId: id, origin: 'copy', concept: source.concept, paletteIndex: source.paletteIndex, doc: source.doc, provider: source.provider, model: source.model });
    res.status(201).json({ variant, banner: getBannerSummary(db, id, user.id) });
  });

  // Back to the design the variant was made with: every later edit, by hand or by chat, is undone.
  router.post('/:id/variants/:variantId/reset', (req, res) => {
    const user = requireUser(req);
    const id = idParam(req);
    const variantId = idParam(req, 'variantId');
    getBannerRow(db, id, user.id);
    const variant = getVariant(db, variantId);
    if (!variant || variant.bannerId !== id) throw notFound('Không tìm thấy mẫu');
    res.json({ variant: resetVariant(db, id, variantId), banner: getBannerSummary(db, id, user.id) });
  });

  // The owner's vote on a variant AI designed; 0 takes the vote back.
  router.put('/:id/variants/:variantId/vote', (req, res) => {
    const user = requireUser(req);
    const id = idParam(req);
    const variantId = idParam(req, 'variantId');
    getBannerRow(db, id, user.id);
    const variant = getVariant(db, variantId);
    if (!variant || variant.bannerId !== id) throw notFound('Không tìm thấy mẫu');
    if (variant.origin !== 'auto' || !variant.provider) throw badRequest('Chỉ bình chọn được mẫu do AI thiết kế');
    const { vote } = parse(VoteBody, req.body);
    if (vote === 0) db.run('DELETE FROM variant_votes WHERE variant_id = ?', variantId);
    else {
      db.run(
        `INSERT INTO variant_votes (variant_id, user_id, provider, model, vote, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(variant_id) DO UPDATE SET vote = excluded.vote, updated_at = excluded.updated_at`,
        variantId, user.id, variant.provider, variant.model, vote, now(), now(),
      );
    }
    res.json({ vote });
  });

  router.delete('/:id/variants/:variantId', (req, res) => {
    const user = requireUser(req);
    const id = idParam(req);
    const variantId = idParam(req, 'variantId');
    const banner = getBannerRow(db, id, user.id);
    const variant = getVariant(db, variantId);
    if (!variant || variant.bannerId !== id) throw notFound('Không tìm thấy mẫu');
    if (banner.variant_count <= 1) throw badRequest('Banner cần có ít nhất một mẫu');
    db.tx(() => {
      db.run('DELETE FROM variants WHERE id = ?', variantId);
      if (banner.current_variant_id === variantId) {
        const next = db.get<{ id: number }>('SELECT id FROM variants WHERE banner_id = ? ORDER BY id DESC LIMIT 1', id)!;
        db.run('UPDATE banners SET current_variant_id = ?, updated_at = ? WHERE id = ?', next.id, now(), id);
      }
    });
    res.json({ banner: getBannerSummary(db, id, user.id) });
  });

  router.delete('/:id/chat', (req, res) => {
    const user = requireUser(req);
    const id = idParam(req);
    getBannerRow(db, id, user.id);
    db.run('DELETE FROM chat_messages WHERE banner_id = ?', id);
    res.json({ ok: true });
  });

  return router;
}

const THUMB_SCALES = [0.25, 0.5, 1, 2];

/** Server-rendered PNG of a variant, used for thumbnails and the admin's preview. */
export function variantRoutes({ db, files }: Deps): Router {
  const router = Router();
  const cache = new Map<string, Buffer>();

  router.get('/:id/thumb', async (req, res) => {
    const user = requireUser(req);
    const variant = getVariant(db, idParam(req));
    if (!variant) throw notFound('Không tìm thấy mẫu');
    // Owners see their own banners; administrators may look at anyone's.
    getBannerRow(db, variant.bannerId, user.role === 'admin' ? null : user.id);
    const requested = Number(req.query.scale);
    const scale = THUMB_SCALES.includes(requested) ? requested : 0.5;
    const key = `${variant.id}|${variant.updatedAt}|${scale}`;
    let png = cache.get(key);
    if (!png) {
      png = await renderDocToPng(variant.doc, files, scale);
      if (cache.size >= 300) cache.delete(cache.keys().next().value!);
      cache.set(key, png);
    }
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=31536000, immutable' });
    res.end(png);
  });

  return router;
}
