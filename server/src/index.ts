// Server entry point.
import path from 'node:path';
import { envProxyActive } from './ai/article';
import { AiService } from './ai/client';
import { createApp, DEV_CLIENT_PORT, hasBuiltClient } from './app';
import { loadConfig } from './config';
import { openDb } from './db';
import { FileStore } from './files';
import { backfillCosts, refreshPluginIcons, seedAdmin, seedStyles, upgradeBuiltInStyles } from './seed';
import { Settings } from './settings';

const config = loadConfig();
const db = openDb(path.join(config.dataDir, 'app.db'));
const files = new FileStore(db, path.join(config.dataDir, 'files'));
await seedAdmin(db, config);
const settings = new Settings(db, config.dataDir);
seedStyles(db, files, config);
upgradeBuiltInStyles(db, settings, files, config);
backfillCosts(db, settings);
// In the background: a slow or unreachable WordPress.org must not hold up the server's start.
void refreshPluginIcons(db, settings, files);

// Node reads NODE_USE_ENV_PROXY before it loads an --env-file, so a value that only lives in .env never takes effect.
if (process.env.NODE_USE_ENV_PROXY === '1' && !envProxyActive()) {
  console.log('NODE_USE_ENV_PROXY=1 chưa có hiệu lực: Node chỉ đọc biến này lúc khởi động, nên đặt trong file .env là quá muộn (cần Node 22.21 trở lên). Hãy đặt biến trong môi trường của tiến trình, ví dụ: NODE_USE_ENV_PROXY=1 npm start');
}

const ai = new AiService(config.ai, undefined, settings);
const app = createApp({ db, files, config, ai, settings });
const server = app.listen(config.port, config.host, () => {
  const host = config.host === '0.0.0.0' ? 'localhost' : config.host;
  // Without a built client the pages come from the Vite dev server, so that is the address to open.
  if (hasBuiltClient(config)) console.log(`Blog Post Banner đang chạy tại http://${host}:${config.port}`);
  else console.log(`Blog Post Banner: mở giao diện tại http://${host}:${DEV_CLIENT_PORT} (cổng ${config.port} chỉ phục vụ API)`);
  void ai.configured().then((ok) => {
    if (!ok) console.log('Chưa có API key của Anthropic: các tính năng AI đang tắt. Quản trị viên nhập API key trong mục "Cài đặt AI" của ứng dụng (hoặc đặt ANTHROPIC_API_KEY).');
  });
});

function shutdown(): void {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  // Open event streams keep the server from closing; do not wait for them forever.
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
