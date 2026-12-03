// "Banner của tôi": every banner of the signed-in user, and the dialog that starts a new one.
import { ImagePlus, Images, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { variantThumbUrl, type BannerDetailDto, type BannerSummaryDto, type StyleDto } from '../../../shared/api';
import { api, errorMessage } from '../api';
import { DocPreview } from '../components/DocPreview';
import { Button, confirmDialog, cx, EmptyState, ErrorNote, Field, formatDate, IconButton, Modal, Spinner, toast } from '../components/ui';
import { t } from '../i18n';

/** The name the server gives a banner nobody has named yet; only its display is translated. */
const DEFAULT_BANNER_NAME = 'Banner chưa đặt tên';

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

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? (banners ?? []).filter((b) => displayName(b).toLowerCase().includes(q)) : (banners ?? []);
  }, [banners, query]);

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
              <input className="input" placeholder={t('Tìm theo tên…')} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t('Tìm banner theo tên')} />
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
      {banners && banners.length > 0 && shown.length === 0 && <p className="muted">{t('Không có banner nào khớp với “{query}”.', { query: query.trim() })}</p>}

      <div className="banner-grid">
        {shown.map((banner) => (
          <article key={banner.id} className="banner-card">
            <Link to={`/banners/${banner.id}`} className="banner-thumb" aria-label={t('Mở banner {name}', { name: displayName(banner) })}>
              <img src={variantThumbUrl(banner.currentVariantId, banner.currentVariantUpdatedAt, 0.5)} alt="" loading="lazy" />
            </Link>
            <div className="banner-info">
              <Link to={`/banners/${banner.id}`} className="banner-name" title={displayName(banner)}>
                {displayName(banner)}
              </Link>
              <span className="banner-meta">
                {banner.styleName} · {banner.variantCount === 1 ? t('1 mẫu') : t('{n} mẫu', { n: banner.variantCount })} · {t('sửa {date}', { date: formatDate(banner.updatedAt) })}
              </span>
            </div>
            <div className="banner-actions">
              <IconButton label={t('Đổi tên')} onClick={() => setRenaming(banner)}>
                <Pencil size={15} />
              </IconButton>
              <IconButton label={t('Xóa banner')} className="is-danger" onClick={() => void remove(banner)}>
                <Trash2 size={15} />
              </IconButton>
            </div>
          </article>
        ))}
      </div>

      {creating && <CreateDialog styles={styles} onClose={() => setCreating(false)} />}
      {renaming && <RenameDialog banner={renaming} onClose={() => setRenaming(null)} onRenamed={(next) => setBanners((list) => (list ?? []).map((b) => (b.id === next.id ? next : b)))} />}
    </div>
  );
}
