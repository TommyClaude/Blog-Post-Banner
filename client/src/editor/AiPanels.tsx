// The two AI modes of the editor: "auto" (article link in, banner out) and
// "manual" (a conversation in which the AI edits the banner).
import { ArrowRight, Bot, ClipboardPaste, Eraser, ImagePlus, Link as LinkIcon, RefreshCw, Send, Sparkles, Square, ThumbsUp, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { modelName, type ArticleDto, type ArtProviderDto, type ChatMessageDto, type ProviderId } from '../../../shared/api';
import { Button, cx, ErrorNote, Field, IconButton, Spinner, Tip } from '../components/ui';
import { t } from '../i18n';

/** Body of POST /api/banners/:id/generate. */
export interface GenerateRequest {
  url?: string;
  text?: string;
  title?: string;
  keepText?: boolean;
  /** Extra variants: an image model's picture, or a complete design by Claude's comparison model. */
  pictures?: Array<{ provider: ProviderId; model: string }>;
}

export function AiUnavailable() {
  return (
    <div className="note note-warn">
      <strong>{t('Tính năng AI chưa được bật.')}</strong>
      <span>{t('Quản trị viên cần nhập API key của Anthropic trong mục “Cài đặt AI”. Trong lúc đó bạn vẫn chỉnh sửa banner bằng tay được.')}</span>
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
  /** AI-designed variants are there and none has a vote yet: a line asks for one. */
  askVotes: boolean;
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
  /** Opens the chat; absent when an administrator switched chat off. */
  onOpenChat?: () => void;
}

export function AutoPanel({ sourceUrl, article, concept, hasGenerated, askVotes, aiConfigured, providers, running, status, error, notices, onGenerate, onCancel, onOpenChat }: AutoPanelProps) {
  const [url, setUrl] = useState(sourceUrl ?? '');
  const [paste, setPaste] = useState(false);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  // Every extra variant that can be made: image models, and the second model of any provider set up for comparison.
  const extraOptions = providers.filter((p) => p.configured && (p.kind === 'image' || p.compare));
  const optionKey = (p: ArtProviderDto) => `${p.id}:${p.model}`;
  // The model is named when it tells two options of one provider apart, or Claude's second model from the first.
  const optionLabel = (p: ArtProviderDto) =>
    p.compare || extraOptions.filter((o) => o.id === p.id).length > 1 ? `${p.label} · ${modelName(p.model)}` : p.label;
  const [chosen, setChosen] = useState<string[]>(extraOptions.map(optionKey));
  const [hint, setHint] = useState<string | null>(null);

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
      setHint(paste ? t('Hãy dán nội dung bài viết vào ô bên dưới.') : t('Hãy nhập link bài viết.'));
      return;
    }
    // Another variant of the same article keeps the wording (the user may have edited it); a new article gets new wording.
    if (hasGenerated && !request.text && (!link || link === (sourceUrl ?? ''))) request.keepText = true;
    const pictures = extraOptions.filter((p) => chosen.includes(optionKey(p))).map((p) => ({ provider: p.id, model: p.model }));
    if (pictures.length) request.pictures = pictures;
    onGenerate(request);
  };

  return (
    <form className="ai-panel" onSubmit={submit}>
      <p className="panel-intro">{t('Dán link bài viết để AI tạo banner theo style.')}</p>
      {!aiConfigured && <AiUnavailable />}

      <Field label={t('Link bài viết')}>
        <div className="input-icon">
          <LinkIcon size={15} />
          <input className="input" type="text" inputMode="url" placeholder="https://yaycommerce.com/…" value={url} onChange={(e) => setUrl(e.target.value)} disabled={running} />
        </div>
      </Field>

      <button type="button" className="link-btn" onClick={() => setPaste(!paste)}>
        <ClipboardPaste size={14} />
        {paste ? t('Dùng link thay vì dán nội dung') : t('Không đọc được link? Dán nội dung bài viết')}
      </button>
      {paste && (
        <div className="paste-box">
          <Field label={t('Tiêu đề bài viết (không bắt buộc)')}>
            <input className="input" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} disabled={running} />
          </Field>
          <Field label={t('Nội dung bài viết')}>
            <textarea className="input" rows={7} value={text} onChange={(e) => setText(e.target.value)} disabled={running} placeholder={t('Dán toàn bộ bài viết vào đây…')} />
          </Field>
        </div>
      )}

      <div className="options">
        {extraOptions.length > 0 && (
          <>
            <span className="field-label">
              {t('Tạo thêm mẫu bằng')}
              <Tip text={t('Claude luôn tạo một mẫu. Mỗi lựa chọn được tích tạo thêm một mẫu: model vẽ ảnh dùng cùng tiêu đề, hình của nó và một màu nền khác; model thứ 2 của Claude tự làm cả một thiết kế để bạn so sánh.')} />
            </span>
            {extraOptions.map((p) => {
              const key = optionKey(p);
              return (
                <label key={key} className="check" title={p.model}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(key)}
                    disabled={running}
                    onChange={(e) => setChosen(e.target.checked ? [...chosen, key] : chosen.filter((k) => k !== key))}
                  />
                  <span>{optionLabel(p)}</span>
                </label>
              );
            })}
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
            <Elapsed />
          </div>
          <Button size="sm" icon={<Square size={13} />} onClick={onCancel}>
            {t('Dừng')}
          </Button>
        </div>
      ) : (
        <Button
          type="submit"
          variant="primary"
          icon={hasGenerated ? <RefreshCw size={16} /> : <Sparkles size={16} />}
          disabled={!aiConfigured}
          className="btn-block"
          title={hasGenerated ? t('Thêm mẫu mới với ý tưởng và màu nền khác; các mẫu cũ vẫn được giữ') : undefined}
        >
          {hasGenerated ? t('Tạo mẫu khác') : t('Tạo banner')}
        </Button>
      )}
      {concept && (
        <div className="article-card">
          <span className="eyebrow">{t('Ý tưởng hình minh họa của mẫu này')}</span>
          <p>{concept}</p>
        </div>
      )}
      {askVotes && !running && (
        <p className="vote-ask">
          <ThumbsUp size={14} />
          {t('Mẫu nào đẹp? Bấm 👍 hoặc 👎 trên ảnh mẫu bên dưới để quản trị viên biết AI nào thiết kế tốt hơn.')}
        </p>
      )}
      {hasGenerated && !running && onOpenChat && (
        <button type="button" className="handoff" onClick={onOpenChat}>
          <strong>{t('Chỉnh chi tiết hơn bằng chat với AI')}</strong>
          <ArrowRight size={18} />
        </button>
      )}
    </form>
  );
}

/** Time since it appeared ("0:42"), so a long AI run visibly keeps going. */
function Elapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span className="run-elapsed" title={t('Thời gian đã chạy')}>
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
    </span>
  );
}

/** Reference images one chat message can carry (the server allows the same number). */
export const MAX_ATTACHMENTS = 4;

/** An image uploaded for the next chat message. */
export interface ChatAttachment {
  id: string;
  url: string;
  name: string;
}

/** Images shown in a chat bubble; each opens full size in a new tab. */
function BubbleImages({ urls }: { urls: string[] }) {
  return (
    <div className="bubble-images">
      {urls.map((url) => (
        <a key={url} href={url} target="_blank" rel="noreferrer noopener">
          <img src={url} alt={t('Hình tham khảo')} loading="lazy" />
        </a>
      ))}
    </div>
  );
}

export interface PendingChat {
  user: string;
  /** URLs of the images sent with the message. */
  images: string[];
  reply: string;
  status: string;
}

interface ChatPanelProps {
  messages: ChatMessageDto[];
  /** The exchange that is in progress. */
  pending: PendingChat | null;
  error: string | null;
  /** Images waiting to go with the next message. */
  attachments: ChatAttachment[];
  uploading: boolean;
  onAttach(files: File[]): void;
  onRemoveAttachment(id: string): void;
  aiConfigured: boolean;
  /** Text to put back into the box (a message that could not be sent). */
  draft: string;
  onDraft(text: string): void;
  onSend(text: string): void;
  onCancel(): void;
  onClear(): void;
}

// Vietnamese keys; translated where they are shown and when one is put into the box.
const SUGGESTIONS = [
  'Đổi màu nền sang tông tím, giữ badge dễ đọc',
  'Rút gọn tiêu đề còn 2 dòng',
  'Vẽ lại hình minh họa theo ý tưởng khác',
  'Thêm logo Woo cạnh hình minh họa',
];

/**
 * An action label stored with a chat message, in the interface language. Some are
 * fixed ('Đổi màu'), others name an element or a picture ('Sửa Tiêu đề', 'Thêm Woo (chữ tím)').
 */
function actionLabel(action: string): string {
  const whole = t(action);
  if (whole !== action) return whole;
  const m = /^(Sửa|Thêm|Xóa) (.+)$/.exec(action);
  if (!m) return action;
  const name = t(m[2]);
  if (m[1] === 'Sửa') return t('Sửa {name}', { name });
  if (m[1] === 'Thêm') return t('Thêm {name}', { name });
  return t('Xóa {name}', { name });
}

export function ChatPanel({ messages, pending, error, attachments, uploading, onAttach, onRemoveAttachment, aiConfigured, draft, onDraft, onSend, onCancel, onClear }: ChatPanelProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const imagesIn = (list: FileList | null | undefined) => [...(list ?? [])].filter((f) => f.type.startsWith('image/'));
  const running = pending !== null;

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, pending?.reply, pending?.status, error]);

  const send = () => {
    const text = draft.trim();
    if ((!text && attachments.length === 0) || running || uploading || !aiConfigured) return;
    onSend(text);
  };

  return (
    <div className="chat-panel">
      <div className="chat-list" ref={listRef}>
        {messages.length === 0 && !pending && (
          <div className="chat-empty">
            <Bot size={26} />
            <p>{t('Nói cho AI biết bạn muốn đổi gì trên banner đang mở.')}</p>
            <div className="chips">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="chip" onClick={() => onDraft(t(s))}>
                  {t(s)}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={cx('bubble', m.role === 'user' ? 'bubble-user' : 'bubble-ai')}>
            {m.images.length > 0 && <BubbleImages urls={m.images} />}
            {/* The server's own short replies are fixed texts that have a translation; the AI's own words do not. */}
            {m.content && <p>{m.role === 'assistant' ? t(m.content) : m.content}</p>}
            {m.actions.length > 0 && (
              <div className="bubble-actions">
                {m.actions.map((a) => (
                  <span key={a}>{actionLabel(a)}</span>
                ))}
              </div>
            )}
          </div>
        ))}
        {pending && (
          <>
            <div className="bubble bubble-user">
              {pending.images.length > 0 && <BubbleImages urls={pending.images} />}
              {pending.user && <p>{pending.user}</p>}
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
      <div
        className={cx('chat-box', dragging && 'is-dragging')}
        onDragOver={(e) => {
          if (!aiConfigured || ![...e.dataTransfer.items].some((i) => i.kind === 'file')) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          setDragging(false);
          const files = imagesIn(e.dataTransfer.files);
          if (!files.length || !aiConfigured) return;
          e.preventDefault();
          onAttach(files);
        }}
      >
        {(attachments.length > 0 || uploading) && (
          <div className="chat-attachments">
            {attachments.map((a) => (
              <div key={a.id} className="chat-attachment">
                <img src={a.url} alt={a.name} />
                <button type="button" aria-label={t('Bỏ hình này')} title={t('Bỏ hình này')} onClick={() => onRemoveAttachment(a.id)} disabled={running}>
                  <X size={12} />
                </button>
              </div>
            ))}
            {uploading && (
              <div className="chat-attachment is-loading">
                <Spinner size={16} />
              </div>
            )}
          </div>
        )}
        <textarea
          onPaste={(e) => {
            const files = imagesIn(e.clipboardData?.files);
            if (!files.length || !aiConfigured) return;
            e.preventDefault();
            onAttach(files);
          }}
          className="input"
          rows={3}
          placeholder={t('Nhập yêu cầu cho AI, có thể dán hoặc kéo hình vào đây…')}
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
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            multiple
            hidden
            onChange={(e) => {
              const files = imagesIn(e.target.files);
              e.target.value = '';
              if (files.length) onAttach(files);
            }}
          />
          <IconButton label={t('Đính kèm hình để AI tham khảo')} disabled={!aiConfigured || running || attachments.length >= MAX_ATTACHMENTS} onClick={() => fileRef.current?.click()}>
            <ImagePlus size={16} />
          </IconButton>
          <span className="field-hint">{t('Enter để gửi, Shift+Enter để xuống dòng')}</span>
          {messages.length > 0 && !running && (
            <IconButton label={t('Xóa hội thoại')} onClick={onClear}>
              <Eraser size={15} />
            </IconButton>
          )}
          {running ? (
            <Button size="sm" icon={<Square size={13} />} onClick={onCancel}>
              {t('Dừng')}
            </Button>
          ) : (
            <Button size="sm" variant="primary" icon={<Send size={14} />} disabled={!aiConfigured || uploading || (!draft.trim() && attachments.length === 0)} onClick={send}>
              {t('Gửi')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
