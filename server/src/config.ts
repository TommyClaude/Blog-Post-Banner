// Runtime configuration, read once from environment variables.
import path from 'node:path';

function int(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

/** "none" leaves the parameter out, for models that do not accept it. */
function effort(value: string | undefined): Effort | null {
  if (value === 'none') return null;
  return (EFFORTS as readonly string[]).includes(value ?? '') ? (value as Effort) : 'medium';
}

export interface Config {
  port: number;
  host: string;
  /** SQLite database and uploaded files live here. */
  dataDir: string;
  /** Built-in style assets. */
  seedDir: string;
  /** Built client (dist/client); served when it exists. */
  clientDir: string;
  adminEmail: string;
  adminPassword: string | undefined;
  /** "auto" marks the session cookie Secure when the request arrived over HTTPS. */
  cookieSecure: 'auto' | 'always' | 'never';
  trustProxy: boolean;
  sessionDays: number;
  ai: {
    model: string;
    /** Reasoning effort sent with every request; null sends none. */
    effort: Effort | null;
    /** Let the API retry a request on another model when a safety classifier declines it. */
    fallbacks: boolean;
    /** AI requests one user may start per hour. */
    hourlyLimit: number;
    /** How many of a style's reference banners are shown to the model. */
    maxReferences: number;
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cookieSecure = env.COOKIE_SECURE === 'always' || env.COOKIE_SECURE === 'never' ? env.COOKIE_SECURE : 'auto';
  return {
    port: int(env.PORT, 3000),
    host: env.HOST ?? '0.0.0.0',
    dataDir: path.resolve(env.DATA_DIR ?? 'data'),
    seedDir: path.resolve(env.SEED_DIR ?? 'server/seed'),
    clientDir: path.resolve(env.CLIENT_DIR ?? 'dist/client'),
    adminEmail: (env.ADMIN_EMAIL ?? 'admin@example.com').trim().toLowerCase(),
    adminPassword: env.ADMIN_PASSWORD || undefined,
    cookieSecure,
    trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true',
    sessionDays: int(env.SESSION_DAYS, 30),
    ai: {
      model: env.ANTHROPIC_MODEL || 'claude-opus-5-5',
      effort: effort(env.AI_EFFORT),
      fallbacks: env.AI_FALLBACKS !== 'off',
      hourlyLimit: int(env.AI_HOURLY_LIMIT, 60),
      maxReferences: Math.max(0, Math.min(16, int(env.AI_MAX_REFERENCES, 12))),
    },
  };
}
