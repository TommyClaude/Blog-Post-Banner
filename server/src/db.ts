// SQLite access (Node's built-in driver) and schema migrations.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync, type SQLInputValue } from 'node:sqlite';

export const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
    password_hash TEXT NOT NULL,
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    last_login_at TEXT
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE files (
    id TEXT PRIMARY KEY,
    owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    purpose TEXT NOT NULL CHECK (purpose IN ('style', 'upload')),
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE styles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    config TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE banners (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    style_id INTEGER NOT NULL REFERENCES styles(id),
    name TEXT NOT NULL,
    source_url TEXT,
    article TEXT,
    current_variant_id INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX banners_user ON banners(user_id, updated_at);
  CREATE TABLE variants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    banner_id INTEGER NOT NULL REFERENCES banners(id) ON DELETE CASCADE,
    origin TEXT NOT NULL CHECK (origin IN ('template', 'auto', 'chat', 'copy')),
    concept TEXT,
    palette_index INTEGER,
    doc TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX variants_banner ON variants(banner_id);
  CREATE TABLE chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    banner_id INTEGER NOT NULL REFERENCES banners(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    actions TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );
  CREATE INDEX chat_banner ON chat_messages(banner_id, id);
  CREATE TABLE generations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    banner_id INTEGER,
    kind TEXT NOT NULL CHECK (kind IN ('auto', 'chat')),
    model TEXT,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    error TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX generations_user ON generations(user_id, created_at);
  `,
  // Admin-managed settings, usage per provider with its cost, and artwork candidates.
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  ALTER TABLE banners ADD COLUMN content_colors TEXT;
  CREATE TABLE generations_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    banner_id INTEGER,
    kind TEXT NOT NULL CHECK (kind IN ('auto', 'chat', 'art')),
    provider TEXT NOT NULL DEFAULT 'anthropic',
    model TEXT,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    cache_write_tokens INTEGER NOT NULL DEFAULT 0,
    images INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    error TEXT,
    created_at TEXT NOT NULL
  );
  INSERT INTO generations_new (id, user_id, banner_id, kind, model, input_tokens, output_tokens, duration_ms, status, error, created_at)
    SELECT id, user_id, banner_id, kind, model, input_tokens, output_tokens, duration_ms, status, error, created_at FROM generations;
  DROP TABLE generations;
  ALTER TABLE generations_new RENAME TO generations;
  CREATE INDEX generations_user ON generations(user_id, created_at);
  CREATE INDEX generations_provider ON generations(provider, created_at);
  CREATE TABLE artworks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    banner_id INTEGER NOT NULL REFERENCES banners(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    model TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('svg', 'image')),
    file_id TEXT,
    preview_file_id TEXT NOT NULL,
    svg TEXT,
    mark TEXT,
    concept TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX artworks_banner ON artworks(banner_id);
  `,
  // Which AI provider and model made a variant. Earlier variants are filled in from what is known about them.
  `
  ALTER TABLE variants ADD COLUMN provider TEXT;
  ALTER TABLE variants ADD COLUMN model TEXT;
  UPDATE variants SET provider = CASE
      WHEN concept LIKE 'Hình do ChatGPT%' THEN 'openai'
      WHEN concept LIKE 'Hình do Gemini%' THEN 'gemini'
      ELSE 'anthropic' END
    WHERE origin = 'auto';
  `,
  // Reference images a user attached to a chat message (file ids, as JSON).
  `
  ALTER TABLE chat_messages ADD COLUMN images TEXT NOT NULL DEFAULT '[]';
  `,
  // Official logos of the brands articles are about, kept by administrators for every style.
  `
  CREATE TABLE brand_logos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    aliases TEXT NOT NULL DEFAULT '[]',
    file_id TEXT NOT NULL REFERENCES files(id),
    created_at TEXT NOT NULL
  );
  `,
  // Where a library logo came from: uploaded by an administrator, or fetched from WordPress.org.
  `
  ALTER TABLE brand_logos ADD COLUMN source TEXT NOT NULL DEFAULT 'upload';
  `,
  // Votes on the variants AI designed. The AI and model are copied onto the vote and nothing ties it to the
  // variant row, so deleting a variant (or its banner) keeps the vote in the statistics.
  `
  CREATE TABLE variant_votes (
    variant_id INTEGER PRIMARY KEY,
    user_id INTEGER,
    provider TEXT NOT NULL,
    model TEXT,
    vote INTEGER NOT NULL CHECK (vote IN (-1, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX variant_votes_model ON variant_votes(provider, model);
  `,
  // Each variant's design as it was made, for "reset". Variants made before this keep what they have now.
  `
  ALTER TABLE variants ADD COLUMN original_doc TEXT;
  UPDATE variants SET original_doc = doc;
  `,
  // When an administrator last reset a user's weekly spending limit; spending counts from then on.
  `
  ALTER TABLE users ADD COLUMN spend_reset_at TEXT;
  `,
];

export class Db {
  private statements = new Map<string, StatementSync>();

  constructor(readonly raw: DatabaseSync) {}

  private prepare(sql: string): StatementSync {
    let stmt = this.statements.get(sql);
    if (!stmt) {
      stmt = this.raw.prepare(sql);
      this.statements.set(sql, stmt);
    }
    return stmt;
  }

  get<T>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.prepare(sql).get(...params) as T | undefined;
  }

  all<T>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.prepare(sql).all(...params) as T[];
  }

  run(sql: string, ...params: SQLInputValue[]): { changes: number; id: number } {
    const r = this.prepare(sql).run(...params);
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  }

  /** Run `fn` inside a transaction; it is rolled back when `fn` throws. */
  tx<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.raw.exec('COMMIT');
      return result;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }

  close(): void {
    this.statements.clear();
    this.raw.close();
  }
}

/** Open (and migrate) the database. Pass ":memory:" for tests. */
export function openDb(file: string): Db {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA foreign_keys = ON');
  if (file !== ':memory:') raw.exec('PRAGMA journal_mode = WAL');
  raw.exec('PRAGMA busy_timeout = 5000');
  const row = raw.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    raw.exec('BEGIN');
    try {
      raw.exec(MIGRATIONS[v]);
      raw.exec(`PRAGMA user_version = ${v + 1}`);
      raw.exec('COMMIT');
    } catch (err) {
      raw.exec('ROLLBACK');
      throw err;
    }
  }
  return new Db(raw);
}

export const now = () => new Date().toISOString();
