// Auto mode: read an article, ask the model for the wording and the artwork,
// and add the result to the banner as a new variant.
import { z } from 'zod';
import type { GenerateEvent } from '../../../shared/api';
import type { ContentColorDto } from '../../../shared/api';
import { applyPalette, matchPalette, normalizeHex, paletteForBackground, readableBackground } from '../../../shared/doc';
import { BannerDoc, type StyleConfig } from '../../../shared/schema';
import type { UserRow } from '../auth';
import type { Deps } from '../app';
import { now } from '../db';
import type { SseStream } from '../http';
import { serverMeasurer } from '../render';
import {
  addVariant, DEFAULT_BANNER_NAME, getBannerRow, getBannerSummary, getStyle, getVariant, logGeneration, previousConcepts, readArticle, readContentColors,
  usedBackgrounds, usedPalettes,
  type StoredArticle,
} from '../store';
import { SvgError } from '../svg';
import { articleFromText, fetchArticle, normalizeArticleUrl } from './article';
import { addUsage, AiError, describeAiError, finalMessageOrRetry, messageText, noUsage, type UsageTotals } from './client';
import { generatePicture, marksWithBackground, placePicture } from './artworks';
import type { ImageProviderId } from './images';
import { composeVariant } from './compose';
import { AUTO_SYSTEM, autoOutputSchema, autoRequestText, stylePack, type AutoRequest } from './prompts';
import type { ProviderId, StyleDto } from '../../../shared/api';
import { brandKey, brandsCoveredBy, detectBrands, findBrandLogo, productNamesIn, resolveBrandLogo } from '../brands';
import { PROVIDERS } from '../settings';

export const GenerateBody = z.strictObject({
  /** Link to the article. May be omitted when the banner already has an article or `text` is given. */
  url: z.string().trim().max(2000).optional(),
  /** Article text pasted by the user, for pages the server cannot read. */
  text: z.string().max(200_000).optional(),
  title: z.string().trim().max(300).optional(),
  /** Keep the current title and badge; only the artwork (and the colours) change. */
  keepText: z.boolean().optional(),
  /** Keep the current colours. */
  keepPalette: z.boolean().optional(),
  /**
   * Extra variants made next to the main one: an image model (its main model, or a model named here) adds
   * a variant with its own picture; Claude with its comparison model adds a second complete design.
   */
  pictures: z
    .array(z.union([z.enum(['openai', 'gemini']), z.strictObject({ provider: z.enum(['anthropic', 'openai', 'gemini']), model: z.string().trim().min(1).max(100) })]))
    .max(6)
    .optional(),
});
export type GenerateBody = z.infer<typeof GenerateBody>;

const AutoOutput = z.object({
  title_lines: z.array(z.string()).min(1).max(8),
  category: z.string(),
  content_colours: z.array(z.object({ hex: z.string(), name: z.string() })).optional(),
  background: z.string().optional(),
  concept: z.string(),
  marks: z.array(z.object({ asset: z.string(), brand: z.string().optional(), x: z.number(), y: z.number(), width: z.number() })).optional(),
  /** The single mark of earlier answers. */
  mark: z.object({ asset: z.string(), x: z.number(), y: z.number(), width: z.number() }).optional(),
  svg: z.string().min(20),
});

export type AutoOutput = z.infer<typeof AutoOutput>;

/** The model answered, but with something that cannot be turned into a banner. Worth one more try. */
export class InvalidOutput extends Error {}

function safeUrl(input: string | undefined): string | null {
  if (!input) return null;
  try {
    return normalizeArticleUrl(input).toString();
  } catch {
    return null;
  }
}

async function resolveArticle(banner: { source_url: string | null; article: string | null }, body: GenerateBody, sse: SseStream<GenerateEvent>): Promise<{ article: StoredArticle; sourceUrl: string | null }> {
  const stored = readArticle(banner);
  const pasted = body.text?.trim();
  if (pasted) {
    const sourceUrl = safeUrl(body.url) ?? banner.source_url;
    return { article: articleFromText(pasted, body.title, sourceUrl), sourceUrl };
  }
  if (body.url) {
    const sourceUrl = normalizeArticleUrl(body.url).toString();
    // Asking for another variant of the same article does not fetch the page again.
    if (stored && stored.text && banner.source_url === sourceUrl) return { article: stored, sourceUrl };
    sse.send({ type: 'status', message: 'Đang đọc bài viết…' });
    return { article: await fetchArticle(sourceUrl, sse.signal), sourceUrl };
  }
  if (stored) return { article: stored, sourceUrl: banner.source_url };
  throw new AiError('Hãy nhập link bài viết hoặc dán nội dung bài viết.', 'no_article');
}

/** A palette this banner has not used yet; any other palette once all were used. */
function pickPalette(config: StyleConfig, used: number[], current: number): number {
  const all = config.palettes.map((_, i) => i);
  let pool = all.filter((i) => i !== current && !used.includes(i));
  if (pool.length === 0) pool = all.filter((i) => i !== current);
  if (pool.length === 0) pool = all;
  return pool[Math.floor(Math.random() * pool.length)];
}

/** The colours the model tied to the article's subject, cleaned up for storing and showing. */
function contentColours(output: AutoOutput, titleColor: string): ContentColorDto[] {
  const out: ContentColorDto[] = [];
  for (const c of output.content_colours ?? []) {
    const hex = normalizeHex(c.hex)?.slice(0, 7);
    const name = c.name.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!hex || !name) continue;
    const readable = readableBackground(hex, titleColor);
    if (!out.some((o) => o.hex === readable)) out.push({ hex: readable, name });
  }
  return out.slice(0, 4);
}

/**
 * Ask the model for a design (wording, colours, artwork) and turn its answer
 * into a result with `build`. An answer `build` rejects with InvalidOutput is
 * asked for once more.
 */
export async function askDesigner<T>(
  deps: Deps,
  input: { style: StyleDto; request: AutoRequest; signal?: AbortSignal; usage: UsageTotals; onStatus(message: string): void; model?: string },
  build: (output: AutoOutput) => T | Promise<T>,
): Promise<T> {
  const { ai } = deps;
  const pack = await stylePack(input.style, deps.files, serverMeasurer, deps.config.ai.maxReferences);
  const request = autoRequestText(input.request);
  // A second attempt is told what was wrong with the first, so it fixes that instead of repeating it.
  let problem: string | null = null;
  const start = () =>
    ai.stream(
      {
        max_tokens: ai.maxTokens,
        system: [{ type: 'text', text: AUTO_SYSTEM, cache_control: { type: 'ephemeral' } }],
        messages: [
          {
            role: 'user',
            content: [
              ...pack,
              { type: 'text', text: request },
              ...(problem
                ? [{ type: 'text' as const, text: `<previous_attempt>\nYour previous answer to this request could not be used: ${problem}\nAnswer again and make sure this does not happen again; keep the illustration within the limits above.\n</previous_attempt>` }]
                : []),
            ],
          },
        ],
        output_config: { format: { type: 'json_schema', schema: autoOutputSchema(input.style.config, (input.request.brandLogos ?? []).map((b) => b.key)) } },
      },
      input.signal,
      input.model,
    );

  for (let attempt = 1; ; attempt++) {
    input.onStatus(attempt === 1 ? 'AI đang lên ý tưởng…' : 'Bản vẽ chưa đạt, AI đang vẽ lại…');
    let drawing = false;
    const message = await finalMessageOrRetry(
      start,
      (stream) => {
        stream.on('text', () => {
          if (drawing) return;
          drawing = true;
          input.onStatus('AI đang vẽ hình minh họa…');
        });
      },
      input.signal,
    );
    addUsage(input.usage, message);
    try {
      // A refusal comes back as a normal response; its content is empty or partial.
      if (message.stop_reason === 'refusal') throw new AiError('AI từ chối tạo banner cho nội dung này. Hãy thử với một bài viết khác.', 'refusal');
      // Cut off for length: asking again would run out the same way, so the user hears why at once.
      if (message.stop_reason === 'max_tokens') {
        throw new AiError('AI suy nghĩ quá lâu nên câu trả lời bị cắt trước khi vẽ xong. Hãy giảm Effort của Claude trong Cài đặt AI (khuyên dùng high) rồi tạo lại.', 'max_tokens');
      }
      let output: AutoOutput;
      try {
        output = AutoOutput.parse(JSON.parse(messageText(message)));
      } catch {
        throw new InvalidOutput('Câu trả lời không đúng định dạng JSON yêu cầu');
      }
      try {
        return await build(output);
      } catch (err) {
        if (err instanceof SvgError) throw new InvalidOutput(err.message);
        if (err instanceof z.ZodError) throw new InvalidOutput(`Dữ liệu không hợp lệ: ${err.issues[0]?.path.join('.') ?? ''} ${err.issues[0]?.message ?? ''}`.trim());
        throw err;
      }
    } catch (err) {
      if (!(err instanceof InvalidOutput)) throw err;
      const reason = err.message.slice(0, 200);
      console.warn(`Auto design attempt ${attempt} rejected: ${reason}`);
      if (attempt >= 2) throw new AiError(`AI trả về hình minh họa không dùng được (${reason}). Hãy bấm tạo lại.`, 'invalid_output');
      problem = reason;
    }
  }
}

/**
 * The extra variants a request asks for, each as a provider and a model. Only the models an administrator
 * set up can be asked for: an image provider's main or comparison model, and Claude's comparison model
 * (its main model already makes the first variant).
 */
function chosenExtras(deps: Deps, body: GenerateBody): Array<{ provider: ProviderId; model: string }> {
  const out: Array<{ provider: ProviderId; model: string }> = [];
  for (const item of body.pictures ?? []) {
    const provider = typeof item === 'string' ? item : item.provider;
    const main = provider === 'anthropic' ? deps.ai.model : deps.settings.model(provider);
    const model = typeof item === 'string' ? main : item.model;
    const allowed = provider === 'anthropic' ? [deps.settings.compareModel('anthropic', main)] : [main, deps.settings.compareModel(provider, main)];
    if (!allowed.includes(model) || out.some((o) => o.provider === provider && o.model === model)) continue;
    out.push({ provider, model });
  }
  return out;
}

export async function runGenerate(deps: Deps, user: UserRow, bannerId: number, body: GenerateBody, sse: SseStream<GenerateEvent>, language: 'vi' | 'en' = 'vi'): Promise<void> {
  const { db, ai } = deps;
  const started = Date.now();
  const usage = noUsage();
  try {
    const banner = getBannerRow(db, bannerId, user.id);
    const style = getStyle(db, banner.style_id);
    const config = style.config;
    const current = getVariant(db, banner.current_variant_id);
    if (!current) throw new AiError('Không tìm thấy mẫu hiện tại của banner.', 'no_variant');

    const { article, sourceUrl } = await resolveArticle(banner, body, sse);
    const name = banner.name === DEFAULT_BANNER_NAME && article.title ? article.title.slice(0, 120) : banner.name;
    db.run('UPDATE banners SET source_url = ?, article = ?, name = ?, updated_at = ? WHERE id = ?', sourceUrl, JSON.stringify(article), name, now(), bannerId);
    sse.send({ type: 'article', article: { url: article.url, title: article.title, excerpt: article.excerpt } });

    const title = current.doc.elements.find((e) => e.type === 'text' && e.role === 'title');
    const badge = current.doc.elements.find((e) => e.type === 'badge' && e.role === 'badge');
    const titleColor = title?.type === 'text' ? title.color : '#ffffff';
    const keepText = Boolean(body.keepText) && title?.type === 'text';
    // Unless the user keeps the colours, the model picks the background: a colour of the article's subject, or one of the style's palettes.
    const fixedBackground = body.keepPalette ? current.doc.background : null;
    const used = usedBackgrounds(db, bannerId);

    // The logos of the brands the article names, so the model can show the real ones next to the artwork.
    const covered = brandsCoveredBy(config);
    const known = detectBrands(db, article, covered)
      .map((name) => findBrandLogo(db, deps.files, name))
      .filter((b): b is NonNullable<typeof b> => b !== null);
    // Product names in the title the tool does not know yet (a plugin such as YayMail) are looked up on WordPress.org before the model starts.
    const fresh = await Promise.all(
      productNamesIn(article.title)
        .filter((n) => !covered.has(brandKey(n)) && !known.some((b) => brandKey(b.name) === brandKey(n)))
        .map((n) => resolveBrandLogo(db, deps.files, n)),
    );
    const brands = [...known, ...fresh.filter((b): b is NonNullable<typeof b> => b !== null)]
      .filter((b, i, all) => all.findIndex((o) => o.asset.key === b.asset.key) === i)
      .slice(0, 3);
    const markConfig = { ...config, assets: [...config.assets, ...brands.map((b) => b.asset)] };
    const request: AutoRequest = {
      article,
      fixedBackground,
      usedBackgrounds: used,
      language,
      titleColor,
      badgeFill: badge?.type === 'badge' ? badge.fill : null,
      badgeText: badge?.type === 'badge' ? badge.color : null,
      brandLogos: brands.map((b) => ({ key: b.asset.key, description: b.asset.description, width: b.asset.width, height: b.asset.height, color: b.color })),
      previousConcepts: previousConcepts(db, bannerId),
      fixedText: keepText && title?.type === 'text' ? { titleLines: title.text.split('\n'), category: badge?.type === 'badge' ? badge.text : null } : null,
    };
    const build = async (output: AutoOutput) => {
      // Logos the model asked for by name are looked up now; one that is not found is left out.
      const marks = [];
      const asked: Array<{ asset: string; brand?: string; x: number; y: number; width: number }> = output.marks ?? (output.mark ? [output.mark] : []);
      for (const mark of asked) {
        if (mark.asset !== 'other_brand') {
          marks.push(mark);
          continue;
        }
        const found = mark.brand?.trim() ? await resolveBrandLogo(db, deps.files, mark.brand) : null;
        if (!found) continue;
        if (!markConfig.assets.some((a) => a.key === found.asset.key)) markConfig.assets.push(found.asset);
        marks.push({ ...mark, asset: found.asset.key });
      }
      let base = current.doc;
      if (!fixedBackground) {
        const chosen = normalizeHex(output.background ?? '')?.slice(0, 7);
        // Without a usable answer the first banner keeps the template's colours and later ones move to a palette not used yet.
        const currentPalette = matchPalette(current.doc, config.palettes);
        const fallback = current.origin === 'template' ? current.doc.background : config.palettes[pickPalette(config, usedPalettes(db, bannerId), currentPalette)].background;
        const background = chosen ? readableBackground(chosen, titleColor) : fallback;
        base = applyPalette(current.doc, paletteForBackground(background, config.palettes, titleColor));
      }
      const doc = composeVariant(
        base,
        markConfig,
        {
          ...(keepText ? {} : { titleLines: output.title_lines, category: output.category.trim().slice(0, 120) || undefined }),
          art: { svg: output.svg, concept: output.concept, marks },
        },
        serverMeasurer,
      );
      // The colours of the brands' own logos join the model's colours, after them, for one-click backgrounds.
      const colours = contentColours(output, titleColor);
      // An answer without colours keeps the banner's earlier ones, so nothing is added then either.
      for (const b of colours.length ? brands : []) {
        // A brand the model already gave a colour for (by name) keeps the model's colour.
        if (!b.color || colours.length >= 4 || colours.some((c) => c.name.toLowerCase().includes(b.name.toLowerCase()))) continue;
        const hex = readableBackground(b.color, titleColor);
        if (!colours.some((c) => c.hex === hex)) colours.push({ hex, name: b.name });
      }
      return { doc: BannerDoc.parse(doc), concept: output.concept.replace(/\s+/g, ' ').trim().slice(0, 600), colours };
    };

    // Extra variants. Claude's comparison model makes a complete design of its own from the same request, so it needs
    // nothing from the main design and starts at once, next to it. Each chosen image model adds the main design with
    // its own picture on a background of its own (the subject's colours first, then the style's palettes), so those
    // start once the main design is there. All of them run at the same time.
    const extras = chosenExtras(deps, body);
    // Stops the extras when the user cancels or the main design fails.
    const extraAbort = new AbortController();
    const stopExtras = () => extraAbort.abort();
    sse.signal.addEventListener('abort', stopExtras);
    let colours = readContentColors(banner);
    const runExtra = async ({ provider, model }: { provider: ProviderId; model: string }, make: (usage: UsageTotals) => Promise<{ doc: BannerDoc; concept: string | null }>) => {
      const started = Date.now();
      const extraUsage = noUsage();
      try {
        const { doc, concept } = await make(extraUsage);
        const extra = addVariant(db, { bannerId, origin: 'auto', concept, paletteIndex: null, doc, provider, model });
        sse.send({ type: 'variant', variant: extra, banner: getBannerSummary(db, bannerId, user.id), contentColors: colours });
      } catch (err) {
        const failure = describeAiError(err, model);
        if (provider === 'anthropic') {
          logGeneration(deps, { userId: user.id, bannerId, kind: 'auto', model, ...extraUsage, durationMs: Date.now() - started, status: failure.status, error: err instanceof Error ? err.message.slice(0, 500) : String(err) });
        }
        if (failure.status === 'aborted' || extraAbort.signal.aborted) return;
        if (!sse.closed) console.error(`[ai] extra variant by ${provider} (${model}) failed for banner ${bannerId}: ${err instanceof Error ? err.message : String(err)}`);
        sse.send({ type: 'notice', message: failure.message });
      }
    };

    const early = extras
      .filter((e) => e.provider === 'anthropic')
      .map((e) =>
        runExtra(e, async (extraUsage) => {
          const over = deps.settings.overBudget('anthropic');
          if (over) throw new AiError(over, 'budget_exceeded');
          const started = Date.now();
          const made = await askDesigner(deps, { style, signal: extraAbort.signal, usage: extraUsage, onStatus: () => {}, request, model: e.model }, build);
          logGeneration(deps, { userId: user.id, bannerId, kind: 'auto', model: e.model, ...extraUsage, durationMs: Date.now() - started, status: 'ok' });
          return { doc: made.doc, concept: made.concept || null };
        }),
      );

    let result: Awaited<ReturnType<typeof build>>;
    try {
      result = await askDesigner(
        deps,
        {
          style,
          signal: sse.signal,
          usage,
          onStatus: (message) => sse.send({ type: 'status', message }),
          request,
        },
        build,
      );
    } catch (err) {
      // Without the main design the request has failed: the comparison design stops too.
      stopExtras();
      await Promise.allSettled(early);
      throw err;
    }

    // The latest reading of the article decides which colours are offered; an empty answer keeps the earlier ones.
    if (result.colours.length) colours = result.colours;
    db.run('UPDATE banners SET content_colors = ? WHERE id = ?', JSON.stringify(colours), bannerId);
    const paletteIndex = matchPalette(result.doc, config.palettes);
    const variant = addVariant(db, { bannerId, origin: 'auto', concept: result.concept || null, paletteIndex: paletteIndex >= 0 ? paletteIndex : null, doc: result.doc, provider: 'anthropic', model: ai.model });
    logGeneration(deps, { userId: user.id, bannerId, kind: 'auto', model: ai.model, ...usage, durationMs: Date.now() - started, status: 'ok' });
    sse.send({ type: 'variant', variant, banner: getBannerSummary(db, bannerId, user.id), contentColors: colours });

    const pictures = extras.filter((e) => e.provider !== 'anthropic');
    if (extras.length) sse.send({ type: 'status', message: 'AI đang vẽ thêm mẫu…' });
    const taken = new Set([...used, result.doc.background.toLowerCase()]);
    const pool = [...colours.map((c) => c.hex), ...config.palettes.map((p) => p.background)].map((c) => c.toLowerCase());
    const wording = result.doc.elements.find((e) => e.type === 'text' && e.role === 'title');
    const main = result;
    const ownBackground = pictures.length ? await marksWithBackground(deps.files, main.doc) : new Set<string>();
    await Promise.all([
      ...early,
      ...pictures.map((e) =>
        runExtra(e, async () => {
          const provider = e.provider as ImageProviderId;
          const background = pool.find((c) => !taken.has(c)) ?? main.doc.background.toLowerCase();
          taken.add(background);
          const base = applyPalette(main.doc, paletteForBackground(background, config.palettes, titleColor));
          const picture = await generatePicture(
            deps, user, bannerId, provider,
            { title: wording?.type === 'text' ? wording.text.replace(/\n/g, ' ') : article.title, excerpt: article.excerpt, brief: config.brief, background: base.background },
            extraAbort.signal,
            e.model,
          );
          return { doc: BannerDoc.parse(placePicture(base, config, picture, serverMeasurer, ownBackground)), concept: `Hình do ${PROVIDERS[provider].label} vẽ` };
        }),
      ),
    ]);
    sse.send({ type: 'done' });
  } catch (err) {
    const { message, status } = describeAiError(err, ai.model);
    logGeneration(deps, {
      userId: user.id, bannerId, kind: 'auto', model: ai.model, ...usage, durationMs: Date.now() - started, status,
      error: err instanceof Error ? err.message.slice(0, 500) : String(err).slice(0, 500),
    });
    if (status !== 'aborted' && !sse.closed) console.error(`[ai] generate failed for banner ${bannerId}: ${err instanceof Error ? err.message : String(err)}`);
    sse.send({ type: 'error', message });
  } finally {
    sse.end();
  }
}
