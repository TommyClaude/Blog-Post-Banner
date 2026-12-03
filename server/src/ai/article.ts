// Fetches a blog article and extracts its readable text. The URL comes from a
// user, so the fetch refuses anything that is not a public web address.
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { HttpError } from '../http';

export interface Article {
  url: string | null;
  title: string;
  excerpt: string;
  /** Plain text of the article body, truncated. */
  text: string;
}

const MAX_BODY_BYTES = 3 * 1024 * 1024;
const MAX_TEXT_CHARS = 12_000;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 20_000;

const fail = (message: string) => new HttpError(422, message, 'article_failed');

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
];

/** True for addresses that must never be fetched: loopback, private, link-local, reserved. */
export function isBlockedAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const n = ipv4ToInt(address);
    return BLOCKED_V4.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (ipv4ToInt(base) & mask);
    });
  }
  if (net.isIPv6(address)) {
    const a = address.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
    if (mapped) return isBlockedAddress(mapped[1]);
    if (a === '::' || a === '::1') return true;
    const first = parseInt(a.split(':')[0] || '0', 16);
    return (
      (first & 0xfe00) === 0xfc00 || // unique local fc00::/7
      (first & 0xffc0) === 0xfe80 || // link-local fe80::/10
      (first & 0xff00) === 0xff00 || // multicast
      a.startsWith('64:ff9b:') || // NAT64
      a.startsWith('2001:db8:') // documentation
    );
  }
  return true;
}

type ProxyEnv = Record<string, string | undefined>;

// The type declarations leave out the agent's `options`, which hold the proxy settings Node gave it.
const globalProxyEnv = (agent: http.Agent): ProxyEnv | undefined => (agent as unknown as { options?: { proxyEnv?: ProxyEnv } }).options?.proxyEnv;

/**
 * Whether Node routes this process's requests through HTTP(S)_PROXY. Node reads
 * NODE_USE_ENV_PROXY once, at startup, so its global agent is the witness rather
 * than the environment: a flag that arrives later (from an --env-file, for one)
 * proxies nothing.
 */
export function envProxyActive(): boolean {
  return globalProxyEnv(https.globalAgent) !== undefined;
}

const proxyAgents = new Map<string, http.Agent | null>();

/**
 * The agent that sends requests of this protocol through the forward proxy, or
 * null when they leave this machine directly. It is built without NO_PROXY, so
 * every article request takes the same road: a host exempted from the proxy
 * would otherwise be fetched directly, past the address check.
 */
function proxyAgent(protocol: string): http.Agent | null {
  let agent = proxyAgents.get(protocol);
  if (agent === undefined) {
    const secure = protocol === 'https:';
    const env = globalProxyEnv(secure ? https.globalAgent : http.globalAgent);
    // Node prefers the lower-case spelling when both are set.
    const proxy = secure ? env?.https_proxy || env?.HTTPS_PROXY : env?.http_proxy || env?.HTTP_PROXY;
    if (!proxy) agent = null;
    else agent = secure ? new https.Agent({ proxyEnv: { https_proxy: proxy } } as https.AgentOptions) : new http.Agent({ proxyEnv: { http_proxy: proxy } } as http.AgentOptions);
    proxyAgents.set(protocol, agent);
  }
  return agent;
}

export function normalizeArticleUrl(input: string): URL {
  let raw = input.trim();
  if (!raw) throw fail('Hãy nhập link bài viết');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw fail('Link bài viết không hợp lệ');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw fail('Chỉ hỗ trợ link http hoặc https');
  if (url.username || url.password) throw fail('Link không được chứa tên đăng nhập hoặc mật khẩu');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw fail('Không thể đọc link nội bộ');
  }
  if (net.isIP(host) && isBlockedAddress(host)) throw fail('Không thể đọc link nội bộ');
  url.hash = '';
  return url;
}

interface ResolvedTarget {
  address: string;
  family: number;
}

/** How one request leaves this machine. */
interface Route {
  /** Set when the forward proxy carries the request; the proxy then resolves the name. */
  agent: http.Agent | null;
  /** The checked address to connect to, for a direct request. */
  target: ResolvedTarget | null;
}

/** How long a proxied request waits for this machine's own answer about a name. */
const PROXIED_LOOKUP_MS = 3000;

/** Choose the route for `url`, refusing a host that maps to an address that is not public. */
async function routeFor(url: URL): Promise<Route> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const agent = proxyAgent(url.protocol);
  // normalizeArticleUrl has already refused literal addresses that are not public.
  if (net.isIP(host)) return { agent, target: agent ? null : { address: host, family: net.isIPv6(host) ? 6 : 4 } };
  if (agent) {
    // The proxy resolves the name, and this machine may be unable to. What it can resolve is still checked.
    const known = await Promise.race([
      dns.lookup(host, { all: true }).catch(() => null),
      new Promise<null>((resolve) => setTimeout(resolve, PROXIED_LOOKUP_MS, null).unref()),
    ]);
    if (known?.some((a) => isBlockedAddress(a.address))) throw fail('Không thể đọc link nội bộ');
    return { agent, target: null };
  }
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw fail('Không tìm thấy trang web này');
  }
  if (addresses.length === 0 || addresses.some((a) => isBlockedAddress(a.address))) throw fail('Không thể đọc link nội bộ');
  return { agent: null, target: addresses[0] };
}

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function requestOnce(url: URL, { agent, target }: Route, signal: AbortSignal): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(
      url,
      {
        method: 'GET',
        signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; BlogBannerBot/1.0)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5',
          'Accept-Language': 'en,vi;q=0.8',
          'Accept-Encoding': 'gzip, deflate, br',
        },
        ...(agent ? { agent } : {}),
        // Connect to the address that was validated, so a second DNS answer cannot redirect the request.
        ...(target
          ? {
              lookup: ((_host: string, options: { all?: boolean }, cb: (...args: unknown[]) => void) => {
                if (options && options.all) cb(null, [{ address: target.address, family: target.family }]);
                else cb(null, target.address, target.family);
              }) as unknown as net.LookupFunction,
            }
          : {}),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          resolve({ status, headers: res.headers, body: Buffer.alloc(0) });
          return;
        }
        const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase();
        let stream: NodeJS.ReadableStream = res;
        if (encoding === 'gzip' || encoding === 'x-gzip') stream = res.pipe(zlib.createGunzip());
        else if (encoding === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (encoding === 'br') stream = res.pipe(zlib.createBrotliDecompress());
        const chunks: Buffer[] = [];
        let size = 0;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve({ status, headers: res.headers, body: Buffer.concat(chunks) });
        };
        stream.on('data', (chunk: Buffer) => {
          if (done) return;
          size += chunk.length;
          chunks.push(chunk);
          if (size >= MAX_BODY_BYTES) {
            // Enough to find the article; stop downloading.
            finish();
            req.destroy();
          }
        });
        stream.on('end', finish);
        stream.on('error', (err) => (chunks.length ? finish() : reject(err)));
      },
    );
    req.on('error', (err) => reject(err));
    req.end();
  });
}

function decodeBody(body: Buffer, contentType: string): string {
  let charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  if (!charset) {
    const head = body.toString('latin1', 0, Math.min(body.length, 4096));
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  }
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(body);
  } catch {
    return new TextDecoder('utf-8').decode(body);
  }
}

const squash = (s: string) => s.replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

function metaContent(document: any, selectors: string[]): string {
  for (const selector of selectors) {
    const value = document.querySelector(selector)?.getAttribute('content');
    if (value && value.trim()) return value.trim();
  }
  return '';
}

/** Drop a trailing " | Site name" / " - Site name" from a page title. */
function cleanTitle(title: string, siteName: string): string {
  let t = title.replace(/\s+/g, ' ').trim();
  const parts = t.split(/\s+[|–—-]\s+/);
  if (parts.length > 1) {
    const last = parts[parts.length - 1];
    if ((siteName && last.toLowerCase() === siteName.toLowerCase()) || last.split(' ').length <= 3) t = parts.slice(0, -1).join(' - ');
  }
  return t.slice(0, 300);
}

/** Pull the title, a short description and the body text out of an HTML page. */
export function extractArticle(html: string, url: string | null): Article {
  const { document } = parseHTML(html) as any;
  const siteName = metaContent(document, ['meta[property="og:site_name"]']);
  const metaTitle = metaContent(document, ['meta[property="og:title"]', 'meta[name="twitter:title"]']);
  const metaDescription = metaContent(document, ['meta[property="og:description"]', 'meta[name="description"]', 'meta[name="twitter:description"]']);
  const h1 = document.querySelector('h1')?.textContent?.trim() ?? '';
  const pageTitle = document.querySelector('title')?.textContent?.trim() ?? '';

  let text = '';
  let readerTitle = '';
  let readerExcerpt = '';
  try {
    const parsed = new Readability(document, { charThreshold: 200 }).parse();
    if (parsed) {
      text = squash(parsed.textContent ?? '');
      readerTitle = parsed.title ?? '';
      readerExcerpt = parsed.excerpt ?? '';
    }
  } catch {
    // Fall back to the raw body text below.
  }
  if (text.length < 200) {
    for (const el of Array.from(document.querySelectorAll('script, style, noscript, nav, header, footer, aside, form')) as any[]) el.remove();
    text = squash(document.body?.textContent ?? '');
  }
  const title = cleanTitle(h1 || metaTitle || readerTitle || pageTitle, siteName);
  if (!title && text.length < 200) throw fail('Không đọc được nội dung bài viết từ link này. Bạn có thể dán nội dung bài viết vào ô bên dưới.');
  return {
    url,
    title: title || 'Bài viết',
    excerpt: squash(metaDescription || readerExcerpt).slice(0, 500),
    text: text.slice(0, MAX_TEXT_CHARS),
  };
}

/** Download an article and extract it. Redirects are followed by hand so every hop is re-validated. */
export async function fetchArticle(input: string, outerSignal?: AbortSignal): Promise<Article> {
  let url = normalizeArticleUrl(input);
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = outerSignal ? AbortSignal.any([outerSignal, timeout]) : timeout;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await requestOnce(url, await routeFor(url), signal);
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.location;
        if (!location) throw fail('Trang web chuyển hướng không hợp lệ');
        url = normalizeArticleUrl(new URL(location, url).toString());
        continue;
      }
      if (res.status === 401 || res.status === 403) throw fail(`Trang web từ chối truy cập (mã ${res.status}). Bạn có thể dán nội dung bài viết vào ô bên dưới.`);
      if (res.status === 404) throw fail('Không tìm thấy bài viết ở link này (lỗi 404)');
      if (res.status < 200 || res.status >= 300) throw fail(`Trang web trả về lỗi ${res.status}`);
      const contentType = String(res.headers['content-type'] ?? '');
      if (contentType && !/html|xml|text\/plain/i.test(contentType)) throw fail('Link này không phải là một trang bài viết');
      return extractArticle(decodeBody(res.body, contentType), url.toString());
    }
    throw fail('Trang web chuyển hướng quá nhiều lần');
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (timeout.aborted) throw fail('Trang web phản hồi quá chậm. Bạn có thể dán nội dung bài viết vào ô bên dưới.');
    if (outerSignal?.aborted) throw err;
    throw fail('Không tải được bài viết từ link này. Bạn có thể dán nội dung bài viết vào ô bên dưới.');
  }
}

/** Build an article from text the user pasted. */
export function articleFromText(text: string, title: string | undefined, url: string | null): Article {
  const body = squash(text);
  const firstLine = body.split('\n')[0] ?? '';
  return {
    url,
    title: (title?.trim() || firstLine).slice(0, 300) || 'Bài viết',
    excerpt: '',
    text: body.slice(0, MAX_TEXT_CHARS),
  };
}
