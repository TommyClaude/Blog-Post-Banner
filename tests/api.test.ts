import { createCanvas } from '@napi-rs/canvas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminUserDto, BannerDetailDto, StyleDto, VariantDto } from '../shared/api';
import { ADMIN_EMAIL, ADMIN_PASSWORD, Session, startTestApp, type TestApp } from './helpers/app';

let app: TestApp;
let admin: Session;
let alice: Session;
let aliceId: number;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

function pngOf(width: number, height: number): Uint8Array {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ff8800';
  ctx.fillRect(0, 0, width, height);
  return new Uint8Array(canvas.toBuffer('image/png'));
}

beforeAll(async () => {
  app = await startTestApp();
  admin = new Session(app.url);
  alice = new Session(app.url);
  expect(await admin.login()).toBe(200);
  const created = await admin.json('POST', '/api/admin/users', { email: 'Alice@Example.com', name: 'Alice', password: 'alice-password', role: 'user' });
  expect(created.status).toBe(201);
  aliceId = created.data.user.id;
  expect(await alice.login('alice@example.com', 'alice-password')).toBe(200);
});

afterAll(async () => {
  await app.close();
});

describe('sign-in', () => {
  it('reports health and requires a session for everything else', async () => {
    const anonymous = new Session(app.url);
    expect((await anonymous.json('GET', '/api/health')).status).toBe(200);
    expect((await anonymous.json('GET', '/api/auth/me')).data).toEqual({ user: null });
    for (const path of ['/api/banners', '/api/styles', '/api/admin/users', '/api/files/yc-woo-1', '/api/info']) {
      expect((await anonymous.request('GET', path)).status, path).toBe(401);
    }
    expect((await anonymous.request('GET', '/api/no-such-route')).status).toBe(404);
  });

  it('rejects a wrong password and accepts the right one', async () => {
    const s = new Session(app.url);
    const bad = await s.json('POST', '/api/auth/login', { email: ADMIN_EMAIL, password: 'wrong-password' });
    expect(bad.status).toBe(401);
    expect(bad.data.error.code).toBe('bad_credentials');
    expect((await s.json('POST', '/api/auth/login', { email: 'nobody@example.com', password: 'whatever-it-is' })).status).toBe(401);
    expect(await s.login(ADMIN_EMAIL, ADMIN_PASSWORD)).toBe(200);
    const me = await s.json('GET', '/api/auth/me');
    expect(me.data.user).toMatchObject({ email: ADMIN_EMAIL, role: 'admin' });
    expect(me.data.user.password_hash).toBeUndefined();
    expect((await s.request('POST', '/api/auth/logout')).status).toBe(200);
    expect((await s.json('GET', '/api/auth/me')).data.user).toBeNull();
  });

  it('refuses state-changing requests from another origin', async () => {
    const res = await admin.request('POST', '/api/banners', { styleId: 1 }, { Origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('bad_origin');
  });

  it('lets a user change their own password', async () => {
    const created = await admin.json('POST', '/api/admin/users', { email: 'pw@example.com', name: 'Pw', password: 'first-password', role: 'user' });
    const s = new Session(app.url);
    const other = new Session(app.url);
    await s.login('pw@example.com', 'first-password');
    await other.login('pw@example.com', 'first-password');
    expect((await s.json('POST', '/api/auth/password', { current: 'nope-nope-nope', next: 'second-password' })).status).toBe(400);
    expect((await s.json('POST', '/api/auth/password', { current: 'first-password', next: 'short' })).status).toBe(400);
    expect((await s.json('POST', '/api/auth/password', { current: 'first-password', next: 'second-password' })).status).toBe(200);
    // This device stays signed in, the other one does not.
    expect((await s.json('GET', '/api/auth/me')).data.user.email).toBe('pw@example.com');
    expect((await other.json('GET', '/api/auth/me')).data.user).toBeNull();
    expect(await new Session(app.url).login('pw@example.com', 'second-password')).toBe(200);
    await admin.request('DELETE', `/api/admin/users/${created.data.user.id}`);
  });
});

describe('user administration', () => {
  it('is closed to ordinary users', async () => {
    expect((await alice.request('GET', '/api/admin/users')).status).toBe(403);
    expect((await alice.request('POST', '/api/admin/users', { email: 'x@example.com', name: 'X', password: 'long-enough-1', role: 'admin' })).status).toBe(403);
    expect((await alice.request('DELETE', '/api/admin/users/1')).status).toBe(403);
  });

  it('validates new accounts', async () => {
    const short = await admin.json('POST', '/api/admin/users', { email: 'bob@example.com', name: 'Bob', password: 'short', role: 'user' });
    expect(short.status).toBe(400);
    expect(short.data.error.message).toContain('8 ký tự');
    const duplicate = await admin.json('POST', '/api/admin/users', { email: 'ALICE@example.com', name: 'Alice 2', password: 'long-enough-1', role: 'user' });
    expect(duplicate.status).toBe(400);
    expect(duplicate.data.error.code).toBe('email_taken');
    expect((await admin.json('POST', '/api/admin/users', { email: 'not-an-email', name: 'N', password: 'long-enough-1', role: 'user' })).status).toBe(400);
    expect((await admin.json('POST', '/api/admin/users', { email: 'c@example.com', name: 'C', password: 'long-enough-1', role: 'owner' })).status).toBe(400);
  });

  it('edits, locks and deletes a user', async () => {
    const created = await admin.json('POST', '/api/admin/users', { email: 'bob@example.com', name: 'Bob', password: 'bob-password-1', role: 'user' });
    const id = created.data.user.id;
    const bob = new Session(app.url);
    expect(await bob.login('bob@example.com', 'bob-password-1')).toBe(200);

    const renamed = await admin.json('PATCH', `/api/admin/users/${id}`, { name: 'Robert', email: 'robert@example.com' });
    expect(renamed.data.user).toMatchObject({ name: 'Robert', email: 'robert@example.com', role: 'user', disabled: false });
    expect((await admin.json('PATCH', `/api/admin/users/${id}`, { email: 'alice@example.com' })).data.error.code).toBe('email_taken');

    // A new password ends the user's sessions.
    expect((await admin.json('PATCH', `/api/admin/users/${id}`, { password: 'bob-password-2' })).status).toBe(200);
    expect((await bob.json('GET', '/api/auth/me')).data.user).toBeNull();
    expect(await bob.login('robert@example.com', 'bob-password-1')).toBe(401);
    expect(await bob.login('robert@example.com', 'bob-password-2')).toBe(200);

    // A locked account is signed out and cannot sign in.
    expect((await admin.json('PATCH', `/api/admin/users/${id}`, { disabled: true })).data.user.disabled).toBe(true);
    expect((await bob.request('GET', '/api/banners')).status).toBe(401);
    expect(await bob.login('robert@example.com', 'bob-password-2')).toBe(403);
    expect((await admin.json('PATCH', `/api/admin/users/${id}`, { disabled: false })).data.user.disabled).toBe(false);
    expect(await bob.login('robert@example.com', 'bob-password-2')).toBe(200);

    expect((await admin.json('DELETE', `/api/admin/users/${id}`)).status).toBe(200);
    expect((await bob.json('GET', '/api/auth/me')).data.user).toBeNull();
    expect((await admin.json('GET', `/api/admin/users/${id}/banners`)).status).toBe(404);
  });

  it('always keeps a working administrator', async () => {
    const me = (await admin.json('GET', '/api/auth/me')).data.user;
    expect((await admin.json('PATCH', `/api/admin/users/${me.id}`, { role: 'user' })).status).toBe(400);
    expect((await admin.json('PATCH', `/api/admin/users/${me.id}`, { disabled: true })).status).toBe(400);
    expect((await admin.json('DELETE', `/api/admin/users/${me.id}`)).status).toBe(400);

    // A second administrator may not remove the last other one either way round.
    const second = await admin.json('POST', '/api/admin/users', { email: 'root2@example.com', name: 'Root 2', password: 'root2-password', role: 'admin' });
    const s2 = new Session(app.url);
    await s2.login('root2@example.com', 'root2-password');
    expect((await s2.json('PATCH', `/api/admin/users/${me.id}`, { disabled: true })).status).toBe(200);
    expect((await admin.request('GET', '/api/admin/users')).status).toBe(401);
    expect((await s2.json('PATCH', `/api/admin/users/${second.data.user.id}`, { role: 'user' })).status).toBe(400);
    expect((await s2.json('PATCH', `/api/admin/users/${me.id}`, { disabled: false })).status).toBe(200);
    expect(await admin.login()).toBe(200);
    expect((await admin.json('DELETE', `/api/admin/users/${second.data.user.id}`)).status).toBe(200);
  });
});

describe('styles', () => {
  it('ships the YayCommerce style', async () => {
    const { data } = await alice.json<{ styles: StyleDto[] }>('GET', '/api/styles');
    expect(data.styles.map((st) => st.name)).toEqual(['YayCommerce', 'NinjaTeam']);
    const style = data.styles[0];
    expect(style.name).toBe('YayCommerce');
    expect(style.config).toMatchObject({ width: 1200, height: 628, fontFamily: 'Poppins', padding: { top: 108, right: 80, bottom: 53, left: 80 } });
    expect(style.config.palettes).toHaveLength(27);
    expect(style.config.references).toHaveLength(12);
    for (const asset of style.config.assets) {
      const res = await alice.request('GET', `/api/files/${asset.fileId}`);
      expect(res.status, asset.key).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/png');
    }
  });

  it('lets only administrators create, edit, archive and delete styles', async () => {
    expect((await alice.request('POST', '/api/styles', { name: 'Mine' })).status).toBe(403);

    const blank = await admin.json<{ style: StyleDto }>('POST', '/api/styles', { name: 'Minimal' });
    expect(blank.status).toBe(201);
    expect(blank.data.style.config.template.elements.map((e) => e.role)).toEqual(['title', 'badge']);

    const copy = await admin.json<{ style: StyleDto }>('POST', '/api/styles', { name: 'Yay copy', fromStyleId: 1 });
    expect(copy.data.style.config.assets).toHaveLength(8);

    const id = blank.data.style.id;
    const edited = { ...blank.data.style.config, brief: 'Nền tối, chữ lớn.', palettes: [{ background: '#111827', title: '#ffffff', badgeFill: '#fde68a', badgeText: '#111827' }] };
    const saved = await admin.json<{ style: StyleDto }>('PUT', `/api/styles/${id}`, { name: 'Dark', description: 'Nền tối', config: edited, archived: false });
    expect(saved.status).toBe(200);
    expect(saved.data.style).toMatchObject({ name: 'Dark', description: 'Nền tối' });
    expect(saved.data.style.config.brief).toBe('Nền tối, chữ lớn.');

    const badFont = await admin.json('PUT', `/api/styles/${id}`, { name: 'Dark', description: '', config: { ...edited, fontFamily: 'Papyrus' }, archived: false });
    expect(badFont.status).toBe(400);
    const badSize = await admin.json('PUT', `/api/styles/${id}`, { name: 'Dark', description: '', config: { ...edited, width: 1000 }, archived: false });
    expect(badSize.status).toBe(400);
    const badAsset = await admin.json('PUT', `/api/styles/${id}`, {
      name: 'Dark', description: '', archived: false,
      config: { ...edited, assets: [{ key: 'ghost', name: 'Ghost', kind: 'mark', fileId: 'does-not-exist', width: 10, height: 10, description: '' }] },
    });
    expect(badAsset.status).toBe(400);

    // A style in use cannot be deleted, but it can be archived, which hides it from users.
    const banner = await alice.json('POST', '/api/banners', { styleId: id });
    expect(banner.status).toBe(201);
    expect(banner.data.banner.variants[0].doc.background).toBe('#111827');
    expect((await admin.json('DELETE', `/api/styles/${id}`)).status).toBe(409);
    expect((await admin.json('PUT', `/api/styles/${id}`, { name: 'Dark', description: '', config: edited, archived: true })).status).toBe(200);
    expect((await alice.json<{ styles: StyleDto[] }>('GET', '/api/styles')).data.styles.map((s) => s.name)).not.toContain('Dark');
    expect((await admin.json<{ styles: StyleDto[] }>('GET', '/api/styles?all=1')).data.styles.map((s) => s.name)).toContain('Dark');
    expect((await alice.json('POST', '/api/banners', { styleId: id })).status).toBe(400);

    await alice.request('DELETE', `/api/banners/${banner.data.banner.id}`);
    expect((await admin.json('DELETE', `/api/styles/${id}`)).status).toBe(200);
    expect((await admin.json('DELETE', `/api/styles/${copy.data.style.id}`)).status).toBe(200);
    // Files of the built-in style are still there after its copy was deleted.
    expect((await alice.request('GET', '/api/files/yc-woo-1')).status).toBe(200);
  });
});

describe('banners', () => {
  let banner: BannerDetailDto;

  it('creates a banner from the style template', async () => {
    const res = await alice.json<{ banner: BannerDetailDto }>('POST', '/api/banners', { styleId: 1 });
    expect(res.status).toBe(201);
    banner = res.data.banner;
    expect(banner).toMatchObject({ name: 'Banner chưa đặt tên', styleName: 'YayCommerce', variantCount: 1, article: null, chat: [] });
    expect(banner.variants[0].origin).toBe('template');
    expect(banner.variants[0].doc.elements.map((e) => e.role)).toEqual(['logo', 'title', 'badge']);
    // New banners rotate through the palettes.
    const second = await alice.json<{ banner: BannerDetailDto }>('POST', '/api/banners', { styleId: 1, name: 'Thứ hai' });
    expect(second.data.banner.variants[0].doc.background).not.toBe(banner.variants[0].doc.background);
    expect((await alice.json('GET', '/api/banners')).data.banners).toHaveLength(2);
    await alice.request('DELETE', `/api/banners/${second.data.banner.id}`);
  });

  it('is private to its owner', async () => {
    const stranger = new Session(app.url);
    const created = await admin.json('POST', '/api/admin/users', { email: 'eve@example.com', name: 'Eve', password: 'eve-password-1', role: 'user' });
    await stranger.login('eve@example.com', 'eve-password-1');
    expect((await stranger.request('GET', `/api/banners/${banner.id}`)).status).toBe(404);
    expect((await stranger.request('PATCH', `/api/banners/${banner.id}`, { name: 'Stolen' })).status).toBe(404);
    expect((await stranger.request('GET', `/api/variants/${banner.currentVariantId}/thumb`)).status).toBe(404);
    expect((await stranger.request('PUT', `/api/banners/${banner.id}/variants/${banner.currentVariantId}`, { doc: banner.variants[0].doc })).status).toBe(404);
    expect((await stranger.json('GET', '/api/banners')).data.banners).toEqual([]);
    await admin.request('DELETE', `/api/admin/users/${created.data.user.id}`);
  });

  it('saves edits and cleans what it stores', async () => {
    const doc = structuredClone(banner.variants[0].doc);
    const title = doc.elements.find((e) => e.role === 'title')!;
    if (title.type === 'text') Object.assign(title, { text: 'Tiêu đề mới', x: 90, color: '#ffee00', fontFamily: 'Wingdings', fontWeight: 650 });
    doc.elements.unshift({
      id: 'art', type: 'svg', role: 'illustration', x: 640, y: 100, w: 400, h: 400,
      svg: '<svg viewBox="0 0 10 10" onload="alert(1)"><script>alert(1)</script><rect width="10" height="10" fill="red"/></svg>',
    });
    const saved = await alice.json('PUT', `/api/banners/${banner.id}/variants/${banner.currentVariantId}`, { doc });
    expect(saved.status).toBe(200);
    const stored = (await alice.json<{ banner: BannerDetailDto }>('GET', `/api/banners/${banner.id}`)).data.banner.variants[0].doc;
    const storedTitle = stored.elements.find((e) => e.role === 'title')!;
    expect(storedTitle).toMatchObject({ text: 'Tiêu đề mới', x: 90, color: '#ffee00', fontFamily: 'Poppins', fontWeight: 600 });
    const art = stored.elements.find((e) => e.id === 'art')!;
    expect(art.type === 'svg' && art.svg).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>');

    const invalid = await alice.json('PUT', `/api/banners/${banner.id}/variants/${banner.currentVariantId}`, { doc: { ...doc, background: 'blue' } });
    expect(invalid.status).toBe(400);
    const external = structuredClone(doc);
    external.elements.push({ id: 'img', type: 'image', x: 0, y: 0, w: 10, h: 10, src: 'https://example.com/tracker.png' });
    expect((await alice.json('PUT', `/api/banners/${banner.id}/variants/${banner.currentVariantId}`, { doc: external })).status).toBe(400);
  });

  it('renders thumbnails on the server', async () => {
    const res = await alice.request('GET', `/api/variants/${banner.currentVariantId}/thumb?scale=0.5`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    const png = Buffer.from(await res.arrayBuffer());
    expect(png.subarray(0, 4).equals(PNG_SIGNATURE)).toBe(true);
    // Width and height live in the IHDR chunk.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([600, 314]);
    // An administrator may look at any user's banner.
    expect((await admin.request('GET', `/api/variants/${banner.currentVariantId}/thumb`)).status).toBe(200);
  });

  it('compresses PNG and JPG exports and refuses anything else', async () => {
    const png = Buffer.from(await (await alice.request('GET', `/api/variants/${banner.currentVariantId}/thumb?scale=1`)).arrayBuffer());
    const send = (body: Buffer) => alice.request('POST', '/api/compress/png', new Uint8Array(body), { 'Content-Type': 'image/png' });
    const res = await send(png);
    expect(res.status).toBe(200);
    const small = Buffer.from(await res.arrayBuffer());
    expect(small.subarray(0, 4).equals(PNG_SIGNATURE)).toBe(true);
    expect(small.length).toBeLessThan(png.length);
    const jpg = await alice.request('POST', '/api/compress/jpg', new Uint8Array(png), { 'Content-Type': 'image/png' });
    expect(jpg.status).toBe(200);
    expect(jpg.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await jpg.arrayBuffer()).subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(true);
    expect((await alice.request('POST', '/api/compress/gif', new Uint8Array(png), { 'Content-Type': 'image/png' })).status).toBe(404);
    expect((await send(Buffer.from('not a png'))).status).toBe(400);
    expect((await new Session(app.url).request('POST', '/api/compress/png', new Uint8Array(png))).status).toBe(401);
  });

  it('resets a variant to the design it was made with', async () => {
    const original = (await alice.json<{ banner: BannerDetailDto }>('GET', `/api/banners/${banner.id}`)).data.banner.variants[0].doc;
    // A copy starts from the variant as it is now, and that is what a reset of the copy returns to.
    const copy = await alice.json<{ variant: VariantDto }>('POST', `/api/banners/${banner.id}/variants`, { fromVariantId: banner.currentVariantId });
    const edited = structuredClone(original);
    edited.background = '#123456';
    await alice.json('PUT', `/api/banners/${banner.id}/variants/${copy.data.variant.id}`, { doc: edited });
    const reset = await alice.json<{ variant: VariantDto }>('POST', `/api/banners/${banner.id}/variants/${copy.data.variant.id}/reset`, {});
    expect(reset.status).toBe(200);
    expect(reset.data.variant.doc).toEqual(original);
    const stranger = new Session(app.url);
    expect((await stranger.request('POST', `/api/banners/${banner.id}/variants/${copy.data.variant.id}/reset`, {})).status).toBe(401);
    await alice.json('DELETE', `/api/banners/${banner.id}/variants/${copy.data.variant.id}`);
    await alice.json('PATCH', `/api/banners/${banner.id}`, { currentVariantId: banner.currentVariantId });
  });

  it('duplicates, switches and deletes variants', async () => {
    const copy = await alice.json('POST', `/api/banners/${banner.id}/variants`, { fromVariantId: banner.currentVariantId });
    expect(copy.status).toBe(201);
    expect(copy.data.variant.origin).toBe('copy');
    expect(copy.data.banner).toMatchObject({ variantCount: 2, currentVariantId: copy.data.variant.id });

    const back = await alice.json('PATCH', `/api/banners/${banner.id}`, { currentVariantId: banner.currentVariantId, name: 'Banner phí thanh toán' });
    expect(back.data.banner).toMatchObject({ currentVariantId: banner.currentVariantId, name: 'Banner phí thanh toán' });
    expect((await alice.json('PATCH', `/api/banners/${banner.id}`, { currentVariantId: 999999 })).status).toBe(404);
    expect((await alice.json('PATCH', `/api/banners/${banner.id}`, { name: '   ' })).status).toBe(400);

    // Deleting the current variant moves the banner to another one.
    const removed = await alice.json('DELETE', `/api/banners/${banner.id}/variants/${banner.currentVariantId}`);
    expect(removed.data.banner).toMatchObject({ variantCount: 1, currentVariantId: copy.data.variant.id });
    expect((await alice.json('DELETE', `/api/banners/${banner.id}/variants/${copy.data.variant.id}`)).status).toBe(400);
  });

  it('shows the administrator what each user made', async () => {
    const { data } = await admin.json<{ users: AdminUserDto[] }>('GET', '/api/admin/users');
    const row = data.users.find((u) => u.id === aliceId)!;
    expect(row).toMatchObject({ email: 'alice@example.com', bannerCount: 1, variantCount: 1, aiRequestCount: 0 });
    expect(row.lastBannerAt).not.toBeNull();
    const detail = await admin.json('GET', `/api/admin/users/${aliceId}/banners`);
    expect(detail.data.banners).toHaveLength(1);
    expect(detail.data.banners[0]).toMatchObject({ name: 'Banner phí thanh toán', variantCount: 1 });
    expect(detail.data.banners[0].variants[0]).toMatchObject({ origin: 'copy' });
    expect(detail.data.banners[0].variants[0].doc).toBeUndefined();
  });
});

describe('uploads', () => {
  it('stores images and rejects other files', async () => {
    const res = await alice.request('POST', '/api/files?name=photo.png', pngOf(40, 20));
    expect(res.status).toBe(201);
    const { file } = await res.json();
    expect(file).toMatchObject({ name: 'photo.png', mime: 'image/png', width: 40, height: 20 });
    expect(file.url).toBe(`/api/files/${file.id}`);
    const fetched = await alice.request('GET', file.url);
    expect(fetched.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await fetched.arrayBuffer()).subarray(0, 4).equals(PNG_SIGNATURE)).toBe(true);

    const text = await alice.request('POST', '/api/files?name=notes.png', new TextEncoder().encode('<html><script>alert(1)</script></html>'));
    expect(text.status).toBe(400);
    expect((await alice.request('POST', '/api/files?name=x.png&purpose=style', pngOf(4, 4))).status).toBe(403);
  });

  it('sanitizes uploaded SVG files', async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><script>alert(1)</script><rect width="20" height="10" fill="blue"/></svg>');
    const res = await alice.request('POST', '/api/files?name=logo.svg', svg);
    expect(res.status).toBe(201);
    const { file } = await res.json();
    expect(file).toMatchObject({ mime: 'image/svg+xml', width: 20, height: 10 });
    const body = await (await alice.request('GET', file.url)).text();
    expect(body).not.toContain('script');
    expect(body).toContain('fill="#0000ff"');
  });

  it('removes a deleted user together with their banners and uploads', async () => {
    const created = await admin.json('POST', '/api/admin/users', { email: 'temp@example.com', name: 'Temp', password: 'temp-password', role: 'user' });
    const temp = new Session(app.url);
    await temp.login('temp@example.com', 'temp-password');
    const upload = await (await temp.request('POST', '/api/files?name=a.png', pngOf(8, 8))).json();
    const banner = (await temp.json('POST', '/api/banners', { styleId: 1 })).data.banner;
    expect((await admin.json('DELETE', `/api/admin/users/${created.data.user.id}`)).status).toBe(200);
    expect((await admin.request('GET', upload.file.url)).status).toBe(404);
    expect((await admin.request('GET', `/api/variants/${banner.currentVariantId}/thumb`)).status).toBe(404);
    expect(app.deps.db.get('SELECT 1 FROM banners WHERE id = ?', banner.id)).toBeUndefined();
  });
});

describe('AI endpoints without credentials', () => {
  it('report that the AI is not configured', async () => {
    expect((await alice.json('GET', '/api/info')).data).toMatchObject({ aiConfigured: false });
    const banners = (await alice.json('GET', '/api/banners')).data.banners;
    const res = await alice.json('POST', `/api/banners/${banners[0].id}/generate`, { text: 'Some article text' });
    expect(res.status).toBe(503);
    expect(res.data.error.code).toBe('ai_not_configured');
  });
});
