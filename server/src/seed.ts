// First-run data: the administrator account and the built-in YayCommerce style.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from './auth';
import type { Config } from './config';
import { now, type Db } from './db';
import type { FileStore } from './files';
import type { StyleConfig } from '../../shared/schema';
import { NINJA_ASSETS, NINJA_REFERENCES, NINJA_SAMPLE_LAYOUT, ninjaTeamConfig } from './seed/ninjateam';
import { YAY_ASSETS, YAY_REFERENCES, YAY_SAMPLE_LAYOUT, yayCommerceConfig, yayPalettes } from './seed/yaycommerce';
import type { Settings } from './settings';
import { createStyle } from './store';
import { fetchPluginLogo } from './brands';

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
 * Bring an existing installation up to date with what later versions ship.
 * Each step runs once, so what an administrator removes afterwards stays removed.
 */
export function upgradeBuiltInStyles(db: Db, settings: Settings, files: FileStore, config: Config): void {
  if (settings.get('seed_palettes') !== '3') {
    for (const row of db.all<{ id: number; config: string }>('SELECT id, config FROM styles')) {
      const style = JSON.parse(row.config) as StyleConfig;
      // The YayCommerce style is the one that uses its seeded files.
      if (!style.assets.some((a) => a.fileId === 'yc-yay-circle')) continue;
      const have = new Set(style.palettes.map((p) => p.background.toLowerCase()));
      const missing = yayPalettes().filter((p) => !have.has(p.background.toLowerCase()));
      if (missing.length === 0) continue;
      style.palettes = [...style.palettes, ...missing].slice(0, 40);
      db.run('UPDATE styles SET config = ?, updated_at = ? WHERE id = ?', JSON.stringify(style), now(), row.id);
    }
    settings.set('seed_palettes', '3');
  }

  // The light yellows first shipped with a dark (then a gold) badge label; the label is in their own yellow now.
  if (settings.get('seed_yellow_labels') !== '2') {
    const earlier = new Set(['#22252e', '#bd8b00', '#b28e00']);
    for (const row of db.all<{ id: number; config: string }>('SELECT id, config FROM styles')) {
      const style = JSON.parse(row.config) as StyleConfig;
      let changed = false;
      style.palettes = style.palettes.map((p) => {
        const bg = p.background.toLowerCase();
        if ((bg !== '#ffc933' && bg !== '#ffe066') || !earlier.has(p.badgeText.toLowerCase())) return p;
        changed = true;
        return { ...p, badgeText: bg };
      });
      if (changed) db.run('UPDATE styles SET config = ?, updated_at = ? WHERE id = ?', JSON.stringify(style), now(), row.id);
    }
    settings.set('seed_yellow_labels', '2');
  }

  if (settings.get('seed_ninjateam') !== '1') {
    const dir = path.join(config.seedDir, 'ninjateam');
    for (const file of [...NINJA_ASSETS, ...NINJA_REFERENCES]) {
      files.create({ id: file.id, data: fs.readFileSync(path.join(dir, file.path)), name: file.name, ownerId: null, purpose: 'style' });
    }
    // Its Woo marks are the files of the YayCommerce style; they are stored again in case that style's files were never seeded here.
    for (const file of YAY_ASSETS.filter((a) => a.kind === 'mark')) {
      if (!files.row(file.id)) files.create({ id: file.id, data: fs.readFileSync(path.join(config.seedDir, 'yaycommerce', file.path)), name: file.name, ownerId: null, purpose: 'style' });
    }
    createStyle(db, {
      name: 'NinjaTeam',
      description: 'Banner blog NinjaTeam: nền pastel nhạt, tiêu đề tối màu, vạch và nhãn category cùng màu nhấn, hình minh họa phẳng bên phải.',
      config: ninjaTeamConfig(),
    });
    settings.set('seed_ninjateam', '1');
  }

  // The first templates copied the samples' positions, which do not keep to the style's padding.
  // Elements (and logo positions) still at those positions move onto the padding box; whatever an administrator moved stays.
  if (settings.get('seed_margins') !== '1') {
    for (const row of db.all<{ id: number; config: string }>('SELECT id, config FROM styles')) {
      const style = JSON.parse(row.config) as StyleConfig;
      const fresh = style.assets.some((a) => a.fileId === 'yc-yay-circle') ? yayCommerceConfig() : style.assets.some((a) => a.fileId === 'nt-ninja-icon') ? ninjaTeamConfig() : null;
      if (!fresh) continue;
      const old = fresh === null ? null : style.assets.some((a) => a.fileId === 'yc-yay-circle') ? YAY_SAMPLE_LAYOUT : NINJA_SAMPLE_LAYOUT;
      const before = JSON.stringify(style);
      const sample: Record<string, { x: number; y?: number } | undefined> = { logo: old!.logo, title: old!.title, badge: old!.badge, rule: (old as typeof NINJA_SAMPLE_LAYOUT).rule };
      style.template.elements = style.template.elements.map((el) => {
        const was = sample[el.id];
        const now = fresh.template.elements.find((e) => e.id === el.id);
        if (!was || !now || el.x !== was.x || (was.y !== undefined && el.y !== was.y)) return el;
        return { ...el, x: now.x, y: was.y !== undefined ? now.y : el.y };
      });
      if (JSON.stringify(style.illustration) === JSON.stringify(old!.illustration)) style.illustration = fresh.illustration;
      style.assets = style.assets.map((a) => {
        const now = fresh.assets.find((f) => f.fileId === a.fileId);
        const moved = a.box && now?.box && a.box.w === now.box.w && a.box.h === now.box.h && (a.box.x !== now.box.x || a.box.y !== now.box.y);
        return moved ? { ...a, box: now!.box } : a;
      });
      if (JSON.stringify(style) !== before) db.run('UPDATE styles SET config = ?, updated_at = ? WHERE id = ?', JSON.stringify(style), now(), row.id);
    }
    settings.set('seed_margins', '1');
  }

  // A more balanced layout: the artwork centred on the banner's middle line, the title midway between logo and badge.
  // As before, only values still at what an earlier version seeded are changed.
  if (settings.get('seed_balance') !== '1') {
    for (const row of db.all<{ id: number; config: string }>('SELECT id, config FROM styles')) {
      const style = JSON.parse(row.config) as StyleConfig;
      const yay = style.assets.some((a) => a.fileId === 'yc-yay-circle');
      const ninja = style.assets.some((a) => a.fileId === 'nt-ninja-icon');
      if (!yay && !ninja) continue;
      const fresh = yay ? yayCommerceConfig() : ninjaTeamConfig();
      const earlier = yay ? { titleY: YAY_SAMPLE_LAYOUT.title.y, zone: { x: 620, y: 108, w: 500, h: 467 } } : { titleY: NINJA_SAMPLE_LAYOUT.title.y, zone: { x: 616, y: 86, w: 504, h: 470 } };
      const before = JSON.stringify(style);
      const freshTitle = fresh.template.elements.find((e) => e.id === 'title');
      style.template.elements = style.template.elements.map((el) => (el.id === 'title' && freshTitle && el.y === earlier.titleY ? { ...el, y: freshTitle.y } : el));
      if (JSON.stringify(style.illustration) === JSON.stringify(earlier.zone)) style.illustration = fresh.illustration;
      if (JSON.stringify(style) !== before) db.run('UPDATE styles SET config = ?, updated_at = ? WHERE id = ?', JSON.stringify(style), now(), row.id);
    }
    settings.set('seed_balance', '1');
  }
}

/**
 * Plugin icons fetched from WordPress.org before icons were rounded (and before GIFs gave their last frame)
 * are fetched again, once, so the library matches what a fresh lookup gives.
 */
export async function refreshPluginIcons(db: Db, settings: Settings, files: FileStore): Promise<void> {
  if (settings.get('plugin_icons') === '2') return;
  settings.set('plugin_icons', '2');
  const rows = db.all<{ id: number; name: string; aliases: string; file_id: string; created_at: string }>(`SELECT id, name, aliases, file_id, created_at FROM brand_logos WHERE source = 'wordpress.org'`);
  for (const row of rows) {
    db.run('DELETE FROM brand_logos WHERE id = ?', row.id);
    const fresh = await fetchPluginLogo(db, files, row.name).catch(() => null);
    // Keep the old icon when WordPress.org cannot be reached now.
    if (!fresh) db.run(`INSERT INTO brand_logos (id, name, aliases, file_id, source, created_at) VALUES (?, ?, ?, ?, 'wordpress.org', ?)`, row.id, row.name, row.aliases, row.file_id, row.created_at);
  }
}

/**
 * Requests logged before costs were recorded get an estimate at today's prices, once.
 * Those rows do not say how much of the input came from the prompt cache, so the estimate is on the high side.
 */
export function backfillCosts(db: Db, settings: Settings): void {
  if (settings.get('cost_backfill') === '1') return;
  const rows = db.all<{ id: number; model: string | null; input_tokens: number; output_tokens: number }>(
    `SELECT id, model, input_tokens, output_tokens FROM generations WHERE provider = 'anthropic' AND cost_usd = 0 AND (input_tokens > 0 OR output_tokens > 0)`,
  );
  for (const row of rows) {
    const cost = settings.cost('anthropic', row.model ?? 'claude-opus-5-5', { inputTokens: row.input_tokens, outputTokens: row.output_tokens });
    db.run('UPDATE generations SET cost_usd = ? WHERE id = ?', cost, row.id);
  }
  settings.set('cost_backfill', '1');
}
