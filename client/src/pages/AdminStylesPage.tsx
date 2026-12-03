// Administration of styles: the list, and the dialog that starts a new style.
import { Archive, ArchiveRestore, Copy, Palette, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { StyleDto } from '../../../shared/api';
import { api, errorMessage } from '../api';
import { DocPreview } from '../components/DocPreview';
import { Button, confirmDialog, cx, EmptyState, ErrorNote, Field, formatDate, IconButton, Modal, Spinner, toast } from '../components/ui';
import { t } from '../i18n';

function CreateDialog({ styles, onClose }: { styles: StyleDto[]; onClose(): void }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [fromStyleId, setFromStyleId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError(t('Tên style không được để trống.'));
    setBusy(true);
    setError(null);
    try {
      const { style } = await api.post<{ style: StyleDto }>('/api/styles', {
        name: name.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(fromStyleId ? { fromStyleId: Number(fromStyleId) } : {}),
      });
      navigate(`/admin/styles/${style.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t('Tạo style mới')}
      onClose={onClose}
      width={480}
      footer={
        <>
          <Button onClick={onClose}>{t('Hủy')}</Button>
          <Button variant="primary" type="submit" form="create-style" busy={busy} icon={<Plus size={16} />}>
            {t('Tạo style')}
          </Button>
        </>
      }
    >
      <form id="create-style" className="form" onSubmit={(e) => void submit(e)}>
        <Field label={t('Tên style')}>
          <input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={t('Ví dụ: YayCommerce')} required />
        </Field>
        <Field label={t('Mô tả ngắn (không bắt buộc)')} hint={t('Người dùng thấy dòng này khi chọn style cho banner mới.')}>
          <input className="input" value={description} maxLength={400} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label={t('Bắt đầu từ')} hint={t('Sao chép thì giữ nguyên định nghĩa, bảng màu, logo và bố cục của style gốc để bạn sửa tiếp.')}>
          <select className="input" value={fromStyleId} onChange={(e) => setFromStyleId(e.target.value)}>
            <option value="">{t('Style trống')}</option>
            {styles.map((s) => (
              <option key={s.id} value={s.id}>
                {t('Bản sao của “{name}”', { name: s.name })}
              </option>
            ))}
          </select>
        </Field>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Modal>
  );
}

export function AdminStylesPage() {
  const [styles, setStyles] = useState<StyleDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.get<{ styles: StyleDto[] }>('/api/styles?all=1').then(
      (res) => !cancelled && setStyles(res.styles),
      (err) => !cancelled && setError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const setArchived = async (style: StyleDto, archived: boolean) => {
    try {
      const res = await api.put<{ style: StyleDto }>(`/api/styles/${style.id}`, { name: style.name, description: style.description, config: style.config, archived });
      setStyles((list) => (list ?? []).map((s) => (s.id === style.id ? res.style : s)));
      toast(archived ? t('Đã lưu trữ style. Banner cũ vẫn dùng được, nhưng không tạo banner mới từ style này.') : t('Style đã hoạt động trở lại.'));
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const duplicate = async (style: StyleDto) => {
    try {
      const res = await api.post<{ style: StyleDto }>('/api/styles', { name: t('{name} (bản sao)', { name: style.name }).slice(0, 80), fromStyleId: style.id });
      setStyles((list) => [...(list ?? []), res.style]);
      toast(t('Đã nhân bản style.'));
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const remove = async (style: StyleDto) => {
    const [before, after] = t('Style {name} cùng logo và banner mẫu của nó sẽ bị xóa. Thao tác này không hoàn tác được.').split('{name}');
    const ok = await confirmDialog({
      title: t('Xóa style?'),
      message: (
        <>
          {before}
          <strong>{style.name}</strong>
          {after}
        </>
      ),
      confirmLabel: t('Xóa style'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/api/styles/${style.id}`);
      setStyles((list) => (list ?? []).filter((s) => s.id !== style.id));
      toast(t('Đã xóa style.'));
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t('Style')}</h1>
          <p>{t('Mỗi style định nghĩa cách thiết kế: lời dặn cho AI, kích thước, padding, font, bảng màu, logo và bố cục mẫu.')}</p>
        </div>
        <div className="page-actions">
          <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>
            {t('Tạo style mới')}
          </Button>
        </div>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}
      {!styles && !error && (
        <div className="page-center">
          <Spinner size={22} />
        </div>
      )}
      {styles && styles.length === 0 && (
        <EmptyState icon={<Palette size={34} />} title={t('Chưa có style nào')}>
          <p>{t('Tạo style đầu tiên để mọi người bắt đầu thiết kế banner.')}</p>
        </EmptyState>
      )}

      <div className="style-grid">
        {(styles ?? []).map((style) => (
          <article key={style.id} className={cx('style-card', style.archived && 'is-off')}>
            <Link to={`/admin/styles/${style.id}`} className="style-thumb" aria-label={t('Chỉnh sửa style {name}', { name: style.name })}>
              <DocPreview doc={style.config.template} width={420} />
            </Link>
            <div className="style-body">
              <h2>
                <Link to={`/admin/styles/${style.id}`}>{style.name}</Link>
                {style.archived && <span className="tag">{t('Đã lưu trữ')}</span>}
              </h2>
              {style.description && <p>{t(style.description)}</p>}
              <span className="banner-meta">
                {style.config.width} × {style.config.height}px · {style.config.fontFamily} ·{' '}
                {style.config.palettes.length === 1 ? t('1 bảng màu') : t('{n} bảng màu', { n: style.config.palettes.length })} ·{' '}
                {style.config.assets.length === 1 ? t('1 logo/ảnh') : t('{n} logo/ảnh', { n: style.config.assets.length })} ·{' '}
                {style.bannerCount === 1 ? t('1 banner đang dùng') : t('{n} banner đang dùng', { n: style.bannerCount })}
              </span>
              <span className="banner-meta">{t('Sửa lần cuối {date}', { date: formatDate(style.updatedAt) })}</span>
            </div>
            <div className="style-actions">
              <Link to={`/admin/styles/${style.id}`} className="btn btn-default btn-sm">
                <Pencil size={14} />
                <span>{t('Chỉnh sửa')}</span>
              </Link>
              <IconButton label={t('Nhân bản')} onClick={() => void duplicate(style)}>
                <Copy size={15} />
              </IconButton>
              <IconButton label={style.archived ? t('Bỏ lưu trữ') : t('Lưu trữ (ẩn khỏi danh sách tạo banner)')} onClick={() => void setArchived(style, !style.archived)}>
                {style.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
              </IconButton>
              <IconButton
                label={style.bannerCount > 0 ? t('Đang có {n} banner dùng style này nên không xóa được', { n: style.bannerCount }) : t('Xóa')}
                className="is-danger"
                disabled={style.bannerCount > 0}
                onClick={() => void remove(style)}
              >
                <Trash2 size={15} />
              </IconButton>
            </div>
          </article>
        ))}
      </div>

      {creating && <CreateDialog styles={styles ?? []} onClose={() => setCreating(false)} />}
    </div>
  );
}
