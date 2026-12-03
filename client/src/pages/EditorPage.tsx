// The banner editor: canvas in the middle, the AI modes on the left, properties
// and layers on the right, the banner's variants along the bottom.
import { ArrowLeft, Check, ChevronDown, CircleAlert, Copy, Download, Images, Layers as LayersIcon, MessageSquare, Redo2, SlidersHorizontal, Trash2, Undo2, WandSparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { variantThumbUrl, type AppInfoDto, type ArticleDto, type ArtworkDto, type ArtworkEvent, type ProviderId, type BannerDetailDto, type BannerSummaryDto, type ChatEvent, type ChatMessageDto, type GenerateEvent, type StyleDto, type VariantDto } from '../../../shared/api';
import type { BannerDoc } from '../../../shared/schema';
import { api, errorMessage } from '../api';
import { Button, confirmDialog, cx, ErrorNote, IconButton, Spinner, toast } from '../components/ui';
import { ArtworkPanel, AutoPanel, ChatPanel, type ArtworkRequest, type GenerateRequest, type PendingChat } from '../editor/AiPanels';
import { Autosaver, type SaveState } from '../editor/autosave';
import { Inspector } from '../editor/Inspector';
import { InsertBar, Layers, useEditorShortcuts } from '../editor/Layers';
import { Stage } from '../editor/Stage';
import { createEditorStore, EditorContext, useEditor, useEditorStore } from '../editor/store';
import { downloadBlob, fileSlug, loadFamily, renderToBlob } from '../lib/assets';

interface Loaded {
  banner: BannerDetailDto;
  style: StyleDto;
  info: AppInfoDto;
}

const ORIGIN_LABELS: Record<VariantDto['origin'], string> = { template: 'Mẫu gốc', auto: 'AI tự động', chat: 'Chat', copy: 'Bản sao' };

export function EditorPage() {
  const bannerId = Number(useParams().id);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoaded(null);
    setError(null);
    (async () => {
      try {
        const [{ banner }, info] = await Promise.all([api.get<{ banner: BannerDetailDto }>(`/api/banners/${bannerId}`), api.get<AppInfoDto>('/api/info')]);
        const { style } = await api.get<{ style: StyleDto }>(`/api/styles/${banner.styleId}`);
        await loadFamily(style.config.fontFamily);
        if (!cancelled) setLoaded({ banner, style, info });
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bannerId]);

  if (error) {
    return (
      <div className="page-center">
        <ErrorNote>{error}</ErrorNote>
        <Link to="/" className="btn btn-default">
          <ArrowLeft size={16} />
          <span>Về thư viện banner</span>
        </Link>
      </div>
    );
  }
  if (!loaded) {
    return (
      <div className="page-center">
        <Spinner size={22} />
      </div>
    );
  }
  return <LoadedEditor key={bannerId} loaded={loaded} />;
}

function LoadedEditor({ loaded }: { loaded: Loaded }) {
  const store = useMemo(() => {
    const current = loaded.banner.variants.find((v) => v.id === loaded.banner.currentVariantId) ?? loaded.banner.variants[0];
    return createEditorStore({ doc: current.doc, style: loaded.style.config, contentColors: loaded.banner.contentColors });
  }, [loaded]);
  return (
    <EditorContext.Provider value={store}>
      <BannerEditor loaded={loaded} />
    </EditorContext.Provider>
  );
}

function BannerEditor({ loaded }: { loaded: Loaded }) {
  const store = useEditorStore();
  const bannerId = loaded.banner.id;
  const aiConfigured = loaded.info.aiConfigured;

  const [banner, setBanner] = useState<BannerSummaryDto>(loaded.banner);
  const [variants, setVariants] = useState<VariantDto[]>(loaded.banner.variants);
  const [article, setArticle] = useState<ArticleDto | null>(loaded.banner.article);
  const [chat, setChat] = useState<ChatMessageDto[]>(loaded.banner.chat);
  const [name, setName] = useState(loaded.banner.name);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [leftTab, setLeftTab] = useState<'auto' | 'art' | 'chat'>(loaded.banner.chat.length > 0 ? 'chat' : 'auto');
  const [rightTab, setRightTab] = useState<'props' | 'layers'>('props');
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  // AI runs.
  const [autoRun, setAutoRun] = useState<{ status: string } | null>(null);
  const [autoError, setAutoError] = useState<string | null>(null);
  const [pendingChat, setPendingChat] = useState<PendingChat | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatDraft, setChatDraft] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  // Illustration candidates.
  const [artworks, setArtworks] = useState<ArtworkDto[]>(loaded.banner.artworks);
  const [artProgress, setArtProgress] = useState<Partial<Record<ProviderId, string>> | null>(null);
  const [artFailures, setArtFailures] = useState<Array<{ provider: ProviderId; message: string }>>([]);
  const [artError, setArtError] = useState<string | null>(null);
  const [placing, setPlacing] = useState<number | null>(null);
  const artAbortRef = useRef<AbortController | null>(null);

  const currentId = useRef(banner.currentVariantId);
  currentId.current = banner.currentVariantId;

  const busy = useEditor((s) => s.busy);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  useEditorShortcuts();

  // ---- Saving -------------------------------------------------------------

  const saver = useMemo(
    () =>
      new Autosaver(async () => {
        const variantId = currentId.current;
        const doc = store.getState().doc;
        const { updatedAt } = await api.put<{ updatedAt: string }>(`/api/banners/${bannerId}/variants/${variantId}`, { doc });
        setVariants((list) => list.map((v) => (v.id === variantId ? { ...v, doc, updatedAt } : v)));
      }, setSaveState),
    [bannerId, store],
  );

  useEffect(() => {
    const unsubscribe = store.subscribe((state, previous) => {
      if (state.revision !== previous.revision) saver.touch();
    });
    return () => {
      unsubscribe();
      // Leaving the editor: send whatever is still unsaved.
      void saver.flush();
      abortRef.current?.abort();
      artAbortRef.current?.abort();
    };
  }, [store, saver]);

  useEffect(() => {
    if (saveState === 'saved') return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saveState]);

  /** Put a saved variant on the canvas. */
  const show = useCallback(
    (variant: VariantDto, summary: BannerSummaryDto) => {
      currentId.current = variant.id;
      setBanner(summary);
      store.getState().reset(variant.doc);
    },
    [store],
  );

  // ---- Banner and variants ------------------------------------------------

  const rename = async () => {
    const next = name.trim();
    if (!next) return setName(banner.name);
    if (next === banner.name) return;
    try {
      const { banner: summary } = await api.patch<{ banner: BannerSummaryDto }>(`/api/banners/${bannerId}`, { name: next });
      setBanner(summary);
      setName(summary.name);
    } catch (err) {
      setName(banner.name);
      toast(errorMessage(err), 'error');
    }
  };

  const switchVariant = async (variant: VariantDto) => {
    if (busy || variant.id === currentId.current) return;
    try {
      await saver.flush();
      const { banner: summary } = await api.patch<{ banner: BannerSummaryDto }>(`/api/banners/${bannerId}`, { currentVariantId: variant.id });
      show(variant, summary);
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const duplicateVariant = async (variant: VariantDto) => {
    if (busy) return;
    try {
      await saver.flush();
      const res = await api.post<{ variant: VariantDto; banner: BannerSummaryDto }>(`/api/banners/${bannerId}/variants`, { fromVariantId: variant.id });
      setVariants((list) => [...list, res.variant]);
      show(res.variant, res.banner);
      toast('Đã tạo bản sao. Bạn đang chỉnh trên bản sao, mẫu cũ được giữ nguyên.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const deleteVariant = async (variant: VariantDto, index: number) => {
    if (busy) return;
    const ok = await confirmDialog({ title: 'Xóa mẫu này?', message: `Mẫu ${index + 1} sẽ bị xóa khỏi banner. Thao tác này không hoàn tác được.`, confirmLabel: 'Xóa mẫu', danger: true });
    if (!ok) return;
    try {
      const wasCurrent = variant.id === currentId.current;
      if (wasCurrent) saver.discard();
      else await saver.flush();
      const { banner: summary } = await api.delete<{ banner: BannerSummaryDto }>(`/api/banners/${bannerId}/variants/${variant.id}`);
      const rest = variants.filter((v) => v.id !== variant.id);
      setVariants(rest);
      const next = rest.find((v) => v.id === summary.currentVariantId);
      if (wasCurrent && next) show(next, summary);
      else setBanner(summary);
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const exportImage = async (scale: number, type: 'image/png' | 'image/jpeg') => {
    setExportOpen(false);
    setExporting(true);
    try {
      const blob = await renderToBlob(store.getState().doc, scale, type);
      downloadBlob(blob, `${fileSlug(banner.name)}${scale === 2 ? '@2x' : ''}.${type === 'image/png' ? 'png' : 'jpg'}`);
    } catch {
      toast('Không xuất được ảnh. Vui lòng thử lại.', 'error');
    } finally {
      setExporting(false);
    }
  };

  // ---- AI -----------------------------------------------------------------

  const generate = async (request: GenerateRequest) => {
    if (busy) return;
    setAutoError(null);
    setAutoRun({ status: 'Đang gửi yêu cầu…' });
    store.getState().setBusy(true);
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      await saver.flush();
      await api.stream<GenerateEvent>(
        `/api/banners/${bannerId}/generate`,
        request,
        (event) => {
          if (event.type === 'status') setAutoRun({ status: event.message });
          else if (event.type === 'article') setArticle(event.article);
          else if (event.type === 'error') setAutoError(event.message);
          else if (event.type === 'variant') {
            setVariants((list) => [...list, event.variant]);
            setName(event.banner.name);
            show(event.variant, event.banner);
            store.getState().setContentColors(event.contentColors);
          }
        },
        abort.signal,
      );
    } catch (err) {
      if (!abort.signal.aborted) setAutoError(errorMessage(err));
    } finally {
      store.getState().setBusy(false);
      setAutoRun(null);
    }
  };

  const sendChat = async (text: string) => {
    if (busy) return;
    setChatError(null);
    setChatDraft('');
    setPendingChat({ user: text, reply: '', status: 'Đang gửi yêu cầu…' });
    store.getState().setBusy(true);
    const abort = new AbortController();
    abortRef.current = abort;
    const variantId = currentId.current;
    let stored = false;
    let edits = 0;
    try {
      await saver.flush();
      await api.stream<ChatEvent>(
        `/api/banners/${bannerId}/chat`,
        { message: text },
        (event) => {
          switch (event.type) {
            case 'status':
              setPendingChat((p) => p && { ...p, status: event.message });
              break;
            case 'text':
              setPendingChat((p) => p && { ...p, reply: p.reply + event.delta });
              break;
            case 'replace':
              setPendingChat((p) => p && { ...p, reply: event.text });
              break;
            case 'doc':
              // The first change of a turn is one undo step for the whole turn.
              store.getState().adopt(event.doc, edits === 0);
              edits += 1;
              setVariants((list) => list.map((v) => (v.id === variantId ? { ...v, doc: event.doc, updatedAt: event.updatedAt } : v)));
              setBanner((b) => ({ ...b, currentVariantUpdatedAt: event.updatedAt }));
              break;
            case 'message':
              stored = true;
              setChat((list) => [...list, event.userMessage, event.message]);
              setPendingChat(null);
              break;
            case 'error':
              setChatError(event.message);
              break;
          }
        },
        abort.signal,
      );
    } catch (err) {
      if (!abort.signal.aborted) setChatError(errorMessage(err));
    } finally {
      store.getState().setBusy(false);
      setPendingChat(null);
      // A message the server did not keep goes back into the box, ready to be sent again.
      if (!stored) setChatDraft((draft) => draft || text);
    }
  };

  const cancelAi = () => abortRef.current?.abort();

  const generateArt = async (request: ArtworkRequest) => {
    if (artProgress) return;
    setArtError(null);
    setArtFailures([]);
    setArtProgress(Object.fromEntries(request.providers.map((p) => [p, 'đang gửi yêu cầu…'])));
    const abort = new AbortController();
    artAbortRef.current = abort;
    const step = (provider: ProviderId, status: string) => setArtProgress((p) => p && { ...p, [provider]: status });
    try {
      // The models draw for the banner as it is saved.
      await saver.flush();
      await api.stream<ArtworkEvent>(
        `/api/banners/${bannerId}/artworks`,
        request,
        (event) => {
          if (event.type === 'status') step(event.provider, event.message);
          else if (event.type === 'artwork') {
            setArtworks((list) => [event.artwork, ...list]);
            step(event.artwork.provider, 'done');
          } else if (event.type === 'failed') {
            setArtFailures((list) => [...list, { provider: event.provider, message: event.message }]);
            step(event.provider, 'failed');
          } else if (event.type === 'error') setArtError(event.message);
        },
        abort.signal,
      );
    } catch (err) {
      if (!abort.signal.aborted) setArtError(errorMessage(err));
    } finally {
      setArtProgress(null);
    }
  };

  const placeArtwork = async (artwork: ArtworkDto) => {
    if (busy || placing !== null) return;
    setPlacing(artwork.id);
    try {
      const { doc } = await api.post<{ doc: BannerDoc }>(`/api/banners/${bannerId}/artworks/${artwork.id}/place`, { doc: store.getState().doc });
      // An ordinary edit: it can be undone and is saved like any other change.
      store.getState().change(() => doc);
      toast(`Đã chèn hình của ${artwork.providerLabel}. Bấm Ctrl+Z nếu muốn quay lại hình cũ.`);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setPlacing(null);
    }
  };

  const deleteArtwork = async (artwork: ArtworkDto) => {
    try {
      await api.delete(`/api/banners/${bannerId}/artworks/${artwork.id}`);
      setArtworks((list) => list.filter((a) => a.id !== artwork.id));
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const clearChat = async () => {
    const ok = await confirmDialog({ title: 'Xóa hội thoại?', message: 'Toàn bộ tin nhắn với AI của banner này sẽ bị xóa. Banner không thay đổi.', confirmLabel: 'Xóa hội thoại', danger: true });
    if (!ok) return;
    try {
      await api.delete(`/api/banners/${bannerId}/chat`);
      setChat([]);
      setChatError(null);
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const current = variants.find((v) => v.id === banner.currentVariantId);
  const concept = useEditor((s) => {
    const art = s.doc.elements.find((e) => e.type === 'svg' && e.role === 'illustration');
    return art?.type === 'svg' ? (art.concept ?? null) : null;
  });
  const background = useEditor((s) => s.doc.background);
  const busyLabel = autoRun?.status ?? pendingChat?.status ?? null;

  return (
    <div className="editor">
      <header className="editor-bar">
        <Link to="/" className="icon-btn" title="Về thư viện banner" aria-label="Về thư viện banner">
          <ArrowLeft size={18} />
        </Link>
        <input
          className="name-input"
          value={name}
          maxLength={120}
          aria-label="Tên banner"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => void rename()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
        <span className="style-tag">{banner.styleName}</span>
        <div className="bar-space" />
        <InsertBar />
        <div className="bar-sep" />
        <IconButton label="Hoàn tác (Ctrl+Z)" disabled={!canUndo || busy} onClick={() => store.getState().undo()}>
          <Undo2 size={17} />
        </IconButton>
        <IconButton label="Làm lại (Ctrl+Shift+Z)" disabled={!canRedo || busy} onClick={() => store.getState().redo()}>
          <Redo2 size={17} />
        </IconButton>
        <SaveBadge state={saveState} onRetry={() => void saver.flush()} />
        <div className="menu-anchor">
          <Button variant="primary" icon={<Download size={16} />} busy={exporting} onClick={() => setExportOpen(!exportOpen)}>
            Xuất ảnh <ChevronDown size={14} />
          </Button>
          {exportOpen && (
            <>
              <div className="menu-scrim" onClick={() => setExportOpen(false)} />
              <div className="menu menu-right">
                <button type="button" onClick={() => void exportImage(1, 'image/png')}>
                  PNG · {current?.doc.width ?? 1200} × {current?.doc.height ?? 628}
                </button>
                <button type="button" onClick={() => void exportImage(2, 'image/png')}>
                  PNG nét gấp đôi (2x)
                </button>
                <button type="button" onClick={() => void exportImage(1, 'image/jpeg')}>
                  JPG · dung lượng nhỏ
                </button>
              </div>
            </>
          )}
        </div>
      </header>

      <div className="editor-body">
        <aside className="side side-left">
          <div className="tabs">
            <button type="button" className={cx(leftTab === 'auto' && 'is-active')} onClick={() => setLeftTab('auto')}>
              <WandSparkles size={15} /> Tự động
            </button>
            <button type="button" className={cx(leftTab === 'art' && 'is-active')} onClick={() => setLeftTab('art')}>
              <Images size={15} /> Hình AI
            </button>
            <button type="button" className={cx(leftTab === 'chat' && 'is-active')} onClick={() => setLeftTab('chat')}>
              <MessageSquare size={15} /> Chat với AI
            </button>
          </div>
          <div className={cx('side-scroll', leftTab !== 'auto' && 'is-hidden')}>
            <AutoPanel
              sourceUrl={banner.sourceUrl}
              article={article}
              concept={concept}
              hasGenerated={variants.some((v) => v.origin === 'auto')}
              aiConfigured={aiConfigured}
              running={autoRun !== null}
              status={autoRun?.status ?? ''}
              error={autoError}
              onGenerate={(request) => void generate(request)}
              onCancel={cancelAi}
              onOpenChat={() => setLeftTab('chat')}
            />
          </div>
          <div className={cx('side-scroll', leftTab !== 'art' && 'is-hidden')}>
            <ArtworkPanel
              providers={loaded.info.artProviders}
              artworks={artworks}
              background={background}
              progress={artProgress}
              failures={artFailures}
              error={artError}
              placing={placing}
              onGenerate={(request) => void generateArt(request)}
              onCancel={() => artAbortRef.current?.abort()}
              onPlace={(artwork) => void placeArtwork(artwork)}
              onDelete={(artwork) => void deleteArtwork(artwork)}
            />
          </div>
          <div className={cx('side-fill', leftTab !== 'chat' && 'is-hidden')}>
            <ChatPanel
              messages={chat}
              pending={pendingChat}
              error={chatError}
              aiConfigured={aiConfigured}
              draft={chatDraft}
              onDraft={setChatDraft}
              onSend={(text) => void sendChat(text)}
              onCancel={cancelAi}
              onClear={() => void clearChat()}
            />
          </div>
        </aside>

        <main className="editor-main">
          <Stage busyLabel={busyLabel} />
          <div className="variants">
            <span className="variants-title">Các mẫu ({variants.length})</span>
            <div className="variants-list">
              {variants.map((variant, index) => (
                <div key={variant.id} className={cx('variant', variant.id === banner.currentVariantId && 'is-active')}>
                  <button
                    type="button"
                    className="variant-thumb"
                    style={{ aspectRatio: `${variant.doc.width} / ${variant.doc.height}` }}
                    title={variant.concept ?? undefined}
                    onClick={() => void switchVariant(variant)}
                  >
                    <img src={variantThumbUrl(variant.id, variant.updatedAt, 0.25)} alt={`Mẫu ${index + 1}`} />
                  </button>
                  <div className="variant-meta">
                    <span>
                      Mẫu {index + 1} · {ORIGIN_LABELS[variant.origin]}
                    </span>
                    <IconButton label="Tạo bản sao của mẫu này" onClick={() => void duplicateVariant(variant)}>
                      <Copy size={13} />
                    </IconButton>
                    {variants.length > 1 && (
                      <IconButton label="Xóa mẫu này" className="is-danger" onClick={() => void deleteVariant(variant, index)}>
                        <Trash2 size={13} />
                      </IconButton>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </main>

        <aside className={cx('side side-right', busy && 'is-busy')}>
          <div className="tabs">
            <button type="button" className={cx(rightTab === 'props' && 'is-active')} onClick={() => setRightTab('props')}>
              <SlidersHorizontal size={15} /> Thuộc tính
            </button>
            <button type="button" className={cx(rightTab === 'layers' && 'is-active')} onClick={() => setRightTab('layers')}>
              <LayersIcon size={15} /> Lớp
            </button>
          </div>
          <div className="side-scroll">{rightTab === 'props' ? <Inspector /> : <Layers />}</div>
        </aside>
      </div>
    </div>
  );
}

function SaveBadge({ state, onRetry }: { state: SaveState; onRetry(): void }) {
  if (state === 'error') {
    return (
      <button type="button" className="save-badge is-error" onClick={onRetry} title="Bấm để lưu lại">
        <CircleAlert size={14} /> Chưa lưu được — thử lại
      </button>
    );
  }
  return (
    <span className="save-badge">
      {state === 'saved' ? <Check size={14} /> : <Spinner size={13} />}
      {state === 'saved' ? 'Đã lưu' : 'Đang lưu…'}
    </span>
  );
}
