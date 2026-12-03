// The canvas: paints the document with the shared renderer and lays an
// interaction layer over it for selecting, moving, resizing and typing.
import { Maximize, Minus, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { nearestWeight } from '../../../shared/fonts';
import { renderDoc } from '../../../shared/render';
import type { BadgeElement, BannerDoc, BannerElement, Box, TextElement } from '../../../shared/schema';
import { BADGE_LINE_HEIGHT, elementBox, layoutBadge, layoutText, textInkWidth } from '../../../shared/text';
import { IconButton, Spinner } from '../components/ui';
import { t } from '../i18n';
import { assetsVersion, browserEnv, browserMeasurer, loadDocFonts, subscribeAssets } from '../lib/assets';
import { useEditor, useEditorStore } from './store';

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2];
const MIN_SIZE = 8;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** The area a click must land in to pick the element. For text that is the painted lines, not the wrap box. */
function hitBox(el: BannerElement): Box {
  const box = elementBox(el, browserMeasurer);
  if (el.type !== 'text') return box;
  const ink = Math.max(textInkWidth(el, browserMeasurer), 24);
  const x = el.align === 'left' ? el.x : el.align === 'center' ? el.x + (el.w - ink) / 2 : el.x + el.w - ink;
  return { x, y: box.y, w: ink, h: Math.max(box.h, 12) };
}

function elementAt(doc: BannerDoc, x: number, y: number): BannerElement | null {
  for (let i = doc.elements.length - 1; i >= 0; i--) {
    const el = doc.elements[i];
    if (el.hidden || el.locked) continue;
    const b = hitBox(el);
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return el;
  }
  return null;
}

function handlesFor(el: BannerElement): Handle[] {
  switch (el.type) {
    case 'text':
      return ['w', 'e'];
    case 'badge':
      return [];
    case 'shape':
      return ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    default:
      return ['nw', 'ne', 'se', 'sw'];
  }
}

function resized(el: BannerElement, start: Box, handle: Handle, dx: number, dy: number): Record<string, number> {
  const left = handle.includes('w');
  const right = handle.includes('e');
  const top = handle.includes('n');
  const bottom = handle.includes('s');
  if (el.type === 'text') {
    const w = Math.max(40, start.w + (right ? dx : -dx));
    return { w: r2(w), x: r2(left ? start.x + start.w - w : start.x) };
  }
  let { x, y, w, h } = start;
  if (el.type === 'image' || el.type === 'svg') {
    // Pictures keep their proportions; the corner follows the larger of the two movements.
    const ratio = start.w / start.h;
    const dw = right ? dx : -dx;
    const dh = bottom ? dy : -dy;
    w = Math.max(MIN_SIZE, Math.abs(dw / start.w) >= Math.abs(dh / start.h) ? start.w + dw : (start.h + dh) * ratio);
    h = w / ratio;
    x = left ? start.x + start.w - w : start.x;
    y = top ? start.y + start.h - h : start.y;
  } else {
    if (right) w = Math.max(MIN_SIZE, start.w + dx);
    if (left) {
      w = Math.max(MIN_SIZE, start.w - dx);
      x = start.x + start.w - w;
    }
    if (bottom) h = Math.max(MIN_SIZE, start.h + dy);
    if (top) {
      h = Math.max(MIN_SIZE, start.h - dy);
      y = start.y + start.h - h;
    }
  }
  return { x: r2(x), y: r2(y), w: r2(w), h: r2(h) };
}

interface Drag {
  kind: 'move' | 'resize';
  id: string;
  handle?: Handle;
  startX: number;
  startY: number;
  /** Element box when the drag began. */
  box: Box;
  /** Offsets from the element's x / y that may snap to a guide line. */
  snapX: number[];
  snapY: number[];
  moved: boolean;
}

function InlineEditor({ el, zoom }: { el: TextElement | BadgeElement; zoom: number }) {
  const store = useEditorStore();
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const shared = {
    ref,
    className: 'inline-edit',
    value: el.text,
    spellCheck: false,
    onBlur: () => store.getState().stopEditing(),
    onPointerDown: (e: ReactPointerEvent) => e.stopPropagation(),
    onDoubleClick: (e: ReactMouseEvent) => e.stopPropagation(),
  };
  const font = {
    fontFamily: `"${el.fontFamily}"`,
    fontWeight: nearestWeight(el.fontWeight),
    fontSize: el.fontSize * zoom,
    letterSpacing: el.letterSpacing * zoom,
    color: el.color,
    textTransform: el.uppercase ? ('uppercase' as const) : ('none' as const),
  };

  if (el.type === 'text') {
    const layout = layoutText(el, browserMeasurer);
    const lineHeight = layout.lineHeight * zoom;
    return (
      <textarea
        {...shared}
        onChange={(e) => store.getState().patch(el.id, { text: e.target.value }, `text:${el.id}`)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') e.currentTarget.blur();
        }}
        style={{ ...font, left: el.x * zoom, top: el.y * zoom, width: el.w * zoom, height: Math.max(1, layout.lines.length) * lineHeight, lineHeight: `${lineHeight}px`, textAlign: el.align }}
      />
    );
  }
  const badge = layoutBadge(el, browserMeasurer);
  const lineHeight = el.fontSize * BADGE_LINE_HEIGHT * zoom;
  return (
    <input
      {...shared}
      onChange={(e) => store.getState().patch(el.id, { text: e.target.value.slice(0, 120) }, `text:${el.id}`)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur();
      }}
      style={{ ...font, left: (el.x + el.paddingX) * zoom, top: (el.y + el.paddingTop) * zoom, width: Math.max(badge.textWidth, 30) * zoom + 12, height: lineHeight, lineHeight: `${lineHeight}px` }}
    />
  );
}

export function Stage({ busyLabel }: { busyLabel?: string | null }) {
  const store = useEditorStore();
  const doc = useEditor((s) => s.doc);
  const style = useEditor((s) => s.style);
  const selectedId = useEditor((s) => s.selectedId);
  const editingId = useEditor((s) => s.editingId);
  const busy = useEditor((s) => s.busy);
  const showGuides = useEditor((s) => s.showGuides);
  const assets = useSyncExternalStore(subscribeAssets, assetsVersion);

  const areaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [fit, setFit] = useState(0.5);
  const [manualZoom, setManualZoom] = useState<number | null>(null);
  const [snapLines, setSnapLines] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] });
  /** True while an element is being moved; the guides are shown for the duration. */
  const [moving, setMoving] = useState(false);
  const zoom = manualZoom ?? fit;

  // Fit the banner into the available area.
  useLayoutEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const measure = () => {
      const w = area.clientWidth - 64;
      const h = area.clientHeight - 64;
      if (w > 0 && h > 0) setFit(Math.max(0.1, Math.min(w / doc.width, h / doc.height, 1)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [doc.width, doc.height]);

  useEffect(() => {
    void loadDocFonts(doc);
  }, [doc]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(doc.width * zoom * dpr));
    const h = Math.max(1, Math.round(doc.height * zoom * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(w / doc.width, 0, 0, h / doc.height, 0, 0);
    renderDoc(ctx, doc, browserEnv, { hideTextOf: editingId });
    // `assets` is listed so the banner is painted again when a font or image arrives.
  }, [doc, zoom, editingId, assets]);

  const toDoc = (e: { clientX: number; clientY: number }) => {
    const rect = overlayRef.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / zoom, y: (e.clientY - rect.top) / zoom };
  };

  const beginDrag = (e: ReactPointerEvent, el: BannerElement, kind: Drag['kind'], handle?: Handle) => {
    const box = elementBox(el, browserMeasurer);
    const hit = hitBox(el);
    drag.current = {
      kind,
      id: el.id,
      handle,
      startX: e.clientX,
      startY: e.clientY,
      box,
      snapX: [hit.x - el.x, hit.x - el.x + hit.w / 2, hit.x - el.x + hit.w],
      snapY: [0, box.h / 2, box.h],
      moved: false,
    };
    overlayRef.current?.setPointerCapture(e.pointerId);
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    if (busy || e.button !== 0) return;
    const state = store.getState();
    const point = toDoc(e);
    const el = elementAt(state.doc, point.x, point.y);
    state.select(el?.id ?? null);
    if (el) beginDrag(e, el, 'move');
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const state = store.getState();
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 3) return;
      d.moved = true;
      state.checkpoint();
      if (d.kind === 'move') setMoving(true);
    }
    const dx = (e.clientX - d.startX) / zoom;
    const dy = (e.clientY - d.startY) / zoom;
    const el = state.doc.elements.find((x) => x.id === d.id);
    if (!el) return;

    if (d.kind === 'resize' && d.handle) {
      const patch = resized(el, d.box, d.handle, dx, dy);
      state.live((doc) => ({ ...doc, elements: doc.elements.map((x) => (x.id === d.id ? ({ ...x, ...patch } as BannerElement) : x)) }));
      return;
    }

    let x = d.box.x + Math.round(dx);
    let y = d.box.y + Math.round(dy);
    const lines = { x: [] as number[], y: [] as number[] };
    if (!e.altKey) {
      // Snap to the style's content edges and to the middle of the banner.
      const tolerance = 6 / zoom;
      const pad = state.style.padding;
      const targetsX = [pad.left, state.doc.width / 2, state.doc.width - pad.right];
      const targetsY = [pad.top, state.doc.height / 2, state.doc.height - pad.bottom];
      const snap = (value: number, offsets: number[], targets: number[], out: number[]) => {
        for (const offset of offsets) {
          for (const target of targets) {
            if (Math.abs(value + offset - target) <= tolerance) {
              out.push(target);
              return target - offset;
            }
          }
        }
        return value;
      };
      x = snap(x, d.snapX, targetsX, lines.x);
      y = snap(y, d.snapY, targetsY, lines.y);
    }
    setSnapLines(lines);
    state.live((doc) => ({ ...doc, elements: doc.elements.map((el2) => (el2.id === d.id ? { ...el2, x: r2(x), y: r2(y) } : el2)) }));
  };

  const endDrag = (e: ReactPointerEvent) => {
    if (!drag.current) return;
    drag.current = null;
    setMoving(false);
    setSnapLines({ x: [], y: [] });
    if (overlayRef.current?.hasPointerCapture(e.pointerId)) overlayRef.current.releasePointerCapture(e.pointerId);
  };

  const onDoubleClick = (e: ReactMouseEvent) => {
    if (busy) return;
    const point = toDoc(e);
    const el = elementAt(store.getState().doc, point.x, point.y);
    if (el && (el.type === 'text' || el.type === 'badge')) store.getState().startEditing(el.id);
  };

  const selected = doc.elements.find((e) => e.id === selectedId && !e.hidden) ?? null;
  const editing = doc.elements.find((e) => e.id === editingId) ?? null;
  const selectedBox = selected ? elementBox(selected, browserMeasurer) : null;
  const pad = style.padding;
  const zone = style.illustration;

  const stepZoom = (direction: 1 | -1) => {
    const next = direction > 0 ? ZOOM_STEPS.find((z) => z > zoom + 0.001) : [...ZOOM_STEPS].reverse().find((z) => z < zoom - 0.001);
    if (next) setManualZoom(next);
  };

  return (
    <div className="stage-area" ref={areaRef}>
      <div className="stage-scroll">
        <div className="stage-frame" style={{ width: doc.width * zoom, height: doc.height * zoom }}>
          <canvas ref={canvasRef} className="stage-canvas" style={{ width: doc.width * zoom, height: doc.height * zoom }} />
          <div
            ref={overlayRef}
            className="stage-overlay"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onDoubleClick={onDoubleClick}
          >
            {(showGuides || moving) && (
              <>
                <div className="guide guide-padding" style={{ left: pad.left * zoom, top: pad.top * zoom, width: (doc.width - pad.left - pad.right) * zoom, height: (doc.height - pad.top - pad.bottom) * zoom }} />
                <div className="guide guide-zone" style={{ left: zone.x * zoom, top: zone.y * zoom, width: zone.w * zoom, height: zone.h * zoom }} />
              </>
            )}
            {snapLines.x.map((x) => (
              <div key={`x${x}`} className="snap-line snap-v" style={{ left: x * zoom }} />
            ))}
            {snapLines.y.map((y) => (
              <div key={`y${y}`} className="snap-line snap-h" style={{ top: y * zoom }} />
            ))}
            {selected && selectedBox && !editing && (
              <div className={selected.locked ? 'selection is-locked' : 'selection'} style={{ left: selectedBox.x * zoom, top: selectedBox.y * zoom, width: selectedBox.w * zoom, height: selectedBox.h * zoom }}>
                {!selected.locked &&
                  !busy &&
                  handlesFor(selected).map((handle) => (
                    <span
                      key={handle}
                      className={`handle handle-${handle}`}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        beginDrag(e, selected, 'resize', handle);
                      }}
                    />
                  ))}
              </div>
            )}
            {editing && (editing.type === 'text' || editing.type === 'badge') && <InlineEditor key={editing.id} el={editing} zoom={zoom} />}
          </div>
          {busy && (
            <div className="stage-busy">
              <div className="stage-busy-card">
                <Spinner size={18} />
                <span>{busyLabel || t('AI đang làm việc…')}</span>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="zoom-bar">
        <IconButton label={t('Thu nhỏ')} onClick={() => stepZoom(-1)}>
          <Minus size={15} />
        </IconButton>
        <span className="zoom-value">{Math.round(zoom * 100)}%</span>
        <IconButton label={t('Phóng to')} onClick={() => stepZoom(1)}>
          <Plus size={15} />
        </IconButton>
        <IconButton label={t('Vừa khung nhìn')} active={manualZoom === null} onClick={() => setManualZoom(null)}>
          <Maximize size={15} />
        </IconButton>
      </div>
    </div>
  );
}
