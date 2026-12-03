// Runs fetchArticle in a process of its own and prints the outcome as JSON.
// Node decides at startup whether it honours HTTP(S)_PROXY, so the proxy tests
// need a fresh process for every combination of settings.
import dns from 'node:dns/promises';
import { fetchArticle } from '../../server/src/ai/article';

// Stand-in name service, so the scenarios need no network: one name maps to
// this machine, the others are unknown here, as they would be behind a proxy.
const NAMES: Record<string, string | null> = { 'intranet.test': '127.0.0.1', 'article.test': null, 'skipme.test': null };
const realLookup = dns.lookup.bind(dns) as (host: string, options?: unknown) => Promise<unknown>;
(dns as { lookup: unknown }).lookup = async (host: string, options?: unknown) => {
  if (!(host in NAMES)) return realLookup(host, options);
  const address = NAMES[host];
  if (!address) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' });
  return [{ address, family: 4 }];
};

try {
  const article = await fetchArticle(process.argv[2] ?? '');
  console.log(JSON.stringify({ ok: true, title: article.title }));
} catch (err) {
  console.log(JSON.stringify({ ok: false, message: err instanceof Error ? err.message : String(err) }));
}
process.exit(0);
