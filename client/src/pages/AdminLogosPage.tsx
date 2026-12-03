// The library of official brand logos the AI places on banners.
import { Search, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { BrandLogoDto, BrandLookupDto } from '../../../shared/api';
import { api, errorMessage } from '../api';
import { Button, confirmDialog, ErrorNote, Field, IconButton, Spinner, Tip, toast } from '../components/ui';
import { t } from '../i18n';

function AddLogo({ onAdded }: { onAdded(logo: BrandLogoDto): void }) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [aliases, setAliases] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const preview = file ? URL.createObjectURL(file) : null;
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return setError(t('Hãy chọn file logo.'));
    if (!name.trim()) return setError(t('Hãy nhập tên thương hiệu.'));
    setBusy(true);
    setError(null);
    try {
      const uploaded = await api.upload(file, 'style');
      const { logo } = await api.post<{ logo: BrandLogoDto }>('/api/admin/logos', {
        name: name.trim(),
        aliases: aliases.split(',').map((a) => a.trim()).filter(Boolean),
        fileId: uploaded.id,
      });
      onAdded(logo);
      setFile(null);
      setName('');
      setAliases('');
      toast(t('Đã thêm logo {name}.', { name: logo.name }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="logo-add" onSubmit={(e) => void submit(e)}>
      <button type="button" className="logo-drop" onClick={() => fileRef.current?.click()}>
        {preview ? <img src={preview} alt="" /> : <Upload size={20} />}
        <span>{file ? file.name : t('Chọn file logo (SVG hoặc PNG nền trong suốt)')}</span>
      </button>
      <input ref={fileRef} type="file" accept="image/svg+xml,image/png,image/webp" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      <Field label={t('Tên thương hiệu')}>
        <input className="input" value={name} maxLength={60} placeholder="Shopify" onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field
        label={
          <>
            {t('Tên khác')}
            <Tip text={t('Các cách gọi khác của thương hiệu trong bài viết, cách nhau bằng dấu phẩy. Ví dụ: Shopify Plus, Shopify POS.')} />
          </>
        }
      >
        <input className="input" value={aliases} placeholder="Shopify Plus, Shopify POS" onChange={(e) => setAliases(e.target.value)} />
      </Field>
      {error && <ErrorNote>{error}</ErrorNote>}
      <Button type="submit" variant="primary" busy={busy}>
        {t('Thêm logo')}
      </Button>
    </form>
  );
}

function Lookup() {
  const [name, setName] = useState('');
  const [result, setResult] = useState<BrandLookupDto | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const run = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      setResult((await api.get<{ result: BrandLookupDto | null }>(`/api/admin/logos/lookup?name=${encodeURIComponent(name.trim())}`)).result);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="logo-lookup" onSubmit={(e) => void run(e)}>
      <div className="input-icon">
        <Search size={15} />
        <input className="input" value={name} placeholder={t('Thử tìm một thương hiệu, ví dụ Stripe')} onChange={(e) => setName(e.target.value)} />
      </div>
      <Button type="submit" busy={busy}>
        {t('Tìm')}
      </Button>
      {result !== undefined && (
        <div className="logo-lookup-result">
          {result ? (
            <>
              <img src={result.url} alt={result.name} />
              <span>
                <strong>{result.name}</strong>
                {result.source === 'library' ? t('Logo trong thư viện') : t('Biểu tượng tự tạo từ Simple Icons (chưa có trong thư viện)')}
              </span>
            </>
          ) : (
            <span>{t('Không tìm thấy logo cho thương hiệu này. Hãy thêm vào thư viện.')}</span>
          )}
        </div>
      )}
    </form>
  );
}

export function AdminLogosPage() {
  const [logos, setLogos] = useState<BrandLogoDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ logos: BrandLogoDto[] }>('/api/admin/logos')
      .then((r) => setLogos(r.logos))
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const remove = async (logo: BrandLogoDto) => {
    const ok = await confirmDialog({ title: t('Xóa logo?'), message: t('Logo {name} sẽ bị xóa khỏi thư viện. Banner đã dùng logo này không bị ảnh hưởng.', { name: logo.name }), confirmLabel: t('Xóa logo'), danger: true });
    if (!ok) return;
    try {
      await api.delete(`/api/admin/logos/${logo.id}`);
      setLogos((list) => list?.filter((l) => l.id !== logo.id) ?? null);
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t('Logo thương hiệu')}</h1>
          <p>{t('Khi bài viết nhắc tới một thương hiệu, AI đặt logo của thương hiệu đó lên banner. AI dùng logo trong thư viện này trước; nếu chưa có, AI dùng biểu tượng tự tạo từ Simple Icons.')}</p>
        </div>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="logo-tools">
        <section className="logo-panel">
          <h2>{t('Thêm logo chính thức')}</h2>
          <AddLogo onAdded={(logo) => setLogos((list) => [...(list ?? []), logo].sort((a, b) => a.name.localeCompare(b.name)))} />
        </section>
        <section className="logo-panel">
          <h2>{t('AI sẽ dùng logo nào?')}</h2>
          <Lookup />
        </section>
      </div>
      {!logos && !error && (
        <div className="page-center">
          <Spinner size={22} />
        </div>
      )}
      {logos && logos.length === 0 && <p className="muted">{t('Thư viện chưa có logo nào.')}</p>}
      {logos && logos.length > 0 && (
        <div className="logo-grid">
          {logos.map((logo) => (
            <div key={logo.id} className="logo-card">
              <div className="logo-card-img">
                <img src={logo.url} alt={logo.name} />
              </div>
              <div className="logo-card-meta">
                <span>
                  <strong>{logo.name}</strong>
                  {logo.aliases.length > 0 && <small>{logo.aliases.join(', ')}</small>}
                </span>
                <IconButton label={t('Xóa logo')} className="is-danger" onClick={() => void remove(logo)}>
                  <Trash2 size={15} />
                </IconButton>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
