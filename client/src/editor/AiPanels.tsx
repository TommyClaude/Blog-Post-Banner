// The two AI modes of the editor: "auto" (article link in, banner out) and
// "manual" (a conversation in which the AI edits the banner).
import { ArrowRight, Bot, ClipboardPaste, Eraser, Link as LinkIcon, RefreshCw, Send, Sparkles, Square } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ArticleDto, ArtProviderDto, ChatMessageDto, ProviderId } from '../../../shared/api';
import { Button, cx, ErrorNote, Field, IconButton, Spinner, Tip } from '../components/ui';
import { t } from '../i18n';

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
  const imageModels = providers.filter((p) => p.kind === 'image' && p.configured);
  const [pictures, setPictures] = useState<ProviderId[]>(imageModels.map((p) => p.id));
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
        {imageModels.length > 0 && (
          <>
            <span className="field-label">
              {t('Tạo thêm mẫu với hình của')}
              <Tip text={t('Claude luôn tạo một mẫu với hình vector. Mỗi model được chọn tạo thêm một mẫu: cùng tiêu đề, hình của model đó và một màu nền khác hợp nội dung.')} />
            </span>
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
      {hasGenerated && !running && (
        <button type="button" className="handoff" onClick={onOpenChat}>
          <strong>{t('Chỉnh chi tiết hơn bằng chat với AI')}</strong>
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
            <p>{m.content}</p>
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
          placeholder={t('Nhập yêu cầu cho AI…')}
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
            <Button size="sm" variant="primary" icon={<Send size={14} />} disabled={!aiConfigured || !draft.trim()} onClick={send}>
              {t('Gửi')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
