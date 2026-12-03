// Everything one user has made: their banners and every image (variant) of each.
import { ArrowLeft, Download, ExternalLink, Images } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { variantThumbUrl, type AdminBannerDto, type AdminUserDto, type VariantMetaDto, type VariantOrigin } from '../../../shared/api';
import { api, errorMessage } from '../api';
import { cx, EmptyState, ErrorNote, formatDate, Modal, Spinner } from '../components/ui';
import { fileSlug } from '../lib/assets';

const ORIGIN_LABELS: Record<VariantOrigin, string> = { template: 'Mẫu gốc', auto: 'AI tự động', chat: 'Chat với AI', copy: 'Bản sao' };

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
        <ArrowLeft size={15} /> Tất cả người dùng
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
              <h1>Ảnh của {data.user.name}</h1>
              <p>
                {data.user.email} · {data.user.role === 'admin' ? 'Quản trị viên' : 'Người dùng'}
                {data.user.disabled ? ' · Đã khóa' : ''} · đăng nhập gần nhất {formatDate(data.user.lastLoginAt)}
              </p>
            </div>
          </div>
          <div className="stats">
            <div className="stat">
              <strong>{data.user.bannerCount}</strong>
              <span>Banner</span>
            </div>
            <div className="stat">
              <strong>{data.user.variantCount}</strong>
              <span>Ảnh đã tạo</span>
            </div>
            <div className="stat">
              <strong>{data.user.aiRequestCount}</strong>
              <span>Lượt dùng AI</span>
            </div>
          </div>

          {data.banners.length === 0 && <EmptyState icon={<Images size={34} />} title="Người này chưa tạo banner nào" />}

          {data.banners.map((banner) => (
            <section key={banner.id} className="user-banner">
              <header>
                <div>
                  <h2>{banner.name}</h2>
                  <span className="banner-meta">
                    Style {banner.styleName} · {banner.variants.length} ảnh · tạo {formatDate(banner.createdAt)} · sửa {formatDate(banner.updatedAt)}
                  </span>
                </div>
                {banner.sourceUrl && (
                  <a href={banner.sourceUrl} target="_blank" rel="noreferrer noopener" className="source-link" title={banner.sourceUrl}>
                    <ExternalLink size={14} /> Bài viết nguồn
                  </a>
                )}
              </header>
              <div className="variant-grid">
                {banner.variants.map((variant, index) => (
                  <button key={variant.id} type="button" className={cx('variant-tile', variant.id === banner.currentVariantId && 'is-current')} onClick={() => setPreview({ banner, variant, index })}>
                    <img src={variantThumbUrl(variant.id, variant.updatedAt, 0.25)} alt={`Ảnh ${index + 1} của banner ${banner.name}`} loading="lazy" />
                    <span>
                      Ảnh {index + 1} · {ORIGIN_LABELS[variant.origin]}
                      {variant.id === banner.currentVariantId ? ' · đang dùng' : ''}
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
          title={`${preview.banner.name} — ảnh ${preview.index + 1}`}
          onClose={() => setPreview(null)}
          width={920}
          footer={
            <a className="btn btn-primary" href={variantThumbUrl(preview.variant.id, preview.variant.updatedAt, 1)} download={`${fileSlug(preview.banner.name)}-${preview.index + 1}.png`}>
              <Download size={16} />
              <span>Tải ảnh PNG</span>
            </a>
          }
        >
          <img className="preview-image" src={variantThumbUrl(preview.variant.id, preview.variant.updatedAt, 1)} alt={`Ảnh ${preview.index + 1} của banner ${preview.banner.name}`} />
          <p className="muted">
            {ORIGIN_LABELS[preview.variant.origin]} · tạo {formatDate(preview.variant.createdAt)} · sửa {formatDate(preview.variant.updatedAt)}
          </p>
          {preview.variant.concept && <p className="muted">Ý tưởng hình minh họa: {preview.variant.concept}</p>}
        </Modal>
      )}
    </div>
  );
}
