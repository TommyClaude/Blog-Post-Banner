// "Banner của tôi": every banner of the signed-in user, and the dialog that starts a new one.
import { ImagePlus, Images, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { variantThumbUrl, type BannerDetailDto, type BannerSummaryDto, type StyleDto } from '../../../shared/api';
import { api, errorMessage } from '../api';
import { DocPreview } from '../components/DocPreview';
import { Button, confirmDialog, cx, EmptyState, ErrorNote, Field, formatAgo, formatDate, IconButton, Modal, Pagination, Spinner, toast } from '../components/ui';
import { t } from '../i18n';

/** The name the server gives a banner nobody has named yet; only its display is translated. */
const DEFAULT_BANNER_NAME = 'Banner chưa đặt tên';

/** Banners per page: four rows of the widest grid. */
const PAGE_SIZE = 24;

const displayName = (banner: BannerSummaryDto) => (banner.name === DEFAULT_BANNER_NAME ? t(DEFAULT_BANNER_NAME) : banner.name);

function CreateDialog({ styles, onClose }: { styles: StyleDto[]; onClose(): void }) {
  const navigate = useNavigate();
  const [styleId, setStyleId] = useState<number | null>(styles[0]?.id ?? null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (styleId === null) return;
    setBusy(true);
    setError(null);
    try {
      const { banner } = await api.post<{ banner: BannerDetailDto }>('/api/banners', { styleId, ...(name.trim() ? { name: name.trim() } : {}) });
      navigate(`/banners/${banner.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t('Tạo banner mới')}
      onClose={onClose}
      width={720}
      footer={
        <>
          <Button onClick={onClose}>{t('Hủy')}</Button>
          <Button variant="primary" type="submit" form="create-banner" busy={busy} disabled={styleId === null} icon={<Plus size={16} />}>
            {t('Tạo banner')}
          </Button>
        </>
      }
    >
      <form id="create-banner" className="form" onSubmit={(e) => void submit(e)}>
        {styles.length === 0 ? (
          <ErrorNote>{t('Chưa có style nào để dùng. Hãy nhờ quản trị viên tạo style trước.')}</ErrorNote>
        ) : (
          <>
            <Field label={t('Tên banner (không bắt buộc)')} hint={t('Bỏ trống cũng được: khi tạo bằng AI, banner tự lấy tên theo tiêu đề bài viết.')}>
              <input className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder={t('Ví dụ: Bài hướng dẫn phí thanh toán')} />
            </Field>
            <div className="field">
              <span className="field-label">{t('Chọn style')}</span>
              <div className="style-picker">
                {styles.map((style) => (
                  <button key={style.id} type="button" className={cx('style-option', style.id === styleId && 'is-active')} onClick={() => setStyleId(style.id)} aria-pressed={style.id === styleId}>
                    <span className="style-option-preview">
                      <DocPreview doc={style.config.template} width={320} />
                    </span>
                    <strong>{style.name}</strong>
                    {style.description && <span>{t(style.description)}</span>}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Modal>
  );
}

function RenameDialog({ banner, onClose, onRenamed }: { banner: BannerSummaryDto; onClose(): void; onRenamed(banner: BannerSummaryDto): void }) {
  const [name, setName] = useState(banner.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next = name.trim();
    if (!next) return setError(t('Tên không được để trống.'));
    setBusy(true);
    setError(null);
    try {
      const res = await api.patch<{ banner: BannerSummaryDto }>(`/api/banners/${banner.id}`, { name: next });
      onRenamed(res.banner);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t('Đổi tên banner')}
      onClose={onClose}
      width={420}
      footer={
        <>
          <Button onClick={onClose}>{t('Hủy')}</Button>
          <Button variant="primary" type="submit" form="rename-banner" busy={busy}>
            {t('Lưu tên')}
          </Button>
        </>
      }
    >
      <form id="rename-banner" className="form" onSubmit={(e) => void submit(e)}>
        <Field label={t('Tên banner')}>
          <input className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Modal>
  );
}

export function LibraryPage() {
  const [banners, setBanners] = useState<BannerSummaryDto[] | null>(null);
  const [styles, setStyles] = useState<StyleDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<BannerSummaryDto | null>(null);
  const [query, setQuery] = useState('');
  // The style filter and the page live in the address, so going back from a banner returns to the same view.
  const [params, setParams] = useSearchParams();
  const styleFilter = Number(params.get('style')) || null;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const setView = (next: { style?: number | null; page?: number }) => {
    const out = new URLSearchParams(params);
    const style = next.style !== undefined ? next.style : styleFilter;
    if (style) out.set('style', String(style));
    else out.delete('style');
    const p = next.page ?? 1;
    if (p > 1) out.set('page', String(p));
    else out.delete('page');
    setParams(out, { replace: next.page === undefined });
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [list, styleList] = await Promise.all([api.get<{ banners: BannerSummaryDto[] }>('/api/banners'), api.get<{ styles: StyleDto[] }>('/api/styles')]);
        if (cancelled) return;
        setBanners(list.banners);
        setStyles(styleList.styles);
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // The styles the user's banners use, with how many banners each has; the filter shows only with two or more.
  const usedStyles = useMemo(() => {
    const counts = new Map<number, { id: number; name: string; count: number }>();
    for (const b of banners ?? []) {
      const entry = counts.get(b.styleId) ?? { id: b.styleId, name: b.styleName, count: 0 };
      entry.count++;
      counts.set(b.styleId, entry);
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [banners]);
  const activeStyle = usedStyles.some((s) => s.id === styleFilter) ? styleFilter : null;

  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (banners ?? []).filter((b) => (activeStyle === null || b.styleId === activeStyle) && (!q || displayName(b).toLowerCase().includes(q)));
  }, [banners, query, activeStyle]);
  const pages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const shown = matching.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const goTo = (n: number) => {
    setView({ page: n });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const remove = async (banner: BannerSummaryDto) => {
    const [before, after] = t('Banner {name} cùng {n} mẫu và hội thoại với AI của nó sẽ bị xóa. Thao tác này không hoàn tác được.', { n: banner.variantCount }).split('{name}');
    const ok = await confirmDialog({
      title: t('Xóa banner?'),
      message: (
        <>
          {before}
          <strong>{displayName(banner)}</strong>
          {after}
        </>
      ),
      confirmLabel: t('Xóa banner'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/api/banners/${banner.id}`);
      setBanners((list) => (list ?? []).filter((b) => b.id !== banner.id));
      toast(t('Đã xóa banner.'));
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t('Banner của tôi')}</h1>
          <p>{t('Mỗi banner giữ lại mọi mẫu bạn đã tạo, kể cả các mẫu AI vẽ.')}</p>
        </div>
        <div className="page-actions">
          {banners && banners.length > 0 && (
            <div className="input-icon search">
              <Search size={15} />
              <input
                className="input"
                placeholder={t('Tìm theo tên…')}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (current > 1) setView({});
                }}
                aria-label={t('Tìm banner theo tên')}
              />
            </div>
          )}
          <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>
            {t('Tạo banner mới')}
          </Button>
        </div>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}
      {!banners && !error && (
        <div className="page-center">
          <Spinner size={22} />
        </div>
      )}
      {banners && banners.length === 0 && (
        <EmptyState icon={<Images size={34} />} title={t('Chưa có banner nào')}>
          <p>{t('Tạo banner đầu tiên: chọn style, dán link bài viết và để AI vẽ, hoặc tự chỉnh trên canvas.')}</p>
          <Button variant="primary" icon={<ImagePlus size={16} />} onClick={() => setCreating(true)}>
            {t('Tạo banner mới')}
          </Button>
        </EmptyState>
      )}
      {usedStyles.length > 1 && (
        <div className="chips library-filter" role="group" aria-label={t('Lọc theo style')}>
          <button type="button" className={cx('chip', activeStyle === null && 'is-active')} aria-pressed={activeStyle === null} onClick={() => setView({ style: null })}>
            {t('Tất cả')} <span className="chip-count">{banners?.length}</span>
          </button>
          {usedStyles.map((s) => (
            <button key={s.id} type="button" className={cx('chip', activeStyle === s.id && 'is-active')} aria-pressed={activeStyle === s.id} onClick={() => setView({ style: s.id })}>
              {s.name} <span className="chip-count">{s.count}</span>
            </button>
          ))}
        </div>
      )}
      {banners && banners.length > 0 && matching.length === 0 && query.trim() && <p className="muted">{t('Không có banner nào khớp với “{query}”.', { query: query.trim() })}</p>}

      <div className="banner-grid">
        {shown.map((banner) => (
          <article key={banner.id} className="banner-card">
            <Link to={`/banners/${banner.id}`} className="banner-thumb" aria-label={t('Mở banner {name}', { name: displayName(banner) })}>
              <img src={variantThumbUrl(banner.currentVariantId, banner.currentVariantUpdatedAt, 0.5)} alt="" loading="lazy" />
            </Link>
            {/* Over the thumbnail's corner, shown on hover (always on touch screens), so the name gets the card's full width. */}
            <div className="banner-actions">
              <IconButton label={t('Đổi tên')} onClick={() => setRenaming(banner)}>
                <Pencil size={15} />
              </IconButton>
              <IconButton label={t('Xóa banner')} className="is-danger" onClick={() => void remove(banner)}>
                <Trash2 size={15} />
              </IconButton>
            </div>
            <div className="banner-info">
              <Link to={`/banners/${banner.id}`} className="banner-name" title={displayName(banner)}>
                {displayName(banner)}
              </Link>
              <div className="banner-card-meta">
                <span className="banner-style">{banner.styleName}</span>
                <span>{banner.variantCount === 1 ? t('1 mẫu') : t('{n} mẫu', { n: banner.variantCount })}</span>
                <span aria-hidden="true">·</span>
                <time dateTime={banner.updatedAt} title={t('Sửa lần cuối {date}', { date: formatDate(banner.updatedAt) })}>
                  {formatAgo(banner.updatedAt)}
                </time>
              </div>
            </div>
          </article>
        ))}
      </div>

      <Pagination page={current} pages={pages} onChange={goTo} />
      {pages > 1 && (
        <p className="muted pagination-note">
          {t('{from}–{to} trên {total} banner', { from: (current - 1) * PAGE_SIZE + 1, to: (current - 1) * PAGE_SIZE + shown.length, total: matching.length })}
        </p>
      )}

      {creating && <CreateDialog styles={styles} onClose={() => setCreating(false)} />}
      {renaming && <RenameDialog banner={renaming} onClose={() => setRenaming(null)} onRenamed={(next) => setBanners((list) => (list ?? []).map((b) => (b.id === next.id ? next : b)))} />}
    </div>
  );
}
