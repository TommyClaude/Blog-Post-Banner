// First-run data: the administrator account and the built-in YayCommerce style.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from './auth';
import type { Config } from './config';
import { now, type Db } from './db';
import type { FileStore } from './files';
import type { StyleConfig } from '../../shared/schema';
import { YAY_ASSETS, YAY_REFERENCES, yayCommerceConfig, yayPalettes } from './seed/yaycommerce';
import type { Settings } from './settings';
import { createStyle } from './store';

export async function seedAdmin(db: Db, config: Config, log: (message: string) => void = console.log): Promise<void> {
  const { n } = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users')!;
  if (n > 0) return;
  const generated = !config.adminPassword;
  const password = config.adminPassword ?? crypto.randomBytes(9).toString('base64url');
  db.run(
    `INSERT INTO users (email, name, role, password_hash, created_at) VALUES (?, ?, 'admin', ?, ?)`,
    config.adminEmail, 'Quản trị viên', await hashPassword(password), now(),
  );
  if (generated) {
    log(`Đã tạo tài khoản quản trị: ${config.adminEmail} — mật khẩu: ${password}`);
    log('Mật khẩu này chỉ hiển thị một lần. Hãy đổi mật khẩu sau khi đăng nhập, hoặc đặt ADMIN_PASSWORD trước lần chạy đầu tiên.');
  } else {
    log(`Đã tạo tài khoản quản trị: ${config.adminEmail}`);
  }
}

export function seedStyles(db: Db, files: FileStore, config: Config): void {
  const { n } = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM styles')!;
  if (n > 0) return;
  const dir = path.join(config.seedDir, 'yaycommerce');
  for (const file of [...YAY_ASSETS, ...YAY_REFERENCES]) {
    files.create({ id: file.id, data: fs.readFileSync(path.join(dir, file.path)), name: file.name, ownerId: null, purpose: 'style' });
  }
  createStyle(db, {
    name: 'YayCommerce',
    description: 'Banner blog YayCommerce: nền một màu, tiêu đề trắng, category badge và hình minh họa phẳng bên phải.',
    config: yayCommerceConfig(),
  });
}

/**
 * Bring the built-in style of an existing installation up to date. Each step
 * runs once, so what an administrator removes afterwards stays removed.
 */
export function upgradeBuiltInStyles(db: Db, settings: Settings): void {
  if (settings.get('seed_palettes') === '2') return;
  for (const row of db.all<{ id: number; config: string }>('SELECT id, config FROM styles')) {
    const config = JSON.parse(row.config) as StyleConfig;
    // The built-in style is the one that uses the seeded files.
    if (!config.assets.some((a) => a.fileId.startsWith('yc-'))) continue;
    const have = new Set(config.palettes.map((p) => p.background.toLowerCase()));
    const missing = yayPalettes().filter((p) => !have.has(p.background.toLowerCase()));
    if (missing.length === 0) continue;
    config.palettes = [...config.palettes, ...missing].slice(0, 40);
    db.run('UPDATE styles SET config = ?, updated_at = ? WHERE id = ?', JSON.stringify(config), now(), row.id);
  }
  settings.set('seed_palettes', '2');
}
