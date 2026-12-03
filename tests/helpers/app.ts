// Starts the real application on a random port with a throw-away data directory.
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { AiService } from '../../server/src/ai/client';
import { createApp, type Deps } from '../../server/src/app';
import { loadConfig } from '../../server/src/config';
import { openDb } from '../../server/src/db';
import { FileStore } from '../../server/src/files';
import { seedAdmin, seedStyles, upgradeBuiltInStyles } from '../../server/src/seed';
import { Settings } from '../../server/src/settings';

export const ADMIN_EMAIL = 'admin@example.com';
export const ADMIN_PASSWORD = 'correct-horse-battery';

export interface TestApp {
  url: string;
  deps: Deps;
  close(): Promise<void>;
}

export async function startTestApp(options: { anthropicUrl?: string; /** Null starts the app without an Anthropic key. */ anthropicKey?: string | null; env?: Record<string, string> } = {}): Promise<TestApp> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-test-'));
  const config = loadConfig({ DATA_DIR: dataDir, ADMIN_EMAIL, ADMIN_PASSWORD, CLIENT_DIR: path.join(dataDir, 'no-client'), ...options.env });
  const db = openDb(path.join(dataDir, 'app.db'));
  const files = new FileStore(db, path.join(dataDir, 'files'));
  await seedAdmin(db, config, () => {});
  const settings = new Settings(db, dataDir);
  seedStyles(db, files, config);
  upgradeBuiltInStyles(db, settings, files, config);
  const ai = new AiService(config.ai, options.anthropicUrl
      ? { baseURL: options.anthropicUrl, apiKey: options.anthropicKey === undefined ? 'test-key' : options.anthropicKey, authToken: null, maxRetries: 0 }
      : { apiKey: null, authToken: null }, settings);
  const deps: Deps = { db, files, config, ai, settings };
  const server: Server = createApp(deps).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    deps,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** A minimal HTTP client that keeps the session cookie, like a browser tab. */
export class Session {
  private cookie = '';

  constructor(private readonly base: string) {}

  async request(method: string, pathname: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const isRaw = body instanceof Uint8Array;
    const res = await fetch(this.base + pathname, {
      method,
      headers: {
        Origin: this.base,
        ...(body !== undefined ? { 'Content-Type': isRaw ? 'application/octet-stream' : 'application/json' } : {}),
        ...(this.cookie ? { Cookie: this.cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : isRaw ? Buffer.from(body as Uint8Array) : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const line of set) {
      const pair = line.split(';')[0];
      if (pair.startsWith('bb_session=')) this.cookie = pair.endsWith('=') ? '' : pair;
    }
    return res;
  }

  async json<T = any>(method: string, pathname: string, body?: unknown): Promise<{ status: number; data: T }> {
    const res = await this.request(method, pathname, body);
    return { status: res.status, data: (await res.json()) as T };
  }

  async login(email = ADMIN_EMAIL, password = ADMIN_PASSWORD): Promise<number> {
    return (await this.request('POST', '/api/auth/login', { email, password })).status;
  }

  /** POST a request whose answer is a stream of server-sent events and collect the events. */
  async events<E = any>(pathname: string, body: unknown): Promise<{ status: number; events: E[]; error?: any }> {
    const res = await this.request('POST', pathname, body);
    if (!res.headers.get('content-type')?.startsWith('text/event-stream')) return { status: res.status, events: [], error: await res.json() };
    const text = await res.text();
    const events = text
      .split('\n\n')
      .map((chunk) => chunk.split('\n').find((line) => line.startsWith('data: ')))
      .filter((line): line is string => Boolean(line))
      .map((line) => JSON.parse(line.slice(6)) as E);
    return { status: res.status, events };
  }
}
