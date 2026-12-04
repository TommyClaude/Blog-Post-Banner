// The banner editor: canvas in the middle, the AI modes on the left, properties
// and layers on the right, the banner's variants along the bottom.
import { ArrowLeft, Check, ChevronDown, CircleAlert, Copy, Download, Layers as LayersIcon, MessageSquare, Redo2, MoreHorizontal, RotateCcw, SlidersHorizontal, ThumbsDown, ThumbsUp, Trash2, Undo2, WandSparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { modelName, variantSource, variantThumbUrl, type AppInfoDto, type ArticleDto, type BannerDetailDto, type BannerSummaryDto, type ChatEvent, type ChatMessageDto, type GenerateEvent, type StyleDto, type VariantDto, type VoteValue } from '../../../shared/api';
import { api, errorMessage } from '../api';
import { Button, confirmDialog, cx, ErrorNote, IconButton, Spinner, LangToggle, ThemeToggle, toast } from '../components/ui';
import { AutoPanel, ChatPanel, MAX_ATTACHMENTS, type ChatAttachment, type GenerateRequest, type PendingChat } from '../editor/AiPanels';
import { Autosaver, type SaveState } from '../editor/autosave';
import { Inspector } from '../editor/Inspector';
import { InsertBar, Layers, useEditorShortcuts } from '../editor/Layers';
import { Stage } from '../editor/Stage';
import { createEditorStore, EditorContext, useEditor, useEditorStore } from '../editor/store';
import { t } from '../i18n';
import { downloadBlob, loadFamily, renderToBlob } from '../lib/assets';
import { exportBaseName } from '../lib/filename';

/** Name the server gives a new banner; shown in the interface language until the banner is renamed. */
const DEFAULT_BANNER_NAME = 'Banner chưa đặt tên';
const shownName = (name: string) => (name === DEFAULT_BANNER_NAME ? t(DEFAULT_BANNER_NAME) : name);

interface Loaded {
  banner: BannerDetailDto;
  style: StyleDto;
  info: AppInfoDto;
}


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
          <span>{t('Về thư viện banner')}</span>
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
  const chatEnabled = loaded.info.chatEnabled;
  const [leftTab, setLeftTab] = useState<'auto' | 'chat'>(chatEnabled && loaded.banner.chat.length > 0 ? 'chat' : 'auto');
  const [rightTab, setRightTab] = useState<'props' | 'layers'>('props');
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Exports are compressed unless the user turned it off; the choice is remembered on this browser.
  const [compressExports, setCompressExports] = useState(() => {
    try {
      return localStorage.getItem(COMPRESS_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const toggleCompress = (on: boolean) => {
    setCompressExports(on);
    try {
      localStorage.setItem(COMPRESS_KEY, on ? 'on' : 'off');
    } catch {
      // Not remembered; the choice still holds for this page.
    }
  };

  // AI runs.
  const [autoRun, setAutoRun] = useState<{ status: string } | null>(null);
  const [autoError, setAutoError] = useState<string | null>(null);
  const [autoNotices, setAutoNotices] = useState<string[]>([]);
  const [pendingChat, setPendingChat] = useState<PendingChat | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatDraft, setChatDraft] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);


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
      toast(t('Đã tạo bản sao. Bạn đang chỉnh trên bản sao, mẫu cũ được giữ nguyên.'));
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  // Back to the design the variant was made with. On the open variant this is one undo step;
  // another variant has no undo history here, so it asks first.
  const resetVariant = async (variant: VariantDto, index: number) => {
    if (busy) return;
    const open = variant.id === currentId.current;
    if (!open) {
      const ok = await confirmDialog({
        title: t('Đặt lại mẫu này?'),
        message: t('Mẫu {n} sẽ trở về như lúc mới được tạo; mọi chỉnh sửa sau đó sẽ mất.', { n: index + 1 }),
        confirmLabel: t('Đặt lại'),
        danger: true,
      });
      if (!ok) return;
    }
    try {
      if (open) await saver.flush();
      const res = await api.post<{ variant: VariantDto; banner: BannerSummaryDto }>(`/api/banners/${bannerId}/variants/${variant.id}/reset`, {});
      setVariants((list) => list.map((v) => (v.id === res.variant.id ? res.variant : v)));
      setBanner(res.banner);
      if (open) {
        store.getState().adopt(res.variant.doc, true);
        toast(t('Đã đặt lại mẫu như ban đầu. Bấm Hoàn tác (Ctrl+Z) nếu muốn lấy lại.'));
      } else toast(t('Đã đặt lại mẫu như ban đầu.'));
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  // A vote on a variant AI designed; the same button again takes the vote back.
  const voteOn = async (variant: VariantDto, value: VoteValue) => {
    const next: VoteValue = variant.vote === value ? 0 : value;
    setVariants((list) => list.map((v) => (v.id === variant.id ? { ...v, vote: next } : v)));
    try {
      await api.put(`/api/banners/${bannerId}/variants/${variant.id}/vote`, { vote: next });
    } catch (err) {
      setVariants((list) => list.map((v) => (v.id === variant.id ? { ...v, vote: variant.vote } : v)));
      toast(errorMessage(err), 'error');
    }
  };

  const deleteVariant = async (variant: VariantDto, index: number) => {
    if (busy) return;
    const ok = await confirmDialog({ title: t('Xóa mẫu này?'), message: t('Mẫu {n} sẽ bị xóa khỏi banner. Thao tác này không hoàn tác được.', { n: index + 1 }), confirmLabel: t('Xóa mẫu'), danger: true });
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
      const doc = store.getState().doc;
      let blob: Blob;
      let saved: string | null = null;
      if (compressExports) {
        // The server encodes from a lossless render, so a JPG is not compressed twice.
        const png = await renderToBlob(doc, scale, 'image/png');
        try {
          blob = await api.compress(png, type === 'image/png' ? 'png' : 'jpg');
          if (type === 'image/png') saved = t('Đã nén PNG: {from} → {to} (nhẹ hơn {pct}%).', { from: fileSize(png.size), to: fileSize(blob.size), pct: Math.round((1 - blob.size / png.size) * 100) });
          else saved = t('Đã nén JPG: {size}.', { size: fileSize(blob.size) });
        } catch {
          // The browser's own file is still a good image.
          blob = type === 'image/png' ? png : await renderToBlob(doc, scale, type);
          toast(t('Không nén được, đã tải ảnh chưa nén.'), 'error');
        }
      } else blob = await renderToBlob(doc, scale, type);
      // Named for search engines: the article's URL slug, else the heading on the banner, else the banner's name.
      const heading = doc.elements.find((e) => e.type === 'text' && e.role === 'title');
      const base = exportBaseName(banner.sourceUrl, [heading?.type === 'text' ? heading.text : null, banner.name === DEFAULT_BANNER_NAME ? null : banner.name]);
      downloadBlob(blob, `${base}${scale === 2 ? '-2x' : ''}.${type === 'image/png' ? 'png' : 'jpg'}`);
      if (saved) toast(saved);
    } catch {
      toast(t('Không xuất được ảnh. Vui lòng thử lại.'), 'error');
    } finally {
      setExporting(false);
    }
  };

  // ---- AI -----------------------------------------------------------------

  const generate = async (request: GenerateRequest) => {
    if (busy) return;
    setAutoError(null);
    setAutoNotices([]);
    setAutoRun({ status: t('Đang gửi yêu cầu…') });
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
          else if (event.type === 'notice') setAutoNotices((list) => (list.includes(event.message) ? list : [...list, event.message]));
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

  const attach = async (files: File[]) => {
    const room = MAX_ATTACHMENTS - attachments.length;
    if (files.length > room) toast(t('Mỗi tin nhắn đính kèm tối đa {n} hình.', { n: MAX_ATTACHMENTS }), 'error');
    const take = files.slice(0, Math.max(0, room));
    if (!take.length) return;
    setUploading(true);
    try {
      for (const file of take) {
        const uploaded = await api.upload(file);
        setAttachments((list) => [...list, { id: uploaded.id, url: uploaded.url, name: uploaded.name }]);
      }
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setUploading(false);
    }
  };

  const sendChat = async (text: string) => {
    if (busy) return;
    const sent = attachments;
    setChatError(null);
    setChatDraft('');
    setAttachments([]);
    setPendingChat({ user: text, images: sent.map((a) => a.url), reply: '', status: t('Đang gửi yêu cầu…') });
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
        { message: text, images: sent.map((a) => a.id) },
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
      if (!stored) {
        setChatDraft((draft) => draft || text);
        setAttachments((list) => (list.length ? list : sent));
      }
    }
  };

  const cancelAi = () => abortRef.current?.abort();

  const clearChat = async () => {
    const ok = await confirmDialog({ title: t('Xóa hội thoại?'), message: t('Toàn bộ tin nhắn với AI của banner này sẽ bị xóa. Banner không thay đổi.'), confirmLabel: t('Xóa hội thoại'), danger: true });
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
  const shown = useMemo(() => groupByMaker(variants), [variants]);
  const concept = useEditor((s) => {
    const art = s.doc.elements.find((e) => e.type === 'svg' && e.role === 'illustration');
    return art?.type === 'svg' ? (art.concept ?? null) : null;
  });
  const busyLabel = autoRun?.status ?? pendingChat?.status ?? null;

  return (
    <div className="editor">
      <header className="editor-bar">
        <Link to="/" className="icon-btn" title={t('Về thư viện banner')} aria-label={t('Về thư viện banner')}>
          <ArrowLeft size={18} />
        </Link>
        <input
          className="name-input"
          value={shownName(name)}
          maxLength={120}
          aria-label={t('Tên banner')}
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
        <IconButton label={t('Hoàn tác (Ctrl+Z)')} disabled={!canUndo || busy} onClick={() => store.getState().undo()}>
          <Undo2 size={17} />
        </IconButton>
        <IconButton label={t('Làm lại (Ctrl+Shift+Z)')} disabled={!canRedo || busy} onClick={() => store.getState().redo()}>
          <Redo2 size={17} />
        </IconButton>
        <SaveBadge state={saveState} onRetry={() => void saver.flush()} />
        <LangToggle />
        <ThemeToggle />
        <div className="menu-anchor">
          <Button variant="primary" icon={<Download size={16} />} busy={exporting} onClick={() => setExportOpen(!exportOpen)}>
            {t('Xuất ảnh')} <ChevronDown size={14} />
          </Button>
          {exportOpen && (
            <>
              <div className="menu-scrim" onClick={() => setExportOpen(false)} />
              <div className="menu menu-right">
                <label className="menu-toggle" title={t('PNG giảm số màu như TinyPNG (nhẹ hơn 60–90%); JPG nén bằng mozjpeg (nhẹ hơn khoảng 1/3). Nhìn gần như không khác.')}>
                  <input type="checkbox" checked={compressExports} onChange={(e) => toggleCompress(e.target.checked)} />
                  {t('Nén ảnh')}
                </label>
                <button type="button" onClick={() => void exportImage(1, 'image/png')}>
                  PNG · {current?.doc.width ?? 1200} × {current?.doc.height ?? 628}
                </button>
                <button type="button" onClick={() => void exportImage(2, 'image/png')}>
                  {t('PNG nét gấp đôi (2x)')}
                </button>
                <button type="button" onClick={() => void exportImage(1, 'image/jpeg')}>
                  {t('JPG · dung lượng nhỏ')}
                </button>
              </div>
            </>
          )}
        </div>
      </header>

      <div className="editor-body">
        <aside className="side side-left">
          {chatEnabled && (
            <div className="tabs">
              <button type="button" className={cx(leftTab === 'auto' && 'is-active')} onClick={() => setLeftTab('auto')}>
                <WandSparkles size={15} /> {t('Tự động')}
              </button>
              <button type="button" className={cx(leftTab === 'chat' && 'is-active')} onClick={() => setLeftTab('chat')}>
                <MessageSquare size={15} /> {t('Chat với AI')}
              </button>
            </div>
          )}
          <div className={cx('side-scroll', leftTab !== 'auto' && 'is-hidden')}>
            <AutoPanel
              sourceUrl={banner.sourceUrl}
              article={article}
              concept={concept}
              hasGenerated={variants.some((v) => v.origin === 'auto')}
              askVotes={variants.some((v) => v.origin === 'auto' && v.provider) && !variants.some((v) => v.vote !== 0)}
              aiConfigured={aiConfigured}
              providers={loaded.info.artProviders}
              running={autoRun !== null}
              status={autoRun?.status ?? ''}
              error={autoError}
              notices={autoNotices}
              onGenerate={(request) => void generate(request)}
              onCancel={cancelAi}
              onOpenChat={chatEnabled ? () => setLeftTab('chat') : undefined}
            />
          </div>
          {chatEnabled && (
            <div className={cx('side-fill', leftTab !== 'chat' && 'is-hidden')}>
              <ChatPanel
                messages={chat}
                pending={pendingChat}
                error={chatError}
                attachments={attachments}
                uploading={uploading}
                onAttach={(files) => void attach(files)}
                onRemoveAttachment={(id) => setAttachments((list) => list.filter((a) => a.id !== id))}
                aiConfigured={aiConfigured}
                draft={chatDraft}
                onDraft={setChatDraft}
                onSend={(text) => void sendChat(text)}
                onCancel={cancelAi}
                onClear={() => void clearChat()}
              />
            </div>
          )}
        </aside>

        <main className="editor-main">
          <Stage busyLabel={busyLabel} />
          <div className="variants">
            <span className="variants-title">{t('Các mẫu ({count})', { count: variants.length })}</span>
            <div className="variants-list">
              {shown.map((variant, index) => (
                <div
                  key={variant.id}
                  className={cx('variant', variant.id === banner.currentVariantId && 'is-active', index > 0 && makerOf(variant) !== makerOf(shown[index - 1]) && 'is-group-start')}
                >
                  <button
                    type="button"
                    className="variant-thumb"
                    style={{ aspectRatio: `${variant.doc.width} / ${variant.doc.height}` }}
                    title={variantTooltip(variant)}
                    onClick={() => void switchVariant(variant)}
                  >
                    <img src={variantThumbUrl(variant.id, variant.updatedAt, 0.25)} alt={t('Mẫu {n}', { n: index + 1 })} />
                  </button>
                  {variant.origin === 'auto' && variant.provider && (
                    <div className={cx('variant-vote', variant.vote !== 0 && 'has-vote')} role="group" aria-label={t('Bình chọn mẫu này')}>
                      <button
                        type="button"
                        className={cx(variant.vote === 1 && 'is-up')}
                        aria-pressed={variant.vote === 1}
                        title={variant.vote === 1 ? t('Bỏ bình chọn') : t('Mẫu đẹp')}
                        onClick={() => void voteOn(variant, 1)}
                      >
                        <ThumbsUp size={12} />
                      </button>
                      <button
                        type="button"
                        className={cx(variant.vote === -1 && 'is-down')}
                        aria-pressed={variant.vote === -1}
                        title={variant.vote === -1 ? t('Bỏ bình chọn') : t('Mẫu chưa đẹp')}
                        onClick={() => void voteOn(variant, -1)}
                      >
                        <ThumbsDown size={12} />
                      </button>
                    </div>
                  )}
                  <div className="variant-meta">
                    <span title={variantTooltip(variant)}>
                      {t('Mẫu {n} · {source}', { n: index + 1, source: sourceLabel(variant, variants) })}
                    </span>
                    <VariantMenu
                      canDelete={variants.length > 1}
                      onDuplicate={() => void duplicateVariant(variant)}
                      onReset={() => void resetVariant(variant, index)}
                      onDelete={() => void deleteVariant(variant, index)}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </main>

        <aside className={cx('side side-right', busy && 'is-busy')}>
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

/**
 * The "more" button of a variant and its menu. The menu is placed on the screen (position: fixed), above the
 * button, since the strip of variants scrolls sideways and would clip it.
 */
function VariantMenu({ canDelete, onDuplicate, onReset, onDelete }: { canDelete: boolean; onDuplicate(): void; onReset(): void; onDelete(): void }) {
  const [at, setAt] = useState<{ right: number; bottom: number } | null>(null);
  const close = () => setAt(null);
  const pick = (action: () => void) => () => {
    close();
    action();
  };
  useEffect(() => {
    if (!at) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [at]);
  return (
    <>
      <IconButton
        label={t('Thao tác khác')}
        active={at !== null}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => {
          if (at) return close();
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ right: window.innerWidth - r.right, bottom: window.innerHeight - r.top + 6 });
        }}
      >
        <MoreHorizontal size={15} />
      </IconButton>
      {at && (
        <>
          <div className="menu-scrim" onClick={close} />
          <div className="menu variant-menu" role="menu" style={{ right: at.right, bottom: at.bottom }}>
            <button type="button" role="menuitem" onClick={pick(onDuplicate)}>
              <Copy size={15} /> {t('Tạo bản sao')}
            </button>
            <button type="button" role="menuitem" onClick={pick(onReset)}>
              <RotateCcw size={15} /> {t('Đặt lại như ban đầu')}
            </button>
            {canDelete && (
              <button type="button" role="menuitem" className="is-danger" onClick={pick(onDelete)}>
                <Trash2 size={15} /> {t('Xóa mẫu')}
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}

const COMPRESS_KEY = 'banner-studio:compress-png';

/** A file size for people: "63 KB", "1.2 MB". */
function fileSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The AI that made a variant; variants no AI made (the original, copies edited by hand) count as one maker. */
const makerOf = (v: VariantDto) => v.provider ?? '';

/**
 * Variants grouped by the AI that made them, and within an AI by model (Claude Opus next to Claude Fable),
 * each group where its first variant came; inside a group they keep the order they were made in.
 */
function groupByMaker(variants: VariantDto[]): VariantDto[] {
  const first = new Map<string, number>();
  variants.forEach((v, i) => {
    if (!first.has(makerOf(v))) first.set(makerOf(v), i);
    const model = `${makerOf(v)}|${v.model ?? ''}`;
    if (!first.has(model)) first.set(model, i);
  });
  return variants
    .map((v, i) => ({ v, i }))
    .sort((a, b) => first.get(makerOf(a.v))! - first.get(makerOf(b.v))! || first.get(`${makerOf(a.v)}|${a.v.model ?? ''}`)! - first.get(`${makerOf(b.v)}|${b.v.model ?? ''}`)! || a.i - b.i)
    .map(({ v }) => v);
}

/** Who made a variant; the model is named when the banner has variants by two models of the same AI. */
function sourceLabel(variant: VariantDto, all: VariantDto[]): string {
  const source = t(variantSource(variant));
  const sameMaker = all.filter((v) => v.provider && v.provider === variant.provider && v.model);
  return variant.model && new Set(sameMaker.map((v) => v.model)).size > 1 ? `${source} ${modelName(variant.model)}` : source;
}

/** Tooltip of a variant: who made it, with the model's name ("Claude Fable 5.2"). */
function variantTooltip(variant: VariantDto): string {
  const source = t(variantSource(variant));
  return variant.model ? `${source} ${modelName(variant.model)}` : source;
}

function SaveBadge({ state, onRetry }: { state: SaveState; onRetry(): void }) {
  if (state === 'error') {
    return (
      <button type="button" className="save-badge is-error" onClick={onRetry} title={t('Bấm để lưu lại')}>
        <CircleAlert size={14} /> {t('Chưa lưu được — thử lại')}
      </button>
    );
  }
  return (
    <span className="save-badge">
      {state === 'saved' ? <Check size={14} /> : <Spinner size={13} />}
      {state === 'saved' ? t('Đã lưu') : t('Đang lưu…')}
    </span>
  );
}
