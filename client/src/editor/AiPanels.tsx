// The two AI modes of the editor: "auto" (article link in, banner out) and
// "manual" (a conversation in which the AI edits the banner).
import { ArrowRight, Bot, ClipboardPaste, Eraser, Images, Link as LinkIcon, RefreshCw, Send, Sparkles, Square, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ArticleDto, ArtProviderDto, ArtworkDto, ChatMessageDto, ProviderId } from '../../../shared/api';
import { Button, cx, ErrorNote, Field, IconButton, Spinner } from '../components/ui';

/** Body of POST /api/banners/:id/generate. */
export interface GenerateRequest {
  url?: string;
  text?: string;
  title?: string;
  keepText?: boolean;
  keepPalette?: boolean;
}

export function AiUnavailable() {
  return (
    <div className="note note-warn">
      <strong>Tính năng AI chưa được bật.</strong>
      <span>Quản trị viên cần nhập khóa API của Anthropic trong mục “Cài đặt AI”. Trong lúc đó bạn vẫn chỉnh sửa banner bằng tay được.</span>
    </div>
  );
}

interface AutoPanelProps {
  sourceUrl: string | null;
  article: ArticleDto | null;
  /** Description of the artwork on the current variant, when the AI drew it. */
  concept: string | null;
  /** Whether this banner already has a generated variant. */
  hasGenerated: boolean;
  aiConfigured: boolean;
  running: boolean;
  status: string;
  error: string | null;
  onGenerate(request: GenerateRequest): void;
  onCancel(): void;
  onOpenChat(): void;
}

export function AutoPanel({ sourceUrl, article, concept, hasGenerated, aiConfigured, running, status, error, onGenerate, onCancel, onOpenChat }: AutoPanelProps) {
  const [url, setUrl] = useState(sourceUrl ?? '');
  const [paste, setPaste] = useState(false);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [keepText, setKeepText] = useState(hasGenerated);
  const [keepPalette, setKeepPalette] = useState(false);
  const [hint, setHint] = useState<string | null>(null);

  // Once the first banner exists, "another one" keeps the wording unless the user says otherwise.
  const generatedBefore = useRef(hasGenerated);
  useEffect(() => {
    if (hasGenerated && !generatedBefore.current) setKeepText(true);
    generatedBefore.current = hasGenerated;
  }, [hasGenerated]);

  // The server keeps the article it was given, so the pasted text is folded away once it has arrived.
  useEffect(() => {
    if (article) setPaste(false);
  }, [article]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setHint(null);
    const request: GenerateRequest = {};
    const link = url.trim();
    if (paste && text.trim()) {
      request.text = text;
      if (title.trim()) request.title = title.trim();
      if (link) request.url = link;
    } else if (link) {
      request.url = link;
    } else if (!article) {
      setHint(paste ? 'Hãy dán nội dung bài viết vào ô bên dưới.' : 'Hãy nhập link bài viết.');
      return;
    }
    if (hasGenerated) request.keepText = keepText;
    request.keepPalette = keepPalette;
    onGenerate(request);
  };

  return (
    <form className="ai-panel" onSubmit={submit}>
      <p className="panel-intro">Dán link bài viết, AI sẽ đọc nội dung rồi viết tiêu đề, chọn category và vẽ hình minh họa theo đúng style.</p>
      {!aiConfigured && <AiUnavailable />}

      <Field label="Link bài viết">
        <div className="input-icon">
          <LinkIcon size={15} />
          <input className="input" type="text" inputMode="url" placeholder="https://yaycommerce.com/…" value={url} onChange={(e) => setUrl(e.target.value)} disabled={running} />
        </div>
      </Field>

      <button type="button" className="link-btn" onClick={() => setPaste(!paste)}>
        <ClipboardPaste size={14} />
        {paste ? 'Dùng link thay vì dán nội dung' : 'Không đọc được link? Dán nội dung bài viết'}
      </button>
      {paste && (
        <div className="paste-box">
          <Field label="Tiêu đề bài viết (không bắt buộc)">
            <input className="input" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} disabled={running} />
          </Field>
          <Field label="Nội dung bài viết">
            <textarea className="input" rows={7} value={text} onChange={(e) => setText(e.target.value)} disabled={running} placeholder="Dán toàn bộ bài viết vào đây…" />
          </Field>
        </div>
      )}

      <div className="options">
        {hasGenerated && (
          <label className="check">
            <input type="checkbox" checked={keepText} onChange={(e) => setKeepText(e.target.checked)} disabled={running} />
            <span>Giữ tiêu đề và badge hiện tại</span>
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={keepPalette} onChange={(e) => setKeepPalette(e.target.checked)} disabled={running} />
          <span>Giữ màu nền hiện tại</span>
        </label>
        {!keepPalette && <span className="field-hint">AI tự chọn màu nền theo nội dung bài viết, ví dụ màu thương hiệu của sản phẩm được nhắc tới.</span>}
      </div>

      {hint && <ErrorNote>{hint}</ErrorNote>}
      {error && <ErrorNote>{error}</ErrorNote>}

      {running ? (
        <div className="run-row">
          <div className="run-status">
            <Spinner />
            <span>{status}</span>
          </div>
          <Button size="sm" icon={<Square size={13} />} onClick={onCancel}>
            Dừng
          </Button>
        </div>
      ) : (
        <Button type="submit" variant="primary" icon={hasGenerated ? <RefreshCw size={16} /> : <Sparkles size={16} />} disabled={!aiConfigured} className="btn-block">
          {hasGenerated ? 'Tạo mẫu khác' : 'Tạo banner'}
        </Button>
      )}
      {!running && hasGenerated && <p className="field-hint">Mỗi lần tạo là một mẫu mới với ý tưởng và màu khác; các mẫu cũ vẫn còn ở dải “Các mẫu” bên dưới banner.</p>}

      {article && (
        <div className="article-card">
          <span className="eyebrow">Bài viết đã đọc</span>
          <strong>{article.title}</strong>
          {article.excerpt && <p>{article.excerpt}</p>}
          {article.url && (
            <a href={article.url} target="_blank" rel="noreferrer noopener">
              {article.url}
            </a>
          )}
        </div>
      )}
      {concept && (
        <div className="article-card">
          <span className="eyebrow">Ý tưởng hình minh họa của mẫu này</span>
          <p>{concept}</p>
        </div>
      )}
      {hasGenerated && !running && (
        <button type="button" className="handoff" onClick={onOpenChat}>
          <span>
            <strong>Muốn chỉnh chi tiết hơn?</strong>
            Chuyển mẫu đang mở sang chế độ chat để trao đổi với AI.
          </span>
          <ArrowRight size={18} />
        </button>
      )}
    </form>
  );
}

/** Body of POST /api/banners/:id/artworks. */
export interface ArtworkRequest {
  providers: ProviderId[];
  note?: string;
}

interface ArtworkPanelProps {
  providers: ArtProviderDto[];
  artworks: ArtworkDto[];
  /** Colour the previews are shown on: the banner's background. */
  background: string;
  /** Progress per provider while a request runs; null when idle. */
  progress: Partial<Record<ProviderId, string>> | null;
  /** What went wrong per provider in the last request. */
  failures: Array<{ provider: ProviderId; message: string }>;
  error: string | null;
  placing: number | null;
  onGenerate(request: ArtworkRequest): void;
  onCancel(): void;
  onPlace(artwork: ArtworkDto): void;
  onDelete(artwork: ArtworkDto): void;
}

/** Several AI models each draw an illustration; the user places the one they like best. */
export function ArtworkPanel({ providers, artworks, background, progress, failures, error, placing, onGenerate, onCancel, onPlace, onDelete }: ArtworkPanelProps) {
  const available = providers.filter((p) => p.configured);
  const [chosen, setChosen] = useState<ProviderId[]>(available.map((p) => p.id));
  const [note, setNote] = useState('');
  const running = progress !== null;
  const label = (id: ProviderId) => providers.find((p) => p.id === id)?.label ?? id;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (chosen.length === 0) return;
    onGenerate({ providers: chosen, ...(note.trim() ? { note: note.trim() } : {}) });
  };

  return (
    <form className="ai-panel" onSubmit={submit}>
      <p className="panel-intro">Cho nhiều model AI cùng vẽ hình minh họa cho banner đang mở, rồi chọn hình bạn thích nhất để chèn vào.</p>
      {available.length === 0 && (
        <div className="note note-warn">
          <strong>Chưa có model nào sẵn sàng.</strong>
          <span>Quản trị viên nhập khóa API trong mục “Cài đặt AI”.</span>
        </div>
      )}

      <div className="options">
        {providers.map((p) => (
          <label key={p.id} className={cx('check', !p.configured && 'is-off')}>
            <input
              type="checkbox"
              checked={chosen.includes(p.id)}
              disabled={!p.configured || running}
              onChange={(e) => setChosen(e.target.checked ? [...chosen, p.id] : chosen.filter((id) => id !== p.id))}
            />
            <span>
              {p.label}
              <small>{!p.configured ? 'chưa có khóa API' : p.kind === 'svg' ? 'hình vector, đổi màu được từng mảng' : 'hình dạng ảnh'}</small>
            </span>
          </label>
        ))}
      </div>

      <Field label="Yêu cầu cho hình minh họa (không bắt buộc)">
        <textarea className="input" rows={2} maxLength={500} value={note} disabled={running} placeholder="Ví dụ: giỏ hàng, hộp quà và mã giảm giá" onChange={(e) => setNote(e.target.value)} />
      </Field>

      {error && <ErrorNote>{error}</ErrorNote>}
      {!running && failures.map((f) => <ErrorNote key={f.provider}>{`${label(f.provider)}: ${f.message}`}</ErrorNote>)}

      {running ? (
        <div className="run-list">
          {Object.entries(progress).map(([id, status]) => (
            <div key={id} className="run-status">
              {status === 'done' || status === 'failed' ? <span className="run-dot" /> : <Spinner size={14} />}
              <span>
                {label(id as ProviderId)}: {status === 'done' ? 'xong' : status === 'failed' ? 'không tạo được' : status}
              </span>
            </div>
          ))}
          <Button size="sm" icon={<Square size={13} />} onClick={onCancel}>
            Dừng
          </Button>
        </div>
      ) : (
        <Button type="submit" variant="primary" icon={<Images size={16} />} disabled={chosen.length === 0} className="btn-block">
          {artworks.length ? 'Tạo thêm hình' : 'Tạo hình minh họa'}
        </Button>
      )}
      {!running && <p className="field-hint">Mỗi model được chọn tạo một hình và tính một lượt dùng AI.</p>}

      {artworks.length > 0 && (
        <>
          <span className="eyebrow">Các hình đã tạo ({artworks.length}) — bấm vào hình để chèn vào banner</span>
          <div className="art-grid">
            {artworks.map((a) => (
              <div key={a.id} className="art-tile">
                <button type="button" className="art-thumb" style={{ background }} title={a.concept ?? undefined} disabled={placing !== null} onClick={() => onPlace(a)}>
                  <img src={a.previewUrl} alt={a.concept ?? `Hình của ${a.providerLabel}`} loading="lazy" />
                  {placing === a.id && <Spinner size={18} />}
                </button>
                <div className="art-meta">
                  <span title={a.model ?? undefined}>{a.providerLabel}</span>
                  <IconButton label="Xóa hình này" className="is-danger" onClick={() => onDelete(a)}>
                    <Trash2 size={13} />
                  </IconButton>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </form>
  );
}

export interface PendingChat {
  user: string;
  reply: string;
  status: string;
}

interface ChatPanelProps {
  messages: ChatMessageDto[];
  /** The exchange that is in progress. */
  pending: PendingChat | null;
  error: string | null;
  aiConfigured: boolean;
  /** Text to put back into the box (a message that could not be sent). */
  draft: string;
  onDraft(text: string): void;
  onSend(text: string): void;
  onCancel(): void;
  onClear(): void;
}

const SUGGESTIONS = [
  'Đổi màu nền sang tông tím, giữ badge dễ đọc',
  'Rút gọn tiêu đề còn 2 dòng',
  'Vẽ lại hình minh họa theo ý tưởng khác',
  'Thêm logo Woo cạnh hình minh họa',
];

export function ChatPanel({ messages, pending, error, aiConfigured, draft, onDraft, onSend, onCancel, onClear }: ChatPanelProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const running = pending !== null;

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, pending?.reply, pending?.status, error]);

  const send = () => {
    const text = draft.trim();
    if (!text || running || !aiConfigured) return;
    onSend(text);
  };

  return (
    <div className="chat-panel">
      <div className="chat-list" ref={listRef}>
        {messages.length === 0 && !pending && (
          <div className="chat-empty">
            <Bot size={26} />
            <p>Nói cho AI biết bạn muốn đổi gì trên banner đang mở: chữ, màu, vị trí hay vẽ lại hình minh họa. AI nhìn thấy banner hiện tại và sửa trực tiếp trên đó.</p>
            <div className="chips">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="chip" onClick={() => onDraft(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={cx('bubble', m.role === 'user' ? 'bubble-user' : 'bubble-ai')}>
            <p>{m.content}</p>
            {m.actions.length > 0 && (
              <div className="bubble-actions">
                {m.actions.map((a) => (
                  <span key={a}>{a}</span>
                ))}
              </div>
            )}
          </div>
        ))}
        {pending && (
          <>
            <div className="bubble bubble-user">
              <p>{pending.user}</p>
            </div>
            <div className="bubble bubble-ai">
              {pending.reply && <p>{pending.reply}</p>}
              <div className="run-status">
                <Spinner size={14} />
                <span>{pending.status}</span>
              </div>
            </div>
          </>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>

      {!aiConfigured && <AiUnavailable />}
      <div className="chat-box">
        <textarea
          className="input"
          rows={3}
          placeholder="Nhập yêu cầu cho AI…"
          value={draft}
          disabled={!aiConfigured}
          onChange={(e) => onDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div className="chat-box-row">
          <span className="field-hint">Enter để gửi, Shift+Enter để xuống dòng</span>
          {messages.length > 0 && !running && (
            <IconButton label="Xóa hội thoại" onClick={onClear}>
              <Eraser size={15} />
            </IconButton>
          )}
          {running ? (
            <Button size="sm" icon={<Square size={13} />} onClick={onCancel}>
              Dừng
            </Button>
          ) : (
            <Button size="sm" variant="primary" icon={<Send size={14} />} disabled={!aiConfigured || !draft.trim()} onClick={send}>
              Gửi
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
