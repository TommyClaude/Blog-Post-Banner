// Everything one user has made: their banners and every image (variant) of each.
import { ArrowLeft, Download, ExternalLink, Images } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { variantSource, variantThumbUrl, type AdminBannerDto, type AdminUserDto, type VariantMetaDto } from '../../../shared/api';
import { api, errorMessage } from '../api';
import { roleName } from '../auth';
import { cx, EmptyState, ErrorNote, formatDate, Modal, Spinner } from '../components/ui';
import { t } from '../i18n';
import { exportBaseName } from '../lib/filename';

/** The banner's name; the default name the server gives is shown in the interface language. */
const bannerName = (name: string) => (name === 'Banner chưa đặt tên' ? t(name) : name);

interface Preview {
  banner: AdminBannerDto;
  variant: VariantMetaDto;
  index: number;
}

export function AdminUserBannersPage() {
  const userId = Number(useParams().id);
  const [data, setData] = useState<{ user: AdminUserDto; banners: AdminBannerDto[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    api.get<{ user: AdminUserDto; banners: AdminBannerDto[] }>(`/api/admin/users/${userId}/banners`).then(
      (res) => !cancelled && setData(res),
      (err) => !cancelled && setError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [userId]);

  return (
    <div className="page">
      <Link to="/admin/users" className="back-link">
        <ArrowLeft size={15} /> {t('Tất cả người dùng')}
      </Link>

      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && (
        <div className="page-center">
          <Spinner size={22} />
        </div>
      )}
      {data && (
        <>
          <div className="page-head">
            <div>
              <h1>{t('Ảnh của {name}', { name: data.user.name })}</h1>
              <p>
                {data.user.email} · {roleName(data.user.role)}
                {data.user.disabled ? ` · ${t('Đã khóa')}` : ''} · {t('đăng nhập gần nhất {date}', { date: formatDate(data.user.lastLoginAt) })}
              </p>
            </div>
          </div>
          <div className="stats">
            <div className="stat">
              <strong>{data.user.bannerCount}</strong>
              <span>{t('Banner')}</span>
            </div>
            <div className="stat">
              <strong>{data.user.variantCount}</strong>
              <span>{t('Ảnh đã tạo')}</span>
            </div>
            <div className="stat">
              <strong>{data.user.aiRequestCount}</strong>
              <span>{t('Lượt dùng AI')}</span>
            </div>
          </div>

          {data.banners.length === 0 && <EmptyState icon={<Images size={34} />} title={t('Người này chưa tạo banner nào')} />}

          {data.banners.map((banner) => (
            <section key={banner.id} className="user-banner">
              <header>
                <div>
                  <h2>{bannerName(banner.name)}</h2>
                  <span className="banner-meta">
                    {t('Style {style}', { style: banner.styleName })} · {banner.variants.length === 1 ? t('1 ảnh') : t('{count} ảnh', { count: banner.variants.length })} ·{' '}
                    {t('tạo {created} · sửa {updated}', { created: formatDate(banner.createdAt), updated: formatDate(banner.updatedAt) })}
                  </span>
                </div>
                {banner.sourceUrl && (
                  <a href={banner.sourceUrl} target="_blank" rel="noreferrer noopener" className="source-link" title={banner.sourceUrl}>
                    <ExternalLink size={14} /> {t('Bài viết nguồn')}
                  </a>
                )}
              </header>
              <div className="variant-grid">
                {banner.variants.map((variant, index) => (
                  <button key={variant.id} type="button" className={cx('variant-tile', variant.id === banner.currentVariantId && 'is-current')} onClick={() => setPreview({ banner, variant, index })}>
                    <img src={variantThumbUrl(variant.id, variant.updatedAt, 0.25)} alt={t('Ảnh {n} của banner {name}', { n: index + 1, name: bannerName(banner.name) })} loading="lazy" />
                    <span>
                      {t('Ảnh {n}', { n: index + 1 })} · {t(variantSource(variant))}
                      {variant.id === banner.currentVariantId ? ` · ${t('đang dùng')}` : ''}
                    </span>
                    <small>{formatDate(variant.createdAt)}</small>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </>
      )}

      {preview && (
        <Modal
          title={`${bannerName(preview.banner.name)} — ${t('ảnh {n}', { n: preview.index + 1 })}`}
          onClose={() => setPreview(null)}
          width={920}
          footer={
            <a className="btn btn-primary" href={variantThumbUrl(preview.variant.id, preview.variant.updatedAt, 1)} download={`${exportBaseName(preview.banner.sourceUrl, [preview.banner.name])}-${preview.index + 1}.png`}>
              <Download size={16} />
              <span>{t('Tải ảnh PNG')}</span>
            </a>
          }
        >
          <img className="preview-image" src={variantThumbUrl(preview.variant.id, preview.variant.updatedAt, 1)} alt={t('Ảnh {n} của banner {name}', { n: preview.index + 1, name: bannerName(preview.banner.name) })} />
          <p className="muted">
            {t(variantSource(preview.variant))}
            {preview.variant.model ? ` (${preview.variant.model})` : ''} ·{' '}
            {t('tạo {created} · sửa {updated}', { created: formatDate(preview.variant.createdAt), updated: formatDate(preview.variant.updatedAt) })}
          </p>
          {preview.variant.concept && <p className="muted">{t('Ý tưởng hình minh họa: {concept}', { concept: preview.variant.concept })}</p>}
        </Modal>
      )}
    </div>
  );
}
