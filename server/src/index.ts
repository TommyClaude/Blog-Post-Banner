// Server entry point.
import path from 'node:path';
import { envProxyActive } from './ai/article';
import { AiService } from './ai/client';
import { createApp, DEV_CLIENT_PORT, hasBuiltClient } from './app';
import { loadConfig } from './config';
import { openDb } from './db';
import { FileStore } from './files';
import { seedAdmin, seedStyles } from './seed';

const config = loadConfig();
const db = openDb(path.join(config.dataDir, 'app.db'));
const files = new FileStore(db, path.join(config.dataDir, 'files'));
await seedAdmin(db, config);
seedStyles(db, files, config);

// Node reads NODE_USE_ENV_PROXY before it loads an --env-file, so a value that only lives in .env never takes effect.
if (process.env.NODE_USE_ENV_PROXY === '1' && !envProxyActive()) {
  console.log('NODE_USE_ENV_PROXY=1 chưa có hiệu lực: Node chỉ đọc biến này lúc khởi động, nên đặt trong file .env là quá muộn (cần Node 22.21 trở lên). Hãy đặt biến trong môi trường của tiến trình, ví dụ: NODE_USE_ENV_PROXY=1 npm start');
}

const ai = new AiService(config.ai);
const app = createApp({ db, files, config, ai });
const server = app.listen(config.port, config.host, () => {
  const host = config.host === '0.0.0.0' ? 'localhost' : config.host;
  // Without a built client the pages come from the Vite dev server, so that is the address to open.
  if (hasBuiltClient(config)) console.log(`Blog Post Banner đang chạy tại http://${host}:${config.port}`);
  else console.log(`Blog Post Banner: mở giao diện tại http://${host}:${DEV_CLIENT_PORT} (cổng ${config.port} chỉ phục vụ API)`);
  void ai.configured().then((ok) => {
    if (!ok) console.log('Chưa có thông tin đăng nhập Anthropic (ANTHROPIC_API_KEY): các tính năng AI đang tắt.');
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
