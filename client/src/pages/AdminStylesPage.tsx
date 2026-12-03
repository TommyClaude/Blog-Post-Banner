// Administration of styles: the list, and the dialog that starts a new style.
import { Archive, ArchiveRestore, Copy, Palette, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { StyleDto } from '../../../shared/api';
import { api, errorMessage } from '../api';
import { DocPreview } from '../components/DocPreview';
import { Button, confirmDialog, cx, EmptyState, ErrorNote, Field, formatDate, IconButton, Modal, Spinner, toast } from '../components/ui';

function CreateDialog({ styles, onClose }: { styles: StyleDto[]; onClose(): void }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [fromStyleId, setFromStyleId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('Tên style không được để trống.');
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
      title="Tạo style mới"
      onClose={onClose}
      width={480}
      footer={
        <>
          <Button onClick={onClose}>Hủy</Button>
          <Button variant="primary" type="submit" form="create-style" busy={busy} icon={<Plus size={16} />}>
            Tạo style
          </Button>
        </>
      }
    >
      <form id="create-style" className="form" onSubmit={(e) => void submit(e)}>
        <Field label="Tên style">
          <input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Ví dụ: YayCommerce" required />
        </Field>
        <Field label="Mô tả ngắn (không bắt buộc)" hint="Người dùng thấy dòng này khi chọn style cho banner mới.">
          <input className="input" value={description} maxLength={400} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Bắt đầu từ" hint="Sao chép thì giữ nguyên định nghĩa, bảng màu, logo và bố cục của style gốc để bạn sửa tiếp.">
          <select className="input" value={fromStyleId} onChange={(e) => setFromStyleId(e.target.value)}>
            <option value="">Style trống</option>
            {styles.map((s) => (
              <option key={s.id} value={s.id}>
                Bản sao của “{s.name}”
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
      toast(archived ? 'Đã lưu trữ style. Banner cũ vẫn dùng được, nhưng không tạo banner mới từ style này.' : 'Style đã hoạt động trở lại.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const duplicate = async (style: StyleDto) => {
    try {
      const res = await api.post<{ style: StyleDto }>('/api/styles', { name: `${style.name} (bản sao)`.slice(0, 80), fromStyleId: style.id });
      setStyles((list) => [...(list ?? []), res.style]);
      toast('Đã nhân bản style.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const remove = async (style: StyleDto) => {
    const ok = await confirmDialog({
      title: 'Xóa style?',
      message: (
        <>
          Style <strong>{style.name}</strong> cùng logo và banner mẫu của nó sẽ bị xóa. Thao tác này không hoàn tác được.
        </>
      ),
      confirmLabel: 'Xóa style',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/api/styles/${style.id}`);
      setStyles((list) => (list ?? []).filter((s) => s.id !== style.id));
      toast('Đã xóa style.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Style</h1>
          <p>Mỗi style định nghĩa cách thiết kế: lời dặn cho AI, kích thước, padding, font, bảng màu, logo và bố cục mẫu.</p>
        </div>
        <div className="page-actions">
          <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>
            Tạo style mới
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
        <EmptyState icon={<Palette size={34} />} title="Chưa có style nào">
          <p>Tạo style đầu tiên để mọi người bắt đầu thiết kế banner.</p>
        </EmptyState>
      )}

      <div className="style-grid">
        {(styles ?? []).map((style) => (
          <article key={style.id} className={cx('style-card', style.archived && 'is-off')}>
            <Link to={`/admin/styles/${style.id}`} className="style-thumb" aria-label={`Chỉnh sửa style ${style.name}`}>
              <DocPreview doc={style.config.template} width={420} />
            </Link>
            <div className="style-body">
              <h2>
                <Link to={`/admin/styles/${style.id}`}>{style.name}</Link>
                {style.archived && <span className="tag">Đã lưu trữ</span>}
              </h2>
              {style.description && <p>{style.description}</p>}
              <span className="banner-meta">
                {style.config.width} × {style.config.height}px · {style.config.fontFamily} · {style.config.palettes.length} bảng màu · {style.config.assets.length} logo/ảnh · {style.bannerCount} banner đang dùng
              </span>
              <span className="banner-meta">Sửa lần cuối {formatDate(style.updatedAt)}</span>
            </div>
            <div className="style-actions">
              <Link to={`/admin/styles/${style.id}`} className="btn btn-default btn-sm">
                <Pencil size={14} />
                <span>Chỉnh sửa</span>
              </Link>
              <IconButton label="Nhân bản" onClick={() => void duplicate(style)}>
                <Copy size={15} />
              </IconButton>
              <IconButton label={style.archived ? 'Bỏ lưu trữ' : 'Lưu trữ (ẩn khỏi danh sách tạo banner)'} onClick={() => void setArchived(style, !style.archived)}>
                {style.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
              </IconButton>
              <IconButton
                label={style.bannerCount > 0 ? `Đang có ${style.bannerCount} banner dùng style này nên không xóa được` : 'Xóa'}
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
