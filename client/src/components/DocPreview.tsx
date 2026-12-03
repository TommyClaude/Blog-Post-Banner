// A small, non-interactive picture of a banner document, painted with the same renderer as the editor.
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { renderDoc } from '../../../shared/render';
import type { BannerDoc } from '../../../shared/schema';
import { assetsVersion, browserEnv, loadDocFonts, subscribeAssets } from '../lib/assets';

/** `width` is the resolution the banner is painted at (CSS px); the canvas itself scales with its container. */
export function DocPreview({ doc, width = 480, className }: { doc: BannerDoc; width?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const assets = useSyncExternalStore(subscribeAssets, assetsVersion);

  useEffect(() => {
    void loadDocFonts(doc);
  }, [doc]);

  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(((width * doc.height) / doc.width) * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(w / doc.width, 0, 0, h / doc.height, 0, 0);
    renderDoc(ctx, doc, browserEnv);
    // `assets` is listed so the picture is painted again when a font or image arrives.
  }, [doc, width, assets]);

  return <canvas ref={ref} className={className ? `doc-preview ${className}` : 'doc-preview'} style={{ aspectRatio: `${doc.width} / ${doc.height}` }} />;
}
