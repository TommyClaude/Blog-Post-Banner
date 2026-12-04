// Exports the app's data (database and stored files) into one archive to move to another server.
//
//   npm run export-data                 database + files; saved API keys and sign-ins left out
//   npm run export-data -- --with-keys  also the saved API keys (with secret.key, which decrypts them)
//
// Reads DATA_DIR like the server (default: ./data). Safe while the server runs: the database is copied
// with SQLite's VACUUM INTO, which takes a consistent snapshot.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const withKeys = process.argv.includes('--with-keys');
const dataDir = path.resolve(process.env.DATA_DIR ?? 'data');
const dbFile = path.join(dataDir, 'app.db');
if (!fs.existsSync(dbFile)) {
  console.error(`Không tìm thấy cơ sở dữ liệu: ${dbFile}\nHãy chạy lệnh trong thư mục dự án, hoặc đặt DATA_DIR trỏ tới thư mục dữ liệu.`);
  process.exit(1);
}

const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
const name = `banner-data-export-${stamp}`;
const outDir = path.resolve(name);
fs.mkdirSync(outDir, { recursive: true });

// 1. A consistent copy of the database.
const snapshot = path.join(outDir, 'app.db');
const source = new DatabaseSync(dbFile, { readOnly: true });
source.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
source.close();

// 2. Sign-ins never move to another server; saved API keys only when asked for.
const db = new DatabaseSync(snapshot);
db.exec('DELETE FROM sessions');
if (!withKeys) {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'ai_providers'").get();
  if (row) {
    const providers = JSON.parse(row.value);
    for (const p of Object.values(providers)) Object.assign(p, { key: null, keyHint: null });
    db.prepare("UPDATE settings SET value = ? WHERE key = 'ai_providers'").run(JSON.stringify(providers));
  }
}
const count = (sql) => db.prepare(sql).get().n;
const summary = {
  'Người dùng': count('SELECT COUNT(*) AS n FROM users'),
  Style: count('SELECT COUNT(*) AS n FROM styles'),
  Banner: count('SELECT COUNT(*) AS n FROM banners'),
  'Mẫu (variant)': count('SELECT COUNT(*) AS n FROM variants'),
  'Logo thương hiệu': count('SELECT COUNT(*) AS n FROM brand_logos'),
  'File ảnh': count('SELECT COUNT(*) AS n FROM files'),
};
db.exec('VACUUM');
db.close();

// 3. The stored images (uploads, logos, style files, AI pictures).
const filesDir = path.join(dataDir, 'files');
if (fs.existsSync(filesDir)) fs.cpSync(filesDir, path.join(outDir, 'files'), { recursive: true });
if (withKeys && fs.existsSync(path.join(dataDir, 'secret.key'))) fs.copyFileSync(path.join(dataDir, 'secret.key'), path.join(outDir, 'secret.key'));

fs.writeFileSync(
  path.join(outDir, 'README.txt'),
  [
    `Dữ liệu Blog Post Banner, xuất lúc ${new Date().toISOString()}.`,
    '',
    'Chép toàn bộ nội dung thư mục này vào DATA_DIR của server mới (mặc định: thư mục data/)',
    'khi server đang DỪNG, rồi khởi động server. Chi tiết: DEPLOY.md, mục "Chuyển dữ liệu".',
    '',
    withKeys
      ? 'Có kèm API key đã lưu (secret.key). Giữ bí mật bản xuất này.'
      : 'Không kèm API key: nhập lại API key trong mục "Cài đặt AI" sau khi cài đặt.',
    '',
  ].join('\n'),
);

// 4. One archive to send. tar ships with macOS, Linux and Windows 10+.
let archive = `${name}.tar.gz`;
try {
  execFileSync('tar', ['-czf', archive, name], { stdio: 'ignore' });
  fs.rmSync(outDir, { recursive: true, force: true });
} catch {
  archive = null;
}

const size = (p) => {
  const st = fs.statSync(p);
  if (!st.isDirectory()) return st.size;
  return fs.readdirSync(p).reduce((sum, f) => sum + size(path.join(p, f)), 0);
};
console.log('Đã xuất dữ liệu:');
for (const [k, v] of Object.entries(summary)) console.log(`  ${k}: ${v}`);
console.log(withKeys ? '  API key: có kèm (giữ bí mật file này)' : '  API key: không kèm (dev team nhập lại trong Cài đặt AI)');
const result = archive ? path.resolve(archive) : outDir;
console.log(`\nFile gửi cho dev team: ${result} (${(size(result) / 1024 / 1024).toFixed(1)} MB)`);
if (!archive) console.log('Không tìm thấy lệnh tar: hãy nén thư mục trên thành file .zip rồi gửi.');
