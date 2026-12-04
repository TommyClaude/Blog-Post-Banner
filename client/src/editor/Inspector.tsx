// Properties of the selected element, or of the banner when nothing is selected.
import { ArrowDown, ArrowUp, BringToFront, Copy, Eye, EyeOff, Lock, LockOpen, SendToBack, TextAlignCenter, TextAlignEnd, TextAlignStart, Trash2, Upload } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { alphaOf, applyPalette, contrastRatio, matchPalette, paletteForBackground, readableOn, replaceSvgColor, shownOn, svgColors, withAlpha, withPlate } from '../../../shared/doc';
import { FONT_FAMILIES, FONT_WEIGHTS, WEIGHT_LABELS } from '../../../shared/fonts';
import { fileUrl, ROLES, type BadgeElement, type BannerElement, type ImageElement, type Role, type ShapeElement, type StyleAsset, type SvgElement, type TextElement } from '../../../shared/schema';
import { api, errorMessage } from '../api';
import { Button, ColorInput, cx, Field, IconButton, NumberInput, Segmented, toast, Tip } from '../components/ui';
import { t } from '../i18n';
import { loadFamily } from '../lib/assets';
import { elementLabel, useEditor, useEditorStore } from './store';

// Vietnamese keys; translated where they are shown.
const ROLE_LABELS: Record<Role, string> = {
  logo: 'Logo',
  title: 'Tiêu đề',
  badge: 'Category badge',
  illustration: 'Hình minh họa',
  mark: 'Logo phụ (Woo…)',
  accent: 'Chi tiết nhấn (theo màu nhãn category)',
};

export function Section({ title, tip, children }: { title?: string; tip?: string; children: ReactNode }) {
  return (
    <section className="insp-section">
      {title && (
        <h4>
          {title}
          {tip && <Tip text={tip} />}
        </h4>
      )}
      {children}
    </section>
  );
}

export function Grid({ children }: { children: ReactNode }) {
  return <div className="insp-grid">{children}</div>;
}

/** Colours that are likely to be wanted next: the banner's own, plus white and near-black. */
/** What a logo image looks like, measured once per image on a small copy: whether it brings its own background
 * (mostly opaque: an app icon, a disc) and whether its ink is light (a white wordmark). */
const logoLooks = new Map<string, Promise<{ ownBackground: boolean; light: boolean } | null>>();

function measureLogo(url: string): Promise<{ ownBackground: boolean; light: boolean } | null> {
  let look = logoLooks.get(url);
  if (!look) {
    look = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const w = 64;
          const h = Math.max(1, Math.round((64 * img.naturalHeight) / img.naturalWidth));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(img, 0, 0, w, h);
          const px = ctx.getImageData(0, 0, w, h).data;
          let opaque = 0;
          let light = 0;
          for (let i = 0; i < px.length; i += 4) {
            if (px[i + 3] <= 200) continue;
            opaque++;
            if (px[i] > 220 && px[i + 1] > 220 && px[i + 2] > 220) light++;
          }
          // The same share the server uses when it places logos on pictures.
          resolve({ ownBackground: opaque / (w * h) >= 0.6, light: opaque > 0 && light / opaque > 0.6 });
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
    logoLooks.set(url, look);
  }
  return look;
}

/** Brand colours offered for the plate behind a logo, measured from the Woo and YayCommerce logo files. */
const WOO_PURPLE = '#873eff';
const YAY_YELLOW = '#ffc900';

function useSwatches(): string[] {
  const doc = useEditor((s) => s.doc);
  const colors = [doc.background];
  for (const el of doc.elements) {
    if (el.type === 'text') colors.push(el.color);
    if (el.type === 'badge') colors.push(el.fill, el.color);
  }
  colors.push('#ffffff', '#111827');
  return [...new Set(colors.map((c) => c.toLowerCase()))].slice(0, 8);
}

function AssetPicker({ assets, current, onPick }: { assets: StyleAsset[]; current?: string; onPick(asset: StyleAsset): void }) {
  if (assets.length === 0) return null;
  return (
    <div className="asset-grid">
      {assets.map((asset) => (
        <button key={asset.key} type="button" className={cx('asset-tile', asset.key === current && 'is-active')} title={t(asset.name)} onClick={() => onPick(asset)}>
          <img src={fileUrl(asset.fileId)} alt={t(asset.name)} />
        </button>
      ))}
    </div>
  );
}

function FontFields({ el }: { el: TextElement | BadgeElement }) {
  const patch = useEditorStore().getState().patch;
  return (
    <>
      <Field label="Font">
        <select
          className="input"
          value={el.fontFamily}
          onChange={(e) => {
            void loadFamily(e.target.value);
            patch(el.id, { fontFamily: e.target.value });
          }}
        >
          {FONT_FAMILIES.map((f) => (
            <option key={f.family} value={f.family}>
              {f.family}
              {f.vietnamese ? '' : t(' (không có dấu tiếng Việt)')}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('Độ đậm')}>
        <select className="input" value={el.fontWeight} onChange={(e) => patch(el.id, { fontWeight: Number(e.target.value) })}>
          {FONT_WEIGHTS.map((w) => (
            <option key={w} value={w}>
              {t(WEIGHT_LABELS[w])}
            </option>
          ))}
        </select>
      </Field>
      <Grid>
        <Field label={t('Cỡ chữ')}>
          <NumberInput value={el.fontSize} min={6} max={400} onChange={(v) => patch(el.id, { fontSize: v }, `size:${el.id}`)} />
        </Field>
        <Field label={t('Giãn chữ')}>
          <NumberInput value={el.letterSpacing} min={-10} max={50} step={0.25} onChange={(v) => patch(el.id, { letterSpacing: v }, `ls:${el.id}`)} />
        </Field>
      </Grid>
    </>
  );
}

function TextFields({ el }: { el: TextElement }) {
  const patch = useEditorStore().getState().patch;
  const swatches = useSwatches();
  return (
    <>
      <Section title={t('Nội dung')}>
        <textarea className="input" rows={3} value={el.text} onChange={(e) => patch(el.id, { text: e.target.value }, `text:${el.id}`)} />
        <span className="field-hint">{t('Mỗi dòng ở đây là một dòng trên banner.')}</span>
      </Section>
      <Section title={t('Kiểu chữ')}>
        <FontFields el={el} />
        <Grid>
          <Field label={t('Giãn dòng')}>
            <NumberInput value={el.lineHeight} min={0.7} max={3} step={0.05} onChange={(v) => patch(el.id, { lineHeight: v }, `lh:${el.id}`)} />
          </Field>
          <Field label={t('Canh lề')}>
            <Segmented
              value={el.align}
              onChange={(align) => patch(el.id, { align })}
              options={[
                { value: 'left', label: <TextAlignStart size={15} />, title: t('Canh trái') },
                { value: 'center', label: <TextAlignCenter size={15} />, title: t('Canh giữa') },
                { value: 'right', label: <TextAlignEnd size={15} />, title: t('Canh phải') },
              ]}
            />
          </Field>
        </Grid>
        <label className="check">
          <input type="checkbox" checked={Boolean(el.uppercase)} onChange={(e) => patch(el.id, { uppercase: e.target.checked })} />
          <span>{t('Viết hoa toàn bộ')}</span>
        </label>
        <Field label={t('Màu chữ')}>
          <ColorInput value={el.color} swatches={swatches} onChange={(color) => patch(el.id, { color }, `color:${el.id}`)} />
        </Field>
      </Section>
    </>
  );
}

function BadgeFields({ el }: { el: BadgeElement }) {
  const patch = useEditorStore().getState().patch;
  const styleCategories = useEditor((s) => s.style.categories);
  // The style editor can hold a category row that is still being typed; it has no label to offer yet.
  const categories = styleCategories.filter((c) => c.label.trim());
  const swatches = useSwatches();
  const background = useEditor((s) => s.doc.background);
  return (
    <>
      <Section title={t('Nội dung')}>
        <input className="input" value={el.text} maxLength={120} onChange={(e) => patch(el.id, { text: e.target.value }, `text:${el.id}`)} />
        {categories.length > 0 && (
          <div className="chips">
            {categories.map((c, index) => (
              <button key={index} type="button" className={cx('chip', c.label === el.text && 'is-active')} title={c.hint} onClick={() => patch(el.id, { text: c.label })}>
                {c.label}
              </button>
            ))}
          </div>
        )}
      </Section>
      <Section title={t('Kiểu chữ')}>
        <FontFields el={el} />
        <label className="check">
          <input type="checkbox" checked={Boolean(el.uppercase)} onChange={(e) => patch(el.id, { uppercase: e.target.checked })} />
          <span>{t('Viết hoa toàn bộ')}</span>
        </label>
        <Field label={t('Màu chữ')}>
          <ColorInput value={el.color} swatches={swatches} onChange={(color) => patch(el.id, { color }, `color:${el.id}`)} />
        </Field>
      </Section>
      <Section title={t('Khung badge')}>
        <Field label={t('Màu nền badge')}>
          <ColorInput value={el.fill.slice(0, 7)} swatches={swatches} onChange={(fill) => patch(el.id, { fill: withAlpha(fill, alphaOf(el.fill)) }, `fill:${el.id}`)} />
        </Field>
        <Field label={t('Độ đậm nền badge (%)')}>
          <NumberInput
            value={Math.round(alphaOf(el.fill) * 100)}
            min={0}
            max={100}
            digits={0}
            onChange={(v) => {
              // The box shows more of the banner as it fades: the label changes only if it would stop reading.
              const fill = withAlpha(el.fill, v / 100);
              patch(el.id, { fill, color: readableOn(el.color, shownOn(fill, background)) }, `fillAlpha:${el.id}`);
            }}
          />
        </Field>
        <Grid>
          <Field label={t('Bo góc')}>
            <NumberInput value={el.radius} min={0} max={500} onChange={(v) => patch(el.id, { radius: v }, `radius:${el.id}`)} />
          </Field>
          <Field label={t('Đệm ngang')}>
            <NumberInput value={el.paddingX} min={0} max={400} onChange={(v) => patch(el.id, { paddingX: v }, `px:${el.id}`)} />
          </Field>
          <Field label={t('Đệm trên')}>
            <NumberInput value={el.paddingTop} min={0} max={400} step={0.5} onChange={(v) => patch(el.id, { paddingTop: v }, `pt:${el.id}`)} />
          </Field>
          <Field label={t('Đệm dưới')}>
            <NumberInput value={el.paddingBottom} min={0} max={400} step={0.5} onChange={(v) => patch(el.id, { paddingBottom: v }, `pb:${el.id}`)} />
          </Field>
        </Grid>
      </Section>
    </>
  );
}

function ImageFields({ el }: { el: ImageElement }) {
  const store = useEditorStore();
  const assets = useEditor((s) => s.style.assets);
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  // A logo is swapped for another logo, a mark for another mark; other pictures can become anything.
  const kind = el.role === 'logo' ? 'logo' : el.role === 'mark' ? 'mark' : null;
  const swatches = useSwatches();
  // White, the Woo purple and the YayCommerce yellow (as in their logos), then the banner's own colours.
  const plateSwatches = [...new Set(['#ffffff', WOO_PURPLE, YAY_YELLOW, ...swatches])].slice(0, 9);
  const choices = assets.filter((a) => (kind ? a.kind === kind : true));

  // A logo with a white and a coloured version (woo-3-white / woo-3) takes the one that shows on the plate's colour.
  const logoFor = (fill: string) => {
    const key = el.assetKey;
    if (!key) return {};
    const dark = contrastRatio(fill.slice(0, 7), '#ffffff') >= 3;
    const wanted = dark ? (key.endsWith('-white') ? key : `${key}-white`) : key.endsWith('-white') ? key.slice(0, -'-white'.length) : key;
    const asset = wanted !== key ? assets.find((a) => a.key === wanted) : undefined;
    return asset ? { src: fileUrl(asset.fileId), assetKey: asset.key, name: asset.name } : {};
  };

  // A plate switched on by hand takes the colour that shows the logo: the Woo purple (or a dark tone) behind
  // white letters, white behind anything else.
  const togglePlate = async (on: boolean) => {
    const look = on ? await measureLogo(el.src) : null;
    const fill = look?.light ? (el.assetKey?.startsWith('woo') ? WOO_PURPLE : '#22252e') : '#ffffff';
    store.getState().change((doc) => ({ ...doc, elements: doc.elements.map((x) => (x.id === el.id && x.type === 'image' ? withPlate(x, on, fill) : x)) }));
  };

  const pickAsset = async (asset: StyleAsset) => {
    const r2 = (n: number) => Math.round(n * 100) / 100;
    // A bare logo (a wordmark with nothing around it) gets a plate so it reads on the banner: white behind coloured
    // letters, the Woo purple (or a dark tone) behind white ones. A logo on its own tile or disc needs none.
    // When the image cannot be measured, its shape decides: a long, flat logo is a wordmark with nothing around it.
    const look = el.role === 'mark' ? ((await measureLogo(fileUrl(asset.fileId))) ?? { ownBackground: asset.width / asset.height < 2, light: asset.key.endsWith('-white') }) : null;
    const plateFill = look && !look.ownBackground ? (look.light ? (asset.key.startsWith('woo') ? WOO_PURPLE : '#22252e') : '#ffffff') : null;
    if (el.role === 'logo' && asset.box) {
      // A logo variant goes to its own place.
      store.getState().patch(el.id, { ...asset.box, plate: undefined, src: fileUrl(asset.fileId), assetKey: asset.key, name: asset.name });
      return;
    }
    // The size is worked out on the picture itself, inside its plate if it has one, and the plate is put back around it.
    const inner = withPlate(el, false);
    const ratio = asset.width / asset.height;
    // A secondary logo keeps about the same area, so a square icon swapped for a wide wordmark stays as visible;
    // any other picture keeps its width. Both stay centred where the old one was.
    const w = el.role === 'mark' ? Math.sqrt(inner.w * inner.h * ratio) : inner.w;
    const h = w / ratio;
    const sized = { ...inner, x: r2(inner.x + (inner.w - w) / 2), y: r2(inner.y + (inner.h - h) / 2), w: r2(w), h: r2(h) };
    const fill = look ? plateFill : (el.plate?.fill ?? null);
    const next = fill ? withPlate(sized, true, fill) : sized;
    store.getState().patch(el.id, { x: next.x, y: next.y, w: next.w, h: next.h, plate: 'plate' in next ? next.plate : undefined, src: fileUrl(asset.fileId), assetKey: asset.key, name: asset.name });
  };

  const upload = async (file: File) => {
    setUploading(true);
    try {
      // Pictures of a style's template are style files: they outlive the administrator who uploaded them.
      const uploaded = await api.upload(file, store.getState().templateMode ? 'style' : 'upload');
      const h = Math.round(((el.w * uploaded.height) / uploaded.width) * 100) / 100;
      store.getState().patch(el.id, { src: uploaded.url, h, assetKey: undefined, name: uploaded.name.slice(0, 80) });
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setUploading(false);
    }
  };

  return (
    <Section title={kind === 'logo' ? t('Đổi logo') : kind === 'mark' ? t('Đổi logo phụ') : t('Ảnh')}>
      <AssetPicker assets={choices} current={el.assetKey} onPick={(asset) => void pickAsset(asset)} />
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
      <Button size="sm" icon={<Upload size={14} />} busy={uploading} onClick={() => fileInput.current?.click()}>
        {t('Tải ảnh khác lên')}
      </Button>
      <label className="check" title={t('Một tấm nền bo góc có bóng nhẹ phía sau ảnh, để logo dễ nhìn khi đặt trên hình nhiều chi tiết.')}>
        <input type="checkbox" checked={Boolean(el.plate)} onChange={(e) => void togglePlate(e.target.checked)} />
        <span>{t('Nền quanh ảnh')}</span>
      </label>
      {el.plate && (
        <>
          <Field label={t('Màu nền quanh ảnh')}>
            <ColorInput value={el.plate.fill} swatches={plateSwatches} onChange={(fill) => store.getState().patch(el.id, { plate: { ...el.plate!, fill }, ...logoFor(fill) }, `plate:${el.id}`)} />
          </Field>
          <Field label={t('Độ dày nền (px)')}>
            <NumberInput
              value={el.plate.padding}
              min={0}
              max={80}
              digits={0}
              onChange={(v) => {
                // The plate grows or shrinks around the picture, which keeps its size and place; the corners follow.
                const d = v - el.plate!.padding;
                const r2 = (n: number) => Math.round(n * 100) / 100;
                store.getState().patch(
                  el.id,
                  { x: r2(el.x - d), y: r2(el.y - d), w: r2(el.w + 2 * d), h: r2(el.h + 2 * d), plate: { ...el.plate!, padding: v, radius: Math.round(v * 1.1) } },
                  `plateSize:${el.id}`,
                );
              }}
            />
          </Field>
        </>
      )}
    </Section>
  );
}

function SvgFields({ el }: { el: SvgElement }) {
  const patch = useEditorStore().getState().patch;
  const colors = svgColors(el.svg).slice(0, 14);
  return (
    <>
      {el.concept && (
        <Section title={t('Ý tưởng')}>
          <p className="insp-text">{el.concept}</p>
        </Section>
      )}
      <Section title={t('Màu trong hình')}>
        {colors.length === 0 && <p className="insp-text">{t('Hình này không có màu nào chỉnh được.')}</p>}
        <div className="svg-colors">
          {colors.map((color, i) => (
            // The position is the key: the row stays in place while its colour is being changed.
            <ColorInput key={i} value={color} onChange={(next) => next.length === 7 && next !== color && patch(el.id, { svg: replaceSvgColor(el.svg, color, next) }, `svg:${el.id}:${i}`)} />
          ))}
        </div>
        <span className="field-hint">{t('Đổi nội dung hình: nhờ AI ở tab “Chat với AI”.')}</span>
      </Section>
    </>
  );
}

function ShapeFields({ el }: { el: ShapeElement }) {
  const patch = useEditorStore().getState().patch;
  const swatches = useSwatches();
  return (
    <Section title={t('Hình khối')}>
      <Field label={t('Kiểu')}>
        <Segmented
          value={el.shape}
          onChange={(shape) => patch(el.id, { shape })}
          options={[
            { value: 'rect', label: t('Chữ nhật') },
            { value: 'ellipse', label: t('Elip') },
          ]}
        />
      </Field>
      <Field label={t('Màu')}>
        <ColorInput value={el.fill} swatches={swatches} onChange={(fill) => patch(el.id, { fill }, `fill:${el.id}`)} />
      </Field>
      {el.shape === 'rect' && (
        <Field label={t('Bo góc')}>
          <NumberInput value={el.radius ?? 0} min={0} max={2000} onChange={(v) => patch(el.id, { radius: v }, `radius:${el.id}`)} />
        </Field>
      )}
    </Section>
  );
}

function Geometry({ el }: { el: BannerElement }) {
  const patch = useEditorStore().getState().patch;
  const keepsRatio = el.type === 'image' || el.type === 'svg';
  const setSize = (side: 'w' | 'h', value: number) => {
    if (el.type === 'text' || el.type === 'badge') return;
    if (!keepsRatio || el.w <= 0 || el.h <= 0) return patch(el.id, { [side]: value }, `${side}:${el.id}`);
    const ratio = el.w / el.h;
    const size = side === 'w' ? { w: value, h: Math.round((value / ratio) * 100) / 100 } : { h: value, w: Math.round(value * ratio * 100) / 100 };
    patch(el.id, size, `size:${el.id}`);
  };
  return (
    <Section title={t('Vị trí và kích thước')}>
      <Grid>
        <Field label="X">
          <NumberInput value={el.x} onChange={(v) => patch(el.id, { x: v }, `x:${el.id}`)} />
        </Field>
        <Field label="Y">
          <NumberInput value={el.y} onChange={(v) => patch(el.id, { y: v }, `y:${el.id}`)} />
        </Field>
        {el.type === 'text' && (
          <Field label={t('Rộng tối đa')}>
            <NumberInput value={el.w} min={40} max={8000} onChange={(v) => patch(el.id, { w: v }, `w:${el.id}`)} />
          </Field>
        )}
        {el.type !== 'text' && el.type !== 'badge' && (
          <>
            <Field label={t('Rộng')}>
              <NumberInput value={el.w} min={1} max={8000} onChange={(v) => setSize('w', v)} />
            </Field>
            <Field label={t('Cao')}>
              <NumberInput value={el.h} min={1} max={8000} onChange={(v) => setSize('h', v)} />
            </Field>
          </>
        )}
        <Field label={t('Độ đậm nhạt (%)')}>
          <NumberInput value={Math.round((el.opacity ?? 1) * 100)} min={0} max={100} step={5} digits={0} onChange={(v) => patch(el.id, { opacity: v >= 100 ? undefined : v / 100 }, `op:${el.id}`)} />
        </Field>
      </Grid>
    </Section>
  );
}

function ElementInspector({ el }: { el: BannerElement }) {
  const store = useEditorStore();
  const templateMode = useEditor((s) => s.templateMode);
  const actions = store.getState();
  return (
    <div className="inspector">
      <div className="insp-head">
        <strong title={elementLabel(el)}>{elementLabel(el)}</strong>
        <div className="insp-actions">
          <IconButton label={t('Nhân đôi (Ctrl+D)')} onClick={() => actions.duplicate(el.id)}>
            <Copy size={15} />
          </IconButton>
          <IconButton label={t('Đưa lên trên cùng')} onClick={() => actions.reorder(el.id, 'front')}>
            <BringToFront size={15} />
          </IconButton>
          <IconButton label={t('Lên một lớp')} onClick={() => actions.reorder(el.id, 'forward')}>
            <ArrowUp size={15} />
          </IconButton>
          <IconButton label={t('Xuống một lớp')} onClick={() => actions.reorder(el.id, 'backward')}>
            <ArrowDown size={15} />
          </IconButton>
          <IconButton label={t('Đưa xuống dưới cùng')} onClick={() => actions.reorder(el.id, 'back')}>
            <SendToBack size={15} />
          </IconButton>
          <IconButton label={el.locked ? t('Mở khóa') : t('Khóa vị trí')} active={Boolean(el.locked)} onClick={() => actions.patch(el.id, { locked: el.locked ? undefined : true })}>
            {el.locked ? <Lock size={15} /> : <LockOpen size={15} />}
          </IconButton>
          <IconButton label={el.hidden ? t('Hiện') : t('Ẩn')} active={Boolean(el.hidden)} onClick={() => actions.patch(el.id, { hidden: el.hidden ? undefined : true })}>
            {el.hidden ? <EyeOff size={15} /> : <Eye size={15} />}
          </IconButton>
          <IconButton label={t('Xóa (Delete)')} className="is-danger" onClick={() => actions.remove(el.id)}>
            <Trash2 size={15} />
          </IconButton>
        </div>
      </div>
      {el.type === 'text' && <TextFields el={el} />}
      {el.type === 'badge' && <BadgeFields el={el} />}
      {el.type === 'image' && <ImageFields el={el} />}
      {el.type === 'svg' && <SvgFields el={el} />}
      {el.type === 'shape' && <ShapeFields el={el} />}
      <Geometry el={el} />
      {templateMode && (
        <Section title={t('Vai trò trong style')}>
          <select className="input" value={el.role ?? ''} onChange={(e) => actions.patch(el.id, { role: e.target.value || undefined })}>
            <option value="">{t('Không có')}</option>
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {t(ROLE_LABELS[role])}
              </option>
            ))}
          </select>
          <span className="field-hint">{t('Giúp AI và bảng màu nhận ra tiêu đề, badge, logo.')}</span>
        </Section>
      )}
    </div>
  );
}

function BannerInspector() {
  const store = useEditorStore();
  const doc = useEditor((s) => s.doc);
  const palettes = useEditor((s) => s.style.palettes);
  const showGuides = useEditor((s) => s.showGuides);
  const contentColors = useEditor((s) => s.contentColors);
  // A colour outside the style's palettes gets the title colour the style's template uses.
  const titleColor = useEditor((s) => {
    const title = s.style.template.elements.find((e) => e.type === 'text' && e.role === 'title');
    return title?.type === 'text' ? title.color : '#ffffff';
  });
  const current = matchPalette(doc, palettes);
  return (
    <div className="inspector">
      <div className="insp-head">
        <strong>Banner</strong>
        <span className="insp-meta">
          {doc.width} × {doc.height}px
        </span>
      </div>
      {contentColors.length > 0 && (
        <Section title={t('Màu theo nội dung')} tip={t('AI gợi ý từ màu thương hiệu của chủ đề bài viết.')}>
          <div className="content-colors">
            {contentColors.map((c) => (
              <button
                key={c.hex}
                type="button"
                className={cx('content-color', doc.background.toLowerCase() === c.hex.toLowerCase() && 'is-active')}
                title={c.hex}
                onClick={() => store.getState().change((d) => applyPalette(d, paletteForBackground(c.hex, palettes, titleColor)))}
              >
                <span style={{ background: c.hex }} />
                {c.name}
              </button>
            ))}
          </div>
        </Section>
      )}
      <Section title={t('Bảng màu của style')} tip={t('Đổi một lần cả màu nền, tiêu đề và badge.')}>
        <div className="palette-grid">
          {palettes.map((p, i) => (
            <button
              key={i}
              type="button"
              className={cx('palette-chip', i === current && 'is-active')}
              style={{ background: p.background }}
              title={p.name ? t(p.name) : p.background}
              aria-label={t('Bảng màu {n}', { n: i + 1 })}
              onClick={() => store.getState().change((d) => applyPalette(d, p))}
            >
              {/* A label without a box has the background as its fill; the chip then shows the label colour. */}
              <span style={{ background: p.badgeFill.toLowerCase() === p.background.toLowerCase() ? p.badgeText : p.badgeFill }} />
            </button>
          ))}
        </div>
      </Section>
      <Section title={t('Màu nền')}>
        <ColorInput value={doc.background} onChange={(background) => store.getState().change((d) => ({ ...d, background }), 'background')} />
      </Section>
      <Section>
        <label className="check">
          <input type="checkbox" checked={showGuides} onChange={(e) => store.getState().setShowGuides(e.target.checked)} />
          <span>{t('Luôn hiện khung căn lề')}</span>
        </label>
        <p className="insp-text">{t('Nhấp để chọn, nhấp đúp vào chữ để sửa. Giữ Alt khi kéo để tắt bắt dính.')}</p>
      </Section>
    </div>
  );
}

export function Inspector() {
  const selected = useEditor((s) => s.doc.elements.find((e) => e.id === s.selectedId) ?? null);
  return selected ? <ElementInspector key={selected.id} el={selected} /> : <BannerInspector />;
}
