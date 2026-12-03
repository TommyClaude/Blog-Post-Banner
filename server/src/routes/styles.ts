import { Router } from 'express';
import { z } from 'zod';
import { isKnownFont } from '../../../shared/fonts';
import { fileIdFromUrl, StyleConfig, type BannerDoc } from '../../../shared/schema';
import { requireAdmin, requireUser } from '../auth';
import type { Deps } from '../app';
import type { Db } from '../db';
import type { FileStore } from '../files';
import { badRequest, HttpError, idParam, parse } from '../http';
import { createStyle, getStyle, listStyles, updateStyle } from '../store';

const Name = z.string().trim().min(1, 'Tên style không được để trống').max(80);
const Description = z.string().trim().max(400);

const CreateBody = z.strictObject({
  name: Name,
  description: Description.optional(),
  /** Copy the definition of an existing style instead of starting from a blank one. */
  fromStyleId: z.number().int().positive().optional(),
});

const UpdateBody = z.strictObject({ name: Name, description: Description, config: StyleConfig, archived: z.boolean() });

function blankTemplate(): BannerDoc {
  return {
    version: 1,
    width: 1200,
    height: 628,
    background: '#2563eb',
    elements: [
      {
        id: 'title', type: 'text', role: 'title', name: 'Tiêu đề', x: 80, y: 250, w: 560,
        text: 'Your Blog Post\nTitle Goes Here', fontFamily: 'Poppins', fontWeight: 600, fontSize: 52, lineHeight: 1.2, letterSpacing: 0,
        color: '#ffffff', align: 'left',
      },
      {
        id: 'badge', type: 'badge', role: 'badge', name: 'Category badge', x: 80, y: 500,
        text: 'TUTORIALS', fontFamily: 'Poppins', fontWeight: 600, fontSize: 26, letterSpacing: 0, uppercase: true,
        color: '#2563eb', fill: '#eff6ff', radius: 6, paddingX: 20, paddingTop: 9, paddingBottom: 10,
      },
    ],
  };
}

function blankConfig(): StyleConfig {
  return {
    brief: 'Mô tả phong cách thiết kế của style này: bố cục, kiểu hình minh họa, màu sắc, những điều nên và không nên làm.',
    width: 1200,
    height: 628,
    padding: { top: 80, right: 80, bottom: 80, left: 80 },
    fontFamily: 'Poppins',
    palettes: [{ background: '#2563eb', title: '#ffffff', badgeFill: '#eff6ff', badgeText: '#2563eb' }],
    categories: [{ label: 'TUTORIALS' }, { label: 'NEWS' }],
    assets: [],
    references: [],
    template: blankTemplate(),
    illustration: { x: 660, y: 80, w: 460, h: 468 },
    title: { maxWidth: 560, maxLines: 3 },
  };
}

/** Checks that go beyond the schema: fonts we ship, files that exist, a template that matches the style size. */
function validateConfig(config: StyleConfig, files: FileStore): void {
  if (!isKnownFont(config.fontFamily)) throw badRequest(`Font "${config.fontFamily}" không có trong hệ thống`);
  if (config.template.width !== config.width || config.template.height !== config.height) {
    throw badRequest('Kích thước bố cục mẫu phải trùng với kích thước banner của style');
  }
  const keys = new Set<string>();
  for (const asset of config.assets) {
    if (keys.has(asset.key)) throw badRequest(`Trùng mã logo/asset: ${asset.key}`);
    keys.add(asset.key);
    if (!files.row(asset.fileId)) throw badRequest(`Không tìm thấy file của asset "${asset.name}"`);
  }
  for (const ref of config.references) {
    if (!files.row(ref.fileId)) throw badRequest('Không tìm thấy file của một banner mẫu');
  }
  for (const el of config.template.elements) {
    if ((el.type === 'text' || el.type === 'badge') && !isKnownFont(el.fontFamily)) throw badRequest(`Font "${el.fontFamily}" không có trong hệ thống`);
    if (el.type === 'image') {
      const id = fileIdFromUrl(el.src);
      if (!id || !files.row(id)) throw badRequest(`Không tìm thấy ảnh của phần tử "${el.name ?? el.id}"`);
    }
  }
}

function fileIdsOf(config: StyleConfig): string[] {
  const ids = new Set<string>();
  for (const a of config.assets) ids.add(a.fileId);
  for (const r of config.references) ids.add(r.fileId);
  for (const el of config.template.elements) {
    if (el.type === 'image') {
      const id = fileIdFromUrl(el.src);
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

/** Delete style files that no remaining style or banner refers to. */
function removeUnusedFiles(db: Db, files: FileStore, candidates: string[]): void {
  for (const id of candidates) {
    const row = files.row(id);
    if (!row || row.purpose !== 'style') continue;
    const needle = `%${id}%`;
    const used =
      db.get('SELECT 1 FROM styles WHERE config LIKE ? LIMIT 1', needle) ?? db.get('SELECT 1 FROM variants WHERE doc LIKE ? LIMIT 1', needle);
    if (!used) files.delete(id);
  }
}

export function styleRoutes({ db, files }: Deps): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const user = requireUser(req);
    res.json({ styles: listStyles(db, user.role === 'admin' && req.query.all === '1') });
  });

  router.get('/:id', (req, res) => {
    requireUser(req);
    res.json({ style: getStyle(db, idParam(req)) });
  });

  router.post('/', (req, res) => {
    requireAdmin(req);
    const body = parse(CreateBody, req.body);
    const source = body.fromStyleId ? getStyle(db, body.fromStyleId) : null;
    const style = createStyle(db, {
      name: body.name,
      description: body.description ?? source?.description ?? '',
      config: source ? source.config : blankConfig(),
    });
    res.status(201).json({ style });
  });

  router.put('/:id', (req, res) => {
    requireAdmin(req);
    const id = idParam(req);
    const body = parse(UpdateBody, req.body);
    validateConfig(body.config, files);
    const before = getStyle(db, id);
    const style = updateStyle(db, id, body);
    const kept = new Set(fileIdsOf(style.config));
    removeUnusedFiles(db, files, fileIdsOf(before.config).filter((f) => !kept.has(f)));
    res.json({ style });
  });

  router.delete('/:id', (req, res) => {
    requireAdmin(req);
    const id = idParam(req);
    const style = getStyle(db, id);
    if (style.bannerCount > 0) {
      throw new HttpError(409, `Style này đang được dùng cho ${style.bannerCount} banner nên không thể xóa. Bạn có thể lưu trữ (ẩn) style thay vì xóa.`, 'style_in_use');
    }
    db.run('DELETE FROM styles WHERE id = ?', id);
    removeUnusedFiles(db, files, fileIdsOf(style.config));
    res.json({ ok: true });
  });

  return router;
}
