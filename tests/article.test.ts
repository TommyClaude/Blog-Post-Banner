import { describe, expect, it } from 'vitest';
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
