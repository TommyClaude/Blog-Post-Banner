// Smaller exports. The browser renders the banner as a lossless PNG and the server encodes it:
// - PNG: reduced to a palette of at most 256 colours (libimagequant, the method TinyPNG and pngquant use)
//   with light dithering, which banners of flat colours and soft shadows go through without visible change;
// - JPG: encoded with mozjpeg, about a third smaller than a browser's JPEG at the same look.
import express, { Router } from 'express';
import sharp from 'sharp';
import { requireUser } from '../auth';
import type { Deps } from '../app';
import { badRequest, notFound } from '../http';

/** A 2x export of a 1200 × 628 banner is about 1–3 MB; this leaves room for larger styles. */
const MAX_PNG_BYTES = 25 * 1024 * 1024;
/** Images larger than 4800 × 4800 are not compressed (they are not banners). */
const MAX_PIXELS = 4800 * 4800;
/** libimagequant's target quality (0–100): it uses the fewest colours that reach it. */
const QUALITY = 90;
/** mozjpeg quality: measured on banners, it looks the same as a browser's JPEG at 92. */
const JPEG_QUALITY = 85;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export async function compressPng(png: Buffer): Promise<Buffer> {
  const out = await sharp(png, { limitInputPixels: MAX_PIXELS })
    .png({ palette: true, quality: QUALITY, effort: 10, dither: 1, compressionLevel: 9 })
    .toBuffer();
  // A picture that does not shrink (rare: one already reduced) is sent back as it came.
  return out.length < png.length ? out : png;
}

/** A JPEG made from a lossless PNG (transparent parts on white, as a JPEG has no transparency). */
export async function encodeJpeg(png: Buffer): Promise<Buffer> {
  return sharp(png, { limitInputPixels: MAX_PIXELS }).flatten({ background: '#ffffff' }).jpeg({ quality: JPEG_QUALITY, mozjpeg: true }).toBuffer();
}

export function compressRoutes(_deps: Deps): Router {
  const router = Router();

  // The body is always a PNG; the path says what to answer with.
  router.post('/:format', express.raw({ type: () => true, limit: MAX_PNG_BYTES }), async (req, res) => {
    requireUser(req);
    const format = req.params.format;
    if (format !== 'png' && format !== 'jpg') throw notFound('Không tìm thấy');
    const png = req.body as unknown;
    if (!Buffer.isBuffer(png) || !png.subarray(0, 8).equals(PNG_SIGNATURE)) throw badRequest('Cần gửi một ảnh PNG');
    let out: Buffer;
    try {
      out = format === 'png' ? await compressPng(png) : await encodeJpeg(png);
    } catch {
      throw badRequest('Không nén được ảnh này');
    }
    res.set({ 'Content-Type': format === 'png' ? 'image/png' : 'image/jpeg', 'Content-Length': String(out.length) });
    res.end(out);
  });

  return router;
}
