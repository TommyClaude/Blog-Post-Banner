// First-run data: the administrator account and the built-in YayCommerce style.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from './auth';
import type { Config } from './config';
import { now, type Db } from './db';
import type { FileStore } from './files';
import { YAY_ASSETS, YAY_REFERENCES, yayCommerceConfig } from './seed/yaycommerce';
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
