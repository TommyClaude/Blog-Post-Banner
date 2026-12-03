// The list of elements (front-most first) and the buttons that add new ones.
import { Circle, Eye, EyeOff, Image as ImageIcon, ImagePlus, Lock, Shapes, Sparkles, Square, Stamp, Tag, Trash2, Type } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { newElementId } from '../../../shared/doc';
import { fileUrl, type BannerElement, type StyleAsset } from '../../../shared/schema';
import { api, errorMessage } from '../api';
import { Button, cx, IconButton, toast } from '../components/ui';
import { t } from '../i18n';
import { elementLabel, useEditor, useEditorStore } from './store';

function TypeIcon({ el }: { el: BannerElement }) {
  switch (el.type) {
    case 'text':
      return <Type size={14} />;
    case 'badge':
      return <Tag size={14} />;
    case 'image':
      return <ImageIcon size={14} />;
    case 'svg':
      return <Sparkles size={14} />;
    case 'shape':
      return el.shape === 'ellipse' ? <Circle size={14} /> : <Square size={14} />;
  }
}

export function Layers() {
  const store = useEditorStore();
  const elements = useEditor((s) => s.doc.elements);
  const selectedId = useEditor((s) => s.selectedId);
  const actions = store.getState();
  return (
    <div className="layers">
      {elements.length === 0 && <p className="insp-text">{t('Banner chưa có phần tử nào.')}</p>}
      {[...elements].reverse().map((el) => (
        <div key={el.id} className={cx('layer', el.id === selectedId && 'is-active', el.hidden && 'is-hidden')} onClick={() => actions.select(el.id)}>
          <span className="layer-icon">
            <TypeIcon el={el} />
          </span>
          <span className="layer-name">{elementLabel(el)}</span>
          <IconButton
            label={el.locked ? t('Mở khóa') : t('Khóa vị trí')}
            active={Boolean(el.locked)}
            className={el.locked ? undefined : 'layer-quiet'}
            onClick={(e) => {
              e.stopPropagation();
              actions.patch(el.id, { locked: el.locked ? undefined : true });
            }}
          >
            <Lock size={13} />
          </IconButton>
          <IconButton
            label={el.hidden ? t('Hiện') : t('Ẩn')}
            active={Boolean(el.hidden)}
            className={el.hidden ? undefined : 'layer-quiet'}
            onClick={(e) => {
              e.stopPropagation();
              actions.patch(el.id, { hidden: el.hidden ? undefined : true });
            }}
          >
            {el.hidden ? <EyeOff size={13} /> : <Eye size={13} />}
          </IconButton>
          <IconButton
            label={t('Xóa')}
            className="layer-quiet is-danger"
            onClick={(e) => {
              e.stopPropagation();
              actions.remove(el.id);
            }}
          >
            <Trash2 size={13} />
          </IconButton>
        </div>
      ))}
    </div>
  );
}

/** Buttons that add a text, a shape, an uploaded picture or one of the style's logos. */
export function InsertBar() {
  const store = useEditorStore();
  const assets = useEditor((s) => s.style.assets);
  const busy = useEditor((s) => s.busy);
  const [menu, setMenu] = useState<'shape' | 'asset' | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setMenu(null);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menu]);

  const addText = () => {
    const { doc, style, add } = store.getState();
    const title = doc.elements.find((e) => e.type === 'text');
    add({
      id: newElementId(doc, 'text'),
      type: 'text',
      name: 'Chữ',
      x: style.padding.left,
      y: Math.round(doc.height / 2 - 20),
      w: Math.min(480, doc.width - style.padding.left - style.padding.right),
      // The starting text is shown on the canvas, so it is in the interface language; the name stays as stored.
      text: t('Nội dung mới'),
      fontFamily: style.fontFamily,
      fontWeight: 500,
      fontSize: 30,
      lineHeight: 1.3,
      letterSpacing: 0,
      color: title?.type === 'text' ? title.color : '#ffffff',
      align: 'left',
    });
  };

  const addShape = (shape: 'rect' | 'ellipse') => {
    const { doc, add } = store.getState();
    add({
      id: newElementId(doc, 'shape'),
      type: 'shape',
      shape,
      x: Math.round(doc.width / 2 - 100),
      y: Math.round(doc.height / 2 - 70),
      w: 200,
      h: 140,
      fill: '#ffffff',
      opacity: 0.9,
      ...(shape === 'rect' ? { radius: 12 } : {}),
    });
    setMenu(null);
  };

  const addAsset = (asset: StyleAsset) => {
    const { doc, style, add } = store.getState();
    // The first logo or mark on a banner takes that role, so the AI and the palettes know it.
    const role = asset.kind === 'image' || doc.elements.some((e) => e.role === asset.kind) ? undefined : asset.kind;
    const w = asset.kind === 'logo' && asset.box ? asset.box.w : Math.min(120, asset.width);
    const box = role === 'logo' && asset.box ? asset.box : { x: style.illustration.x + 20, y: style.illustration.y + 20, w, h: Math.round(((w * asset.height) / asset.width) * 100) / 100 };
    add({ id: newElementId(doc, asset.kind), type: 'image', name: asset.name, ...(role ? { role } : {}), ...box, src: fileUrl(asset.fileId), assetKey: asset.key });
    setMenu(null);
  };

  const upload = async (file: File) => {
    setUploading(true);
    try {
      // Pictures of a style's template are style files: they outlive the administrator who uploaded them.
      const uploaded = await api.upload(file, store.getState().templateMode ? 'style' : 'upload');
      const { doc, add } = store.getState();
      const w = Math.min(320, uploaded.width);
      const h = Math.round(((w * uploaded.height) / uploaded.width) * 100) / 100;
      add({ id: newElementId(doc, 'image'), type: 'image', name: uploaded.name.slice(0, 80), x: Math.round((doc.width - w) / 2), y: Math.round((doc.height - h) / 2), w, h, src: uploaded.url });
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="insert-bar" ref={root}>
      <Button size="sm" icon={<Type size={14} />} disabled={busy} onClick={addText}>
        {t('Chữ')}
      </Button>
      <div className="menu-anchor">
        <Button size="sm" icon={<Shapes size={14} />} disabled={busy} onClick={() => setMenu(menu === 'shape' ? null : 'shape')}>
          {t('Hình khối')}
        </Button>
        {menu === 'shape' && (
          <div className="menu">
            <button type="button" onClick={() => addShape('rect')}>
              <Square size={14} /> {t('Hình chữ nhật')}
            </button>
            <button type="button" onClick={() => addShape('ellipse')}>
              <Circle size={14} /> {t('Hình elip')}
            </button>
          </div>
        )}
      </div>
      <input
        ref={fileInput}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void upload(file);
        }}
      />
      <Button size="sm" icon={<ImagePlus size={14} />} disabled={busy} busy={uploading} onClick={() => fileInput.current?.click()}>
        {t('Ảnh')}
      </Button>
      {assets.length > 0 && (
        <div className="menu-anchor">
          <Button size="sm" icon={<Stamp size={14} />} disabled={busy} onClick={() => setMenu(menu === 'asset' ? null : 'asset')}>
            Logo
          </Button>
          {menu === 'asset' && (
            <div className="menu menu-assets">
              {assets.map((asset) => (
                <button key={asset.key} type="button" className="asset-tile" title={t(asset.name)} onClick={() => addAsset(asset)}>
                  <img src={fileUrl(asset.fileId)} alt={t(asset.name)} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Keyboard shortcuts of the editor. They are ignored while the user types in a field. */
export function useEditorShortcuts(): void {
  const store = useEditorStore();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      const s = store.getState();
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
        return;
      }
      if (mod && key === 'y') {
        e.preventDefault();
        s.redo();
        return;
      }
      const el = s.doc.elements.find((x) => x.id === s.selectedId);
      if (!el) return;
      if (mod && key === 'd') {
        e.preventDefault();
        s.duplicate(el.id);
      } else if (e.key === 'Escape') {
        s.select(null);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !el.locked) {
        e.preventDefault();
        s.remove(el.id);
      } else if (e.key === 'Enter' && (el.type === 'text' || el.type === 'badge')) {
        e.preventDefault();
        s.startEditing(el.id);
      } else if (e.key.startsWith('Arrow') && !el.locked) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        s.patch(el.id, { x: el.x + dx, y: el.y + dy }, `nudge:${el.id}`);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store]);
}
