import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { articleFromText, extractArticle, fetchArticle, isBlockedAddress, normalizeArticleUrl } from '../server/src/ai/article';
import { HttpError } from '../server/src/http';

describe('isBlockedAddress', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', 'not-an-ip'])(
    'blocks %s',
    (address) => expect(isBlockedAddress(address)).toBe(true),
  );

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '192.169.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('allows %s', (address) => expect(isBlockedAddress(address)).toBe(false));
});

describe('normalizeArticleUrl', () => {
  it('accepts web addresses, with or without a scheme', () => {
    expect(normalizeArticleUrl(' yaycommerce.com/blog/post/#comments ').toString()).toBe('https://yaycommerce.com/blog/post/');
    expect(normalizeArticleUrl('http://example.com/a?b=1').toString()).toBe('http://example.com/a?b=1');
  });

  it.each(['', 'ftp://example.com/file', 'file:///etc/passwd', 'https://user:secret@example.com/', 'http://localhost:3000/', 'http://app.localhost/', 'http://printer.local/', 'http://metadata.google.internal/', 'http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/', 'http://10.0.0.5:8080/admin', 'http://'])(
    'refuses %j',
    (input) => {
      expect(() => normalizeArticleUrl(input)).toThrow(HttpError);
    },
  );
});

describe('fetchArticle', () => {
  it('does not connect to internal addresses', async () => {
    await expect(fetchArticle('http://169.254.169.254/latest/meta-data/')).rejects.toMatchObject({ status: 422, code: 'article_failed' });
    await expect(fetchArticle('http://localhost:1/')).rejects.toMatchObject({ status: 422 });
  });
});

const PAGE = `<!doctype html><html><head>
  <title>How to Add Custom Fees to WooCommerce Payment Gateways - YayCommerce</title>
  <meta property="og:site_name" content="YayCommerce">
  <meta property="og:description" content="Charge an extra fee for specific payment methods.">
  </head><body>
  <header><nav><a href="/">Home</a><a href="/blog">Blog</a></nav></header>
  <article><h1>How to Add Custom Fees to WooCommerce Payment Gateways</h1>
  ${Array.from({ length: 12 }, (_, i) => `<p>Paragraph ${i + 1}: payment gateways charge merchants a processing fee, and many store owners want to pass a part of that cost on to the customer at checkout.</p>`).join('\n')}
  </article>
  <footer>Copyright YayCommerce</footer><script>window.tracking = 'do not read me';</script>
  </body></html>`;

// Node 22.21+ can send its requests through HTTP(S)_PROXY; older versions ignore the setting.
const envProxySupported =
  spawnSync(process.execPath, ['-p', "require('node:https').globalAgent.options.proxyEnv !== undefined"], { env: { ...process.env, NODE_USE_ENV_PROXY: '1' }, encoding: 'utf8' }).stdout.trim() === 'true';

describe('fetchArticle and a forward proxy', () => {
  const proxied: string[] = [];
  let internalHits = 0;
  let proxy: http.Server;
  let internal: http.Server;
  let proxyUrl = '';
  let internalPort = 0;
  let tmp = '';

  beforeAll(async () => {
    // A forward proxy that answers every request itself, and a server standing in for something on the internal network.
    proxy = http.createServer((req, res) => {
      proxied.push(req.url ?? '');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(PAGE);
    });
    internal = http.createServer((_req, res) => {
      internalHits++;
      res.end('<html><head><title>Secret</title></head><body>internal only</body></html>');
    });
    await Promise.all([new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r)), new Promise<void>((r) => internal.listen(0, '127.0.0.1', r))]);
    proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    internalPort = (internal.address() as AddressInfo).port;
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'banner-proxy-'));
  });

  afterAll(() => {
    proxy.close();
    internal.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  /** Fetch `url` in a new Node process started with the given proxy settings. */
  function run(url: string, env: Record<string, string>, nodeArgs: string[] = []): Promise<{ ok: boolean; title?: string; message?: string }> {
    const base: NodeJS.ProcessEnv = { ...process.env };
    for (const key of ['NODE_USE_ENV_PROXY', 'HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy']) delete base[key];
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [...nodeArgs, '--import', 'tsx', 'tests/helpers/fetch-article-cli.ts', url], { env: { ...base, ...env } });
      let out = '';
      let err = '';
      child.stdout.on('data', (chunk) => (out += chunk));
      child.stderr.on('data', (chunk) => (err += chunk));
      child.on('error', reject);
      child.on('close', () => {
        const line = out.trim().split('\n').pop() ?? '';
        try {
          resolve(JSON.parse(line));
        } catch {
          reject(new Error(`no result from the child process: ${out}${err}`));
        }
      });
    });
  }

  const proxyEnv = () => ({ NODE_USE_ENV_PROXY: '1', HTTP_PROXY: proxyUrl, NO_PROXY: 'intranet.test,skipme.test' });

  it.skipIf(!envProxySupported)('reads the article through the proxy when this machine cannot resolve the name', async () => {
    const result = await run('http://article.test/post', proxyEnv());
    expect(result).toEqual({ ok: true, title: 'How to Add Custom Fees to WooCommerce Payment Gateways' });
    expect(proxied).toContain('http://article.test/post');
  });

  it.skipIf(!envProxySupported)('keeps to the proxy for a host that NO_PROXY exempts', async () => {
    const result = await run('http://skipme.test/post', proxyEnv());
    expect(result.ok).toBe(true);
    expect(proxied).toContain('http://skipme.test/post');
  });

  it.skipIf(!envProxySupported)('refuses a name that maps to an internal address, proxy or not', async () => {
    const result = await run(`http://intranet.test:${internalPort}/secret`, proxyEnv());
    expect(result).toEqual({ ok: false, message: 'Không thể đọc link nội bộ' });
    expect(internalHits).toBe(0);
    expect(proxied.some((url) => url.includes('intranet.test'))).toBe(false);
  });

  it('still checks addresses when the proxy flag only arrives from an env file, where Node ignores it', async () => {
    const envFile = path.join(tmp, 'proxy.env');
    fs.writeFileSync(envFile, `NODE_USE_ENV_PROXY=1\nHTTP_PROXY=${proxyUrl}\nNO_PROXY=intranet.test\n`);
    const before = proxied.length;
    expect(await run(`http://intranet.test:${internalPort}/secret`, {}, [`--env-file=${envFile}`])).toEqual({ ok: false, message: 'Không thể đọc link nội bộ' });
    // Nothing is proxied in that process, so a name unknown to this machine cannot be reached at all.
    expect(await run('http://article.test/post', {}, [`--env-file=${envFile}`])).toEqual({ ok: false, message: 'Không tìm thấy trang web này' });
    expect(internalHits).toBe(0);
    expect(proxied.length).toBe(before);
  });
});

describe('extractArticle', () => {
  it('extracts the title, the description and the body text', () => {
    const article = extractArticle(PAGE, 'https://yaycommerce.com/post/');
    expect(article.title).toBe('How to Add Custom Fees to WooCommerce Payment Gateways');
    expect(article.excerpt).toBe('Charge an extra fee for specific payment methods.');
    expect(article.text).toContain('Paragraph 12: payment gateways');
    expect(article.text).not.toContain('do not read me');
    expect(article.url).toBe('https://yaycommerce.com/post/');
  });

  it('drops the site name from a page title', () => {
    const html = `<html><head><title>Best WooCommerce Lottery Plugins | YayCommerce</title></head><body><p>${'Lottery plugins let a store run prize draws. '.repeat(20)}</p></body></html>`;
    expect(extractArticle(html, null).title).toBe('Best WooCommerce Lottery Plugins');
  });

  it('limits the amount of text', () => {
    const html = `<html><head><title>Long</title></head><body><article><h1>Long read</h1>${`<p>${'word '.repeat(200)}</p>`.repeat(40)}</article></body></html>`;
    expect(extractArticle(html, null).text.length).toBeLessThanOrEqual(12_000);
  });

  it('fails on a page without content', () => {
    expect(() => extractArticle('<html><body><div id="app"></div><script>render()</script></body></html>', null)).toThrow(HttpError);
  });
});

describe('articleFromText', () => {
  it('uses the given title, or else the first line', () => {
    expect(articleFromText('First line\n\nBody of the post.', '  My title ', null).title).toBe('My title');
    const article = articleFromText('First line\n\nBody of the post.', undefined, 'https://example.com/p');
    expect(article.title).toBe('First line');
    expect(article.text).toContain('Body of the post.');
    expect(article.url).toBe('https://example.com/p');
  });
});
