// The two AI modes of the editor: "auto" (article link in, banner out) and
// "manual" (a conversation in which the AI edits the banner).
import { ArrowRight, Bot, ClipboardPaste, Eraser, Link as LinkIcon, RefreshCw, Send, Sparkles, Square } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ArticleDto, ArtProviderDto, ChatMessageDto, ProviderId } from '../../../shared/api';
import { Button, cx, ErrorNote, Field, IconButton, Spinner } from '../components/ui';

/** Body of POST /api/banners/:id/generate. */
export interface GenerateRequest {
  url?: string;
  text?: string;
  title?: string;
  keepText?: boolean;
  /** Image models that each add one more variant with their own picture. */
  pictures?: ProviderId[];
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
  /** Providers that can draw; the image models among them are offered as extra variants. */
  providers: ArtProviderDto[];
  running: boolean;
  status: string;
  error: string | null;
  /** Problems that did not stop the last run. */
  notices: string[];
  onGenerate(request: GenerateRequest): void;
  onCancel(): void;
  onOpenChat(): void;
}

export function AutoPanel({ sourceUrl, article, concept, hasGenerated, aiConfigured, providers, running, status, error, notices, onGenerate, onCancel, onOpenChat }: AutoPanelProps) {
  const [url, setUrl] = useState(sourceUrl ?? '');
  const [paste, setPaste] = useState(false);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [keepText, setKeepText] = useState(hasGenerated);
  const imageModels = providers.filter((p) => p.kind === 'image' && p.configured);
  const [pictures, setPictures] = useState<ProviderId[]>(imageModels.map((p) => p.id));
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
    if (pictures.length) request.pictures = pictures;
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
        {imageModels.length > 0 && (
          <>
            <span className="field-label">Tạo thêm mẫu với hình của</span>
            {imageModels.map((p) => (
              <label key={p.id} className="check">
                <input
                  type="checkbox"
                  checked={pictures.includes(p.id)}
                  disabled={running}
                  onChange={(e) => setPictures(e.target.checked ? [...pictures, p.id] : pictures.filter((id) => id !== p.id))}
                />
                <span>{p.label}</span>
              </label>
            ))}
            <span className="field-hint">Claude luôn tạo một mẫu với hình vector. Mỗi model được chọn thêm một mẫu nữa: cùng tiêu đề, hình do model đó vẽ và một màu nền khác hợp với nội dung.</span>
          </>
        )}
      </div>

      {hint && <ErrorNote>{hint}</ErrorNote>}
      {error && <ErrorNote>{error}</ErrorNote>}
      {!running && notices.map((notice) => <ErrorNote key={notice}>{notice}</ErrorNote>)}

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
      {!running && hasGenerated && <p className="field-hint">Mỗi lần tạo là mẫu mới với ý tưởng và màu nền khác, do AI chọn theo nội dung bài viết; các mẫu cũ vẫn còn ở dải “Các mẫu” bên dưới banner.</p>}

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
