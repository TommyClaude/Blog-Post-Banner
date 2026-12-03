import express, { Router } from 'express';
import { requireAdmin, requireUser } from '../auth';
import type { Deps } from '../app';
import { MAX_UPLOAD_BYTES, toFileDto } from '../files';
import { badRequest, notFound } from '../http';

export function fileRoutes({ files }: Deps): Router {
  const router = Router();

  // The image is the raw request body; its original name travels in the query string.
  router.post('/', express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }), (req, res) => {
    const user = requireUser(req);
    const purpose = req.query.purpose === 'style' ? 'style' : 'upload';
    if (purpose === 'style') requireAdmin(req);
    if (!Buffer.isBuffer(req.body)) throw badRequest('Thiếu nội dung file');
    const name = typeof req.query.name === 'string' ? req.query.name : 'image';
    const row = files.create({ data: req.body, name, ownerId: user.id, purpose });
    res.status(201).json({ file: toFileDto(row) });
  });

  router.get('/:id', (req, res) => {
    requireUser(req);
    const id = String(req.params.id);
    const file = /^[A-Za-z0-9_-]{1,64}$/.test(id) ? files.read(id) : null;
    if (!file) throw notFound('Không tìm thấy file');
    res.set({
      'Content-Type': file.mime,
      'Content-Length': String(file.data.length),
      // Stored files never change, and nothing in them may run as a page of this site.
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    });
    res.end(file.data);
  });

  return router;
}
