// Stored images: uploads, style assets and reference banners. Bytes live on disk
// under <data>/files, metadata in the `files` table.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { imageSize } from 'image-size';
import type { FileDto } from '../../shared/api';
import { fileUrl } from '../../shared/schema';
import { now, type Db } from './db';
import { badRequest } from './http';
import type { FileSource } from './render';
import { sanitizeSvg, SvgError } from './svg';

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_SIDE = 10_000;

export interface FileRow {
  id: string;
  owner_id: number | null;
  purpose: 'style' | 'upload';
  mime: string;
  size: number;
  width: number;
  height: number;
  name: string;
  created_at: string;
}

export function toFileDto(row: FileRow): FileDto {
  return { id: row.id, url: fileUrl(row.id), name: row.name, mime: row.mime, width: row.width, height: row.height };
}

function sniffRaster(data: Buffer): string | null {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.length >= 12 && data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function looksLikeSvg(data: Buffer): boolean {
  const head = data.toString('utf8', 0, Math.min(data.length, 2048)).trimStart();
  return head.startsWith('<svg') || ((head.startsWith('<?xml') || head.startsWith('<!--') || head.startsWith('<!DOCTYPE')) && head.includes('<svg'));
}

export class FileStore implements FileSource {
  private cache = new Map<string, { data: Buffer; mime: string }>();
  private cacheBytes = 0;

  constructor(
    private readonly db: Db,
    private readonly dir: string,
  ) {
    fs.mkdirSync(dir, { recursive: true });
  }

  private pathOf(id: string): string {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw badRequest('Mã file không hợp lệ');
    return path.join(this.dir, id);
  }

  row(id: string): FileRow | undefined {
    return this.db.get<FileRow>('SELECT * FROM files WHERE id = ?', id);
  }

  read(id: string): { data: Buffer; mime: string } | null {
    const cached = this.cache.get(id);
    if (cached) return cached;
    const row = this.row(id);
    if (!row) return null;
    let data: Buffer;
    try {
      data = fs.readFileSync(this.pathOf(id));
    } catch {
      return null;
    }
    const entry = { data, mime: row.mime };
    if (data.length <= 2 * 1024 * 1024) {
      if (this.cacheBytes > 48 * 1024 * 1024) {
        this.cache.clear();
        this.cacheBytes = 0;
      }
      this.cache.set(id, entry);
      this.cacheBytes += data.length;
    }
    return entry;
  }

  /** Validate an image and store it. SVG uploads are sanitized before they are written. */
  create(input: { data: Buffer; name: string; ownerId: number | null; purpose: 'style' | 'upload'; id?: string }): FileRow {
    let { data } = input;
    if (data.length === 0) throw badRequest('File trống');
    if (data.length > MAX_UPLOAD_BYTES) throw badRequest('File quá lớn (tối đa 8 MB)');

    let mime = sniffRaster(data);
    let width = 0;
    let height = 0;
    if (mime) {
      try {
        const size = imageSize(data);
        width = size.width ?? 0;
        height = size.height ?? 0;
      } catch {
        throw badRequest('Không đọc được ảnh');
      }
    } else if (looksLikeSvg(data)) {
      try {
        const clean = sanitizeSvg(data.toString('utf8'));
        data = Buffer.from(clean.svg, 'utf8');
        mime = 'image/svg+xml';
        width = Math.round(clean.viewBox.w);
        height = Math.round(clean.viewBox.h);
      } catch (err) {
        throw badRequest(err instanceof SvgError ? err.message : 'SVG không hợp lệ');
      }
    } else {
      throw badRequest('Chỉ hỗ trợ ảnh PNG, JPEG, WebP hoặc SVG');
    }
    if (!(width > 0 && height > 0) || width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) throw badRequest('Kích thước ảnh không hợp lệ');

    const id = input.id ?? crypto.randomBytes(12).toString('base64url');
    fs.writeFileSync(this.pathOf(id), data);
    const name = input.name.replace(/[\u0000-\u001f]/g, '').slice(0, 120) || 'image';
    this.db.run(
      `INSERT INTO files (id, owner_id, purpose, mime, size, width, height, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET mime = excluded.mime, size = excluded.size, width = excluded.width, height = excluded.height, name = excluded.name`,
      id, input.ownerId, input.purpose, mime, data.length, width, height, name, now(),
    );
    this.cache.delete(id);
    return this.row(id)!;
  }

  delete(id: string): void {
    this.db.run('DELETE FROM files WHERE id = ?', id);
    this.cache.delete(id);
    try {
      fs.unlinkSync(this.pathOf(id));
    } catch {
      // Already gone.
    }
  }

  /** Remove the uploads of a user who is being deleted. */
  deleteUploadsOf(userId: number): void {
    for (const row of this.db.all<{ id: string }>(`SELECT id FROM files WHERE owner_id = ? AND purpose = 'upload'`, userId)) this.delete(row.id);
  }
}
