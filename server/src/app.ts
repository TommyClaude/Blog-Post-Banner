// Builds the Express application: API routes, font files and the built client.
import fs from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import express, { type ErrorRequestHandler, type Express } from 'express';
import type { AppInfoDto } from '../../shared/api';
import type { AiService } from './ai/client';
import { originGuard, requireUser, sessionMiddleware } from './auth';
import type { Config } from './config';
import type { Db } from './db';
import type { FileStore } from './files';
import { fontFileForRoute } from './fonts';
import { HttpError } from './http';
import { languageMiddleware } from './i18n';
import type { Settings } from './settings';
import { artProviders } from './ai/images';
import { adminRoutes } from './routes/admin';
import { aiRoutes } from './routes/ai';
import { authRoutes } from './routes/auth';
import { bannerRoutes, variantRoutes } from './routes/banners';
import { compressRoutes } from './routes/compress';
import { fileRoutes } from './routes/files';
import { styleRoutes } from './routes/styles';

/** What the route modules need. */
/** Port of the Vite dev server (vite.config.ts), which serves the pages during `npm run dev`. */
export const DEV_CLIENT_PORT = 5173;

export function hasBuiltClient(config: Config): boolean {
  return fs.existsSync(path.join(config.clientDir, 'index.html'));
}

export interface Deps {
  db: Db;
  files: FileStore;
  config: Config;
  ai: AiService;
  settings: Settings;
}

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  // React sets inline styles; artwork previews are blob: and data: images.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function createApp(deps: Deps): Express {
  const { config, db } = deps;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy ? 1 : false);

  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': CONTENT_SECURITY_POLICY,
    });
    next();
  });

  // Event streams must reach the browser as they are written, so they are never compressed.
  app.use(compression({ filter: (req, res) => !String(res.getHeader('Content-Type') ?? '').startsWith('text/event-stream') && compression.filter(req, res) }));

  const api = express.Router();
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(languageMiddleware);
  api.use(express.json({ limit: '3mb' }));
  api.use(sessionMiddleware(db));
  api.use(originGuard);
  api.get('/health', (_req, res) => {
    res.json({ ok: true });
  });
  api.get('/info', async (req, res) => {
    requireUser(req);
    const aiConfigured = await deps.ai.configured();
    const info: AppInfoDto = { aiConfigured, model: deps.ai.model, artProviders: artProviders(deps.settings, aiConfigured, deps.ai.model), chatEnabled: deps.settings.chatEnabled() };
    res.json(info);
  });
  api.use('/auth', authRoutes(deps));
  api.use('/admin', adminRoutes(deps));
  api.use('/styles', styleRoutes(deps));
  api.use('/files', fileRoutes(deps));
  api.use('/banners', bannerRoutes(deps));
  api.use('/banners', aiRoutes(deps));
  api.use('/variants', variantRoutes(deps));
  api.use('/compress', compressRoutes(deps));
  api.use((_req, _res, next) => next(new HttpError(404, 'Không tìm thấy', 'not_found')));
  app.use('/api', api);

  app.get('/fonts/:name', (req, res, next) => {
    const file = fontFileForRoute(String(req.params.name));
    if (!file) return next(new HttpError(404, 'Không tìm thấy font', 'not_found'));
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(file, (err) => {
      if (err) next(err);
    });
  });

  // The built client, when there is one. In development Vite serves it instead.
  const indexFile = path.join(config.clientDir, 'index.html');
  if (hasBuiltClient(config)) {
    app.use(
      express.static(config.clientDir, {
        index: false,
        setHeaders(res, file) {
          // Vite's hashed bundles never change; everything else is revalidated.
          res.set('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
        },
      }),
    );
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      res.set('Cache-Control', 'no-cache');
      res.sendFile(indexFile, (err) => {
        if (err) next(err);
      });
    });
  } else {
    // No built client: this is `npm run dev`, where the pages come from Vite. Send a browser opened on the API port there.
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path.startsWith('/fonts/')) return next();
      res.redirect(302, `${req.protocol}://${req.hostname}:${DEV_CLIENT_PORT}${req.originalUrl}`);
    });
  }

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: { message: err.message, code: err.code } });
      return;
    }
    // Errors raised by the body parsers carry a `type`.
    const type = (err as { type?: string } | null)?.type;
    if (type === 'entity.too.large') {
      res.status(413).json({ error: { message: 'Dữ liệu gửi lên quá lớn', code: 'too_large' } });
      return;
    }
    if (type === 'entity.parse.failed') {
      res.status(400).json({ error: { message: 'Dữ liệu gửi lên không hợp lệ', code: 'invalid_input' } });
      return;
    }
    console.error(err);
    res.status(500).json({ error: { message: 'Lỗi máy chủ. Vui lòng thử lại.', code: 'server_error' } });
  };
  app.use(onError);
  return app;
}
