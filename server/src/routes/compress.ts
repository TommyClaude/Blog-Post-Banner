// Smaller PNG exports: the browser renders the banner, the server reduces it to a palette of at most 256
// colours (libimagequant, the method TinyPNG and pngquant use) with light dithering, which banners of flat
// colours and soft shadows go through without visible change.
import express, { Router } from 'express';
import sharp from 'sharp';
import { requireUser } from '../auth';
import type { Deps } from '../app';
import { badRequest } from '../http';

/** A 2x export of a 1200 × 628 banner is about 1–3 MB; this leaves room for larger styles. */
const MAX_PNG_BYTES = 25 * 1024 * 1024;
/** Images larger than 4800 × 4800 are not compressed (they are not banners). */
const MAX_PIXELS = 4800 * 4800;
/** libimagequant's target quality (0–100): it uses the fewest colours that reach it. */
const QUALITY = 90;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export async function compressPng(png: Buffer): Promise<Buffer> {
  const out = await sharp(png, { limitInputPixels: MAX_PIXELS })
    .png({ palette: true, quality: QUALITY, effort: 10, dither: 1, compressionLevel: 9 })
    .toBuffer();
  // A picture that does not shrink (rare: one already reduced) is sent back as it came.
  return out.length < png.length ? out : png;
}

export function compressRoutes(_deps: Deps): Router {
  const router = Router();

  router.post('/png', express.raw({ type: () => true, limit: MAX_PNG_BYTES }), async (req, res) => {
    requireUser(req);
    const png = req.body as unknown;
    if (!Buffer.isBuffer(png) || !png.subarray(0, 8).equals(PNG_SIGNATURE)) throw badRequest('Cần gửi một ảnh PNG');
    let out: Buffer;
    try {
      out = await compressPng(png);
    } catch {
      throw badRequest('Không nén được ảnh này');
    }
    res.set({ 'Content-Type': 'image/png', 'Content-Length': String(out.length), 'X-Original-Size': String(png.length) });
    res.end(out);
  });

  return router;
}
