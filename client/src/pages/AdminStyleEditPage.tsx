// The style editor. Left: the definition written for the AI, the layout numbers,
// the palettes, the logos. Middle: the template, the starting layout of every
// banner in this style, on the same canvas as the banner editor.
import { ArrowLeft, Check, CircleAlert, Eye, Layers as LayersIcon, Plus, Redo2, Save, SlidersHorizontal, Trash2, Undo2, Upload, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { FileDto, StyleDto } from '../../../shared/api';
import { applyPalette } from '../../../shared/doc';
import { FONT_FAMILIES } from '../../../shared/fonts';
import { fileUrl, type BannerDoc, type Box, type Palette, type StyleAsset, type StyleCategory, type StyleConfig } from '../../../shared/schema';
import { api, errorMessage } from '../api';
import { Button, ColorInput, confirmDialog, cx, ErrorNote, Field, IconButton, NumberInput, Spinner, toast } from '../components/ui';
import { Grid, Inspector, Section } from '../editor/Inspector';
import { InsertBar, Layers, useEditorShortcuts } from '../editor/Layers';
import { Stage } from '../editor/Stage';
import { createEditorStore, EditorContext, useEditor, type EditorStore } from '../editor/store';
import { t } from '../i18n';
import { fileSlug, loadFamily } from '../lib/assets';

const MAX_PALETTES = 40;
const MAX_CATEGORIES = 30;
const MAX_ASSETS = 40;
const MAX_REFERENCES = 16;
const ASSET_KEY_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/svg+xml';

type Update = (recipe: (config: StyleConfig) => StyleConfig) => void;

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Apply a change to the template and to every step of its undo history, for
 * values that belong to the style rather than to the layout (its size, its
 * font): undo must not bring the old value back.
 */
function rewriteDocs(store: EditorStore, recipe: (doc: BannerDoc) => BannerDoc): void {
  store.setState((s) => ({ doc: recipe(s.doc), past: s.past.map(recipe), future: s.future.map(recipe) }));
}

export function AdminStyleEditPage() {
  const id = Number(useParams().id);
  const [style, setStyle] = useState<StyleDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setStyle(null);
    setError(null);
    (async () => {
      try {
        const res = await api.get<{ style: StyleDto }>(`/api/styles/${id}`);
        await loadFamily(res.style.config.fontFamily);
        if (!cancelled) setStyle(res.style);
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (error) {
    return (
      <div className="page-center">
        <ErrorNote>{error}</ErrorNote>
        <Link to="/admin/styles" className="btn btn-default">
          <ArrowLeft size={16} />
          <span>{t('Về danh sách style')}</span>
        </Link>
      </div>
    );
  }
  if (!style) {
    return (
      <div className="page-center">
        <Spinner size={22} />
      </div>
    );
  }
  return <LoadedStyle key={style.id} initial={style} />;
}

function LoadedStyle({ initial }: { initial: StyleDto }) {
  const store = useMemo(() => createEditorStore({ doc: initial.config.template, style: initial.config, templateMode: true }), [initial]);
  return (
    <EditorContext.Provider value={store}>
      <StyleEditor initial={initial} store={store} />
    </EditorContext.Provider>
  );
}

function StyleEditor({ initial, store }: { initial: StyleDto; store: EditorStore }) {
  const navigate = useNavigate();
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [archived, setArchived] = useState(initial.archived);
  const [config, setConfig] = useState<StyleConfig>(initial.config);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'define' | 'colors' | 'assets'>('define');
  const [rightTab, setRightTab] = useState<'props' | 'layers'>('props');
  /** Counts edits, so a save knows whether something changed while it was under way. */
  const edits = useRef(0);

  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  useEditorShortcuts();

  const touch = () => {
    edits.current += 1;
    setDirty(true);
    setError(null);
  };
  const update: Update = (recipe) => {
    setConfig(recipe);
    touch();
  };

  // The canvas, the palettes and the logo menu follow the definition as it is edited.
  useEffect(() => {
    store.getState().setStyle(config);
  }, [config, store]);

  useEffect(
    () =>
      store.subscribe((state, previous) => {
        if (state.revision !== previous.revision) {
          edits.current += 1;
          setDirty(true);
        }
      }),
    [store],
  );

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = async () => {
    if (saving) return;
    const cleanName = name.trim();
    if (!cleanName) return setError(t('Tên style không được để trống.'));
    // Rows left blank are dropped rather than refused.
    const categories = config.categories.map((c) => ({ ...c, label: c.label.trim() })).filter((c) => c.label);
    const keys = new Set<string>();
    for (const asset of config.assets) {
      let problem: string | null = null;
      if (!asset.name.trim()) problem = t('Logo có mã “{key}” đang thiếu tên.', { key: asset.key });
      else if (!ASSET_KEY_RE.test(asset.key)) problem = t('Mã “{key}” của logo “{name}” chỉ được gồm chữ thường không dấu, số và dấu gạch ngang.', { key: asset.key, name: asset.name });
      else if (keys.has(asset.key)) problem = t('Mã “{key}” đang được dùng cho hai logo. Mỗi logo cần một mã riêng.', { key: asset.key });
      if (problem) {
        setTab('assets');
        return setError(problem);
      }
      keys.add(asset.key);
    }
    setSaving(true);
    setError(null);
    const started = edits.current;
    try {
      const template = { ...store.getState().doc, width: config.width, height: config.height };
      const res = await api.put<{ style: StyleDto }>(`/api/styles/${initial.id}`, {
        name: cleanName,
        description: description.trim(),
        archived,
        config: { ...config, categories, template },
      });
      setName(res.style.name);
      if (edits.current === started) {
        setDescription(res.style.description);
        setConfig(res.style.config);
        setDirty(false);
      }
      toast(t('Đã lưu style.'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const leave = async () => {
    if (dirty) {
      const ok = await confirmDialog({
        title: t('Rời trang mà chưa lưu?'),
        message: t('Các thay đổi của style này chưa được lưu và sẽ mất.'),
        confirmLabel: t('Rời trang, bỏ thay đổi'),
        danger: true,
      });
      if (!ok) return;
    }
    navigate('/admin/styles');
  };

  return (
    <div className="editor editor-style">
      <header className="editor-bar">
        <IconButton label={t('Về danh sách style')} onClick={() => void leave()}>
          <ArrowLeft size={18} />
        </IconButton>
        <input
          className="name-input"
          value={name}
          maxLength={80}
          aria-label={t('Tên style')}
          onChange={(e) => {
            setName(e.target.value);
            touch();
          }}
        />
        <span className="style-tag">
          Style
          {initial.bannerCount > 0 && ` · ${initial.bannerCount === 1 ? t('1 banner đang dùng') : t('{n} banner đang dùng', { n: initial.bannerCount })}`}
        </span>
        <div className="bar-space" />
        <InsertBar />
        <div className="bar-sep" />
        <IconButton label={t('Hoàn tác (Ctrl+Z)')} disabled={!canUndo} onClick={() => store.getState().undo()}>
          <Undo2 size={17} />
        </IconButton>
        <IconButton label={t('Làm lại (Ctrl+Shift+Z)')} disabled={!canRedo} onClick={() => store.getState().redo()}>
          <Redo2 size={17} />
        </IconButton>
        <span className={cx('save-badge', dirty && 'is-dirty')}>
          {dirty ? <CircleAlert size={14} /> : <Check size={14} />}
          {dirty ? t('Có thay đổi chưa lưu') : t('Đã lưu')}
        </span>
        <Button variant="primary" icon={<Save size={16} />} busy={saving} disabled={!dirty} onClick={() => void save()}>
          {t('Lưu style')}
        </Button>
      </header>

      <div className="editor-body">
        <aside className="side side-left">
          <div className="tabs">
            <button type="button" className={cx(tab === 'define' && 'is-active')} onClick={() => setTab('define')}>
              {t('Định nghĩa')}
            </button>
            <button type="button" className={cx(tab === 'colors' && 'is-active')} onClick={() => setTab('colors')}>
              {t('Màu & category')}
            </button>
            <button type="button" className={cx(tab === 'assets' && 'is-active')} onClick={() => setTab('assets')}>
              {t('Logo & ảnh mẫu')}
            </button>
          </div>
          <div className="side-scroll">
            {error && (
              <div className="side-note">
                <ErrorNote>{error}</ErrorNote>
              </div>
            )}
            {tab === 'define' && (
              <DefineTab
                config={config}
                update={update}
                store={store}
                description={description}
                onDescription={(text) => {
                  setDescription(text);
                  touch();
                }}
                archived={archived}
                onArchived={(value) => {
                  setArchived(value);
                  touch();
                }}
              />
            )}
            {tab === 'colors' && <ColorsTab config={config} update={update} store={store} />}
            {tab === 'assets' && <AssetsTab config={config} update={update} store={store} />}
          </div>
        </aside>

        <main className="editor-main">
          <Stage />
          <div className="template-note">
            <strong>{t('Bố cục mẫu')}</strong>
            <span>
              {t('Mọi banner mới của style này bắt đầu từ bố cục ở trên. Nhấp vào phần tử để chỉnh, nhấp đúp vào chữ để sửa. Bố cục mới chỉ áp dụng cho banner tạo sau khi lưu; định nghĩa, bảng màu và logo áp dụng ngay cho cả banner đã có.')}
            </span>
          </div>
        </main>

        <aside className="side side-right">
          <div className="tabs">
            <button type="button" className={cx(rightTab === 'props' && 'is-active')} onClick={() => setRightTab('props')}>
              <SlidersHorizontal size={15} /> {t('Thuộc tính')}
            </button>
            <button type="button" className={cx(rightTab === 'layers' && 'is-active')} onClick={() => setRightTab('layers')}>
              <LayersIcon size={15} /> {t('Lớp')}
            </button>
          </div>
          <div className="side-scroll">{rightTab === 'props' ? <Inspector /> : <Layers />}</div>
        </aside>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: definition

function BoxFields({ box, onChange }: { box: Box; onChange(box: Box): void }) {
  return (
    <Grid>
      <Field label="X">
        <NumberInput value={box.x} onChange={(x) => onChange({ ...box, x })} />
      </Field>
      <Field label="Y">
        <NumberInput value={box.y} onChange={(y) => onChange({ ...box, y })} />
      </Field>
      <Field label={t('Rộng')}>
        <NumberInput value={box.w} min={1} max={8000} onChange={(w) => onChange({ ...box, w })} />
      </Field>
      <Field label={t('Cao')}>
        <NumberInput value={box.h} min={1} max={8000} onChange={(h) => onChange({ ...box, h })} />
      </Field>
    </Grid>
  );
}

interface DefineTabProps {
  config: StyleConfig;
  update: Update;
  store: EditorStore;
  description: string;
  onDescription(text: string): void;
  archived: boolean;
  onArchived(value: boolean): void;
}

function DefineTab({ config, update, store, description, onDescription, archived, onArchived }: DefineTabProps) {
  const setSize = (size: { width?: number; height?: number }) => {
    update((c) => {
      // The illustration area keeps its place relative to the banner, so a new size does not leave it hanging over the edge.
      const kx = (size.width ?? c.width) / c.width;
      const ky = (size.height ?? c.height) / c.height;
      const zone = c.illustration;
      return { ...c, ...size, illustration: { x: r2(zone.x * kx), y: r2(zone.y * ky), w: Math.max(1, r2(zone.w * kx)), h: Math.max(1, r2(zone.h * ky)) } };
    });
    rewriteDocs(store, (doc) => ({ ...doc, ...size }));
  };
  const setPadding = (side: keyof StyleConfig['padding'], value: number) => update((c) => ({ ...c, padding: { ...c.padding, [side]: value } }));
  const setFont = (family: string) => {
    const previous = config.fontFamily;
    void loadFamily(family);
    update((c) => ({ ...c, fontFamily: family }));
    // Text that used the style's font follows it; text given another font on purpose stays as it is.
    rewriteDocs(store, (doc) => ({
      ...doc,
      elements: doc.elements.map((el) => ((el.type === 'text' || el.type === 'badge') && el.fontFamily === previous ? { ...el, fontFamily: family } : el)),
    }));
  };

  return (
    <div className="inspector">
      <Section title={t('Giới thiệu')}>
        <Field label={t('Mô tả ngắn')} hint={t('Người dùng thấy dòng này khi chọn style cho banner mới.')}>
          <input className="input" value={description} maxLength={400} onChange={(e) => onDescription(e.target.value)} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={archived} onChange={(e) => onArchived(e.target.checked)} />
          <span>{t('Lưu trữ style này (không tạo được banner mới, banner cũ vẫn dùng bình thường)')}</span>
        </label>
      </Section>

      <Section title={t('Định nghĩa phong cách cho AI')}>
        <textarea className="input brief" rows={14} maxLength={8000} value={config.brief} onChange={(e) => update((c) => ({ ...c, brief: e.target.value }))} />
        <span className="field-hint">
          {t(
            'Viết như đang dặn một designer: phong cách, bố cục, kiểu hình minh họa, điều nên và không nên làm. AI đọc phần này mỗi lần vẽ hoặc chat. Kích thước, padding, font, bảng màu, category và logo bên dưới được gửi kèm tự động, không cần chép lại. ({n}/8000 ký tự)',
            { n: config.brief.length },
          )}
        </span>
      </Section>

      <Section title={t('Kích thước banner (px)')}>
        <Grid>
          <Field label={t('Rộng')}>
            <NumberInput value={config.width} min={100} max={4000} digits={0} onChange={(v) => setSize({ width: Math.round(v) })} />
          </Field>
          <Field label={t('Cao')}>
            <NumberInput value={config.height} min={100} max={4000} digits={0} onChange={(v) => setSize({ height: Math.round(v) })} />
          </Field>
        </Grid>
      </Section>

      <Section title={t('Padding nội dung (px)')}>
        <Grid>
          <Field label={t('Trên')}>
            <NumberInput value={config.padding.top} min={0} max={2000} onChange={(v) => setPadding('top', v)} />
          </Field>
          <Field label={t('Phải')}>
            <NumberInput value={config.padding.right} min={0} max={2000} onChange={(v) => setPadding('right', v)} />
          </Field>
          <Field label={t('Dưới')}>
            <NumberInput value={config.padding.bottom} min={0} max={2000} onChange={(v) => setPadding('bottom', v)} />
          </Field>
          <Field label={t('Trái')}>
            <NumberInput value={config.padding.left} min={0} max={2000} onChange={(v) => setPadding('left', v)} />
          </Field>
        </Grid>
        <span className="field-hint">{t('Khung nét đứt trên canvas là vùng nội dung sau khi trừ padding. Phần tử bắt dính vào các cạnh này khi kéo.')}</span>
      </Section>

      <Section title={t('Chữ')}>
        <Field label={t('Font của style')} hint={t('Tiêu đề, badge và chữ mới đều dùng font này.')}>
          <select className="input" value={config.fontFamily} onChange={(e) => setFont(e.target.value)}>
            {FONT_FAMILIES.map((f) => (
              <option key={f.family} value={f.family}>
                {f.vietnamese ? f.family : t('{family} (không có dấu tiếng Việt)', { family: f.family })}
              </option>
            ))}
          </select>
        </Field>
        <Grid>
          <Field label={t('Tiêu đề rộng tối đa')}>
            <NumberInput value={config.title.maxWidth} min={50} max={4000} onChange={(v) => update((c) => ({ ...c, title: { ...c.title, maxWidth: v } }))} />
          </Field>
          <Field label={t('Số dòng tối đa')}>
            <NumberInput value={config.title.maxLines} min={1} max={8} digits={0} onChange={(v) => update((c) => ({ ...c, title: { ...c.title, maxLines: Math.round(v) } }))} />
          </Field>
        </Grid>
        <span className="field-hint">{t('AI ngắt dòng tiêu đề trong bề rộng này; tiêu đề dài quá số dòng thì chữ được thu nhỏ dần.')}</span>
      </Section>

      <Section title={t('Vùng hình minh họa (px)')}>
        <BoxFields box={config.illustration} onChange={(illustration) => update((c) => ({ ...c, illustration }))} />
        <span className="field-hint">{t('Hình AI vẽ được đặt vừa trong vùng này, canh sát mép phải và giữa theo chiều dọc. Vùng hiện bằng khung nét đứt thứ hai trên canvas.')}</span>
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: palettes and categories

function ColorsTab({ config, update, store }: { config: StyleConfig; update: Update; store: EditorStore }) {
  const setPalette = (index: number, patch: Partial<Palette>) => update((c) => ({ ...c, palettes: c.palettes.map((p, i) => (i === index ? { ...p, ...patch } : p)) }));
  const setCategory = (index: number, patch: Partial<StyleCategory>) => update((c) => ({ ...c, categories: c.categories.map((cat, i) => (i === index ? { ...cat, ...patch } : cat)) }));

  return (
    <div className="inspector">
      <Section title={t('Bảng màu ({n})', { n: config.palettes.length })}>
        <span className="field-hint">{t('Mỗi bảng màu đổi một lần cả nền, tiêu đề và badge. AI chọn một bảng cho mỗi banner và đổi sang bảng khác khi bạn bấm “Tạo mẫu khác”.')}</span>
        {config.palettes.map((palette, index) => (
          // Rows keep their position while they are edited, so the position is the key.
          <div className="palette-row" key={index}>
            <div className="palette-row-head">
              <span className="palette-chip" style={{ background: palette.background }} aria-hidden>
                <span style={{ background: palette.badgeFill }} />
              </span>
              <input
                className="input"
                value={palette.name ?? ''}
                maxLength={40}
                placeholder={t('Bảng màu {n}', { n: index + 1 })}
                aria-label={t('Tên bảng màu {n}', { n: index + 1 })}
                onChange={(e) => setPalette(index, { name: e.target.value || undefined })}
              />
              <IconButton label={t('Xem thử trên bố cục mẫu')} onClick={() => store.getState().change((doc) => applyPalette(doc, palette))}>
                <Eye size={15} />
              </IconButton>
              <IconButton
                label={config.palettes.length <= 1 ? t('Style cần ít nhất một bảng màu') : t('Xóa bảng màu')}
                className="is-danger"
                disabled={config.palettes.length <= 1}
                onClick={() => update((c) => ({ ...c, palettes: c.palettes.filter((_, i) => i !== index) }))}
              >
                <Trash2 size={15} />
              </IconButton>
            </div>
            <Grid>
              <Field label={t('Nền')}>
                <ColorInput value={palette.background} onChange={(background) => setPalette(index, { background })} />
              </Field>
              <Field label={t('Tiêu đề')}>
                <ColorInput value={palette.title} onChange={(title) => setPalette(index, { title })} />
              </Field>
              <Field label={t('Nền badge')}>
                <ColorInput value={palette.badgeFill} onChange={(badgeFill) => setPalette(index, { badgeFill })} />
              </Field>
              <Field label={t('Chữ badge')}>
                <ColorInput value={palette.badgeText} onChange={(badgeText) => setPalette(index, { badgeText })} />
              </Field>
            </Grid>
          </div>
        ))}
        <Button
          size="sm"
          icon={<Plus size={14} />}
          disabled={config.palettes.length >= MAX_PALETTES}
          onClick={() => update((c) => ({ ...c, palettes: [...c.palettes, { ...c.palettes[c.palettes.length - 1], name: undefined }] }))}
        >
          {t('Thêm bảng màu')}
        </Button>
      </Section>

      <Section title={t('Category badge ({n})', { n: config.categories.length })}>
        <span className="field-hint">{t('Các nhãn AI được chọn cho badge. Phần “khi nào dùng” giúp AI chọn đúng nhãn theo nội dung bài viết.')}</span>
        {config.categories.map((category, index) => (
          <div className="category-row" key={index}>
            <input className="input" value={category.label} maxLength={40} placeholder="TUTORIALS" aria-label={t('Nhãn category {n}', { n: index + 1 })} onChange={(e) => setCategory(index, { label: e.target.value })} />
            <input
              className="input"
              value={category.hint ?? ''}
              maxLength={200}
              placeholder={t('Khi nào dùng nhãn này')}
              aria-label={t('Khi nào dùng category {n}', { n: index + 1 })}
              onChange={(e) => setCategory(index, { hint: e.target.value || undefined })}
            />
            <IconButton label={t('Xóa category')} className="is-danger" onClick={() => update((c) => ({ ...c, categories: c.categories.filter((_, i) => i !== index) }))}>
              <Trash2 size={15} />
            </IconButton>
          </div>
        ))}
        <Button size="sm" icon={<Plus size={14} />} disabled={config.categories.length >= MAX_CATEGORIES} onClick={() => update((c) => ({ ...c, categories: [...c.categories, { label: '' }] }))}>
          {t('Thêm category')}
        </Button>
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: logos and sample banners

// Vietnamese wording; translated with t() where it is shown.
const KIND_LABELS: Record<StyleAsset['kind'], string> = {
  logo: 'Logo thương hiệu (góc banner)',
  mark: 'Logo phụ đặt cạnh hình minh họa',
  image: 'Ảnh khác',
};

function uniqueKey(fileName: string, taken: Set<string>): string {
  const base = fileSlug(fileName.replace(/\.[^.]+$/, '')).slice(0, 36).replace(/-+$/, '') || 'logo';
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}-${n}`;
  return key;
}

function AssetsTab({ config, update, store }: { config: StyleConfig; update: Update; store: EditorStore }) {
  const assetInput = useRef<HTMLInputElement>(null);
  const referenceInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<'asset' | 'reference' | null>(null);

  /** Upload the chosen files one after the other; a file that fails is reported and the rest continue. */
  const uploadAll = async (files: File[], kind: 'asset' | 'reference', each: (file: FileDto) => void) => {
    setUploading(kind);
    for (const file of files) {
      try {
        each(await api.upload(file, 'style'));
      } catch (err) {
        toast(`${file.name}: ${errorMessage(err)}`, 'error');
      }
    }
    setUploading(null);
  };

  const addAssets = (files: File[]) =>
    uploadAll(files.slice(0, MAX_ASSETS - config.assets.length), 'asset', (file) =>
      update((c) => {
        if (c.assets.length >= MAX_ASSETS) return c;
        const asset: StyleAsset = {
          key: uniqueKey(file.name, new Set(c.assets.map((a) => a.key))),
          name: file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Logo',
          // The first upload is most likely the brand logo; later ones, logos to place by the artwork.
          kind: c.assets.some((a) => a.kind === 'logo') ? 'mark' : 'logo',
          fileId: file.id,
          width: file.width,
          height: file.height,
          description: '',
        };
        return { ...c, assets: [...c.assets, asset] };
      }),
    );

  const addReferences = (files: File[]) =>
    uploadAll(files.slice(0, MAX_REFERENCES - config.references.length), 'reference', (file) =>
      update((c) => (c.references.length >= MAX_REFERENCES ? c : { ...c, references: [...c.references, { fileId: file.id }] })),
    );

  const setAsset = (index: number, patch: Partial<StyleAsset>) => update((c) => ({ ...c, assets: c.assets.map((a, i) => (i === index ? { ...a, ...patch } : a)) }));

  const renameKey = (index: number, key: string) => {
    const previous = config.assets[index].key;
    setAsset(index, { key });
    // Elements of the template remember which logo they show by its key.
    rewriteDocs(store, (doc) => ({ ...doc, elements: doc.elements.map((el) => (el.type === 'image' && el.assetKey === previous ? { ...el, assetKey: key } : el)) }));
  };

  const defaultBox = (asset: StyleAsset): Box => {
    const w = Math.min(asset.width, 240);
    return { x: config.padding.left, y: config.padding.top, w, h: r2((w * asset.height) / asset.width) };
  };

  return (
    <div className="inspector">
      <Section title={t('Logo và ảnh của style ({n})', { n: config.assets.length })}>
        <span className="field-hint">
          {t('Logo thương hiệu đổi được ngay trên banner; logo phụ (ví dụ logo Woo) là thứ AI được phép đặt cạnh hình minh họa. Mô tả giúp AI biết nên dùng logo nào trên nền nào.')}
        </span>
        {config.assets.map((asset, index) => (
          <div className="asset-row" key={asset.fileId}>
            <div className="asset-row-head">
              <span className="asset-row-thumb">
                <img src={fileUrl(asset.fileId)} alt="" />
              </span>
              <div>
                <strong>{asset.name ? t(asset.name) : asset.key}</strong>
                <span className="field-hint">
                  {asset.width} × {asset.height}px
                </span>
              </div>
              <IconButton label={t('Xóa khỏi style')} className="is-danger" onClick={() => update((c) => ({ ...c, assets: c.assets.filter((_, i) => i !== index) }))}>
                <Trash2 size={15} />
              </IconButton>
            </div>
            <Grid>
              <Field label={t('Tên')}>
                <input className="input" value={asset.name} maxLength={60} onChange={(e) => setAsset(index, { name: e.target.value })} />
              </Field>
              <Field label={t('Mã')}>
                <input className="input" value={asset.key} maxLength={40} spellCheck={false} onChange={(e) => renameKey(index, e.target.value.toLowerCase())} />
              </Field>
            </Grid>
            <Field label={t('Loại')}>
              <select className="input" value={asset.kind} onChange={(e) => setAsset(index, { kind: e.target.value as StyleAsset['kind'] })}>
                {(Object.keys(KIND_LABELS) as Array<StyleAsset['kind']>).map((kind) => (
                  <option key={kind} value={kind}>
                    {t(KIND_LABELS[kind])}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('Mô tả cho AI')}>
              <textarea className="input" rows={2} maxLength={400} value={asset.description} placeholder={t('Ví dụ: logo chữ trắng, dùng trên nền đậm')} onChange={(e) => setAsset(index, { description: e.target.value })} />
            </Field>
            {asset.kind === 'logo' && (
              <>
                <label className="check">
                  <input type="checkbox" checked={Boolean(asset.box)} onChange={(e) => setAsset(index, { box: e.target.checked ? defaultBox(asset) : undefined })} />
                  <span>{t('Có vị trí riêng khi được chọn làm logo của banner')}</span>
                </label>
                {asset.box && <BoxFields box={asset.box} onChange={(box) => setAsset(index, { box })} />}
              </>
            )}
          </div>
        ))}
        <input
          ref={assetInput}
          type="file"
          accept={IMAGE_TYPES}
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (files.length) void addAssets(files);
          }}
        />
        <Button size="sm" icon={<Upload size={14} />} busy={uploading === 'asset'} disabled={config.assets.length >= MAX_ASSETS || uploading !== null} onClick={() => assetInput.current?.click()}>
          {t('Tải logo hoặc ảnh lên')}
        </Button>
        <span className="field-hint">{t('PNG, JPG, WebP hoặc SVG. Nên dùng PNG nền trong suốt.')}</span>
      </Section>

      <Section title={t('Banner mẫu cho AI tham khảo ({n}/{max})', { n: config.references.length, max: MAX_REFERENCES })}>
        <span className="field-hint">{t('AI nhìn các banner này để bắt chước phong cách: bố cục, kiểu hình minh họa, cách phối màu.')}</span>
        {config.references.length > 0 && (
          <div className="ref-grid">
            {config.references.map((reference, index) => (
              <div className="ref-tile" key={reference.fileId}>
                <img src={fileUrl(reference.fileId)} alt={t('Banner mẫu {n}', { n: index + 1 })} loading="lazy" />
                <IconButton label={t('Bỏ banner mẫu này')} onClick={() => update((c) => ({ ...c, references: c.references.filter((_, i) => i !== index) }))}>
                  <X size={14} />
                </IconButton>
              </div>
            ))}
          </div>
        )}
        <input
          ref={referenceInput}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (files.length) void addReferences(files);
          }}
        />
        <Button
          size="sm"
          icon={<Upload size={14} />}
          busy={uploading === 'reference'}
          disabled={config.references.length >= MAX_REFERENCES || uploading !== null}
          onClick={() => referenceInput.current?.click()}
        >
          {t('Thêm banner mẫu')}
        </Button>
      </Section>
    </div>
  );
}
