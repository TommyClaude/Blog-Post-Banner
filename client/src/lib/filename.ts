// File names for exported banners, made for search engines: the article's own URL slug when there is one
// (it already carries the post's keyword), else the banner's heading or name; lowercase, hyphenated, short.

/** The longest name kept; longer ones are cut between words. */
const MAX_LENGTH = 60;

/** Words that add nothing at the end of a cut name ("…-for-woocommerce" yes, "…-for" no). */
const TRAILING = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'vs', 'with', 'your']);

/** Lowercase ASCII words joined with hyphens: accents dropped, everything else a separator. */
export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Cut a slug to MAX_LENGTH between words, without a dangling small word at the end. */
function shorten(slug: string): string {
  const words = slug.split('-').filter(Boolean);
  const out: string[] = [];
  for (const word of words) {
    if ([...out, word].join('-').length > MAX_LENGTH) break;
    out.push(word);
  }
  while (out.length > 1 && TRAILING.has(out[out.length - 1])) out.pop();
  // A single word longer than the limit is cut as it is.
  return out.length ? out.join('-') : slug.slice(0, MAX_LENGTH);
}

/**
 * The slug of an article link: its last path segment ("…/customize-label-for-woocommerce/" →
 * "customize-label-for-woocommerce"). Links whose last segment is not a readable slug (an id, "index.html",
 * a query-only link such as "?p=123") give null.
 */
export function urlSlug(url: string | null | undefined): string | null {
  if (!url) return null;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  const last = path.split('/').filter(Boolean).pop();
  if (!last) return null;
  let segment: string;
  try {
    segment = decodeURIComponent(last);
  } catch {
    segment = last;
  }
  const slug = slugify(segment.replace(/\.(html?|php|aspx?)$/i, ''));
  // A readable slug has at least two words with letters: "123", "p", "index" or "amp" are not one.
  const words = slug.split('-').filter((w) => /[a-z]/.test(w));
  return words.length >= 2 ? slug : null;
}

/**
 * The base name (no extension) of an exported banner. `texts` are the fallbacks in order, such as the
 * heading on the banner and the banner's name; the first one that gives a slug is used.
 */
export function exportBaseName(articleUrl: string | null | undefined, texts: Array<string | null | undefined>): string {
  const fromUrl = urlSlug(articleUrl);
  if (fromUrl) return shorten(fromUrl);
  for (const text of texts) {
    const slug = text ? slugify(text) : '';
    if (slug) return shorten(slug);
  }
  return 'banner';
}
