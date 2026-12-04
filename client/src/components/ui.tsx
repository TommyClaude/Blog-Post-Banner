// Small building blocks used across the pages: buttons, form fields, dialogs, toasts.
import { ChevronLeft, ChevronRight, Info, LoaderCircle, Moon, Sun, X } from 'lucide-react';
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { create } from 'zustand';
import { normalizeHex } from '../../../shared/doc';
import { locale, t, useLang } from '../i18n';
import { useTheme } from '../theme';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <LoaderCircle className="spin" size={size} aria-hidden />;
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'default' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  busy?: boolean;
  icon?: ReactNode;
}

export function Button({ variant = 'default', size = 'md', busy, icon, children, className, disabled, type, ...rest }: ButtonProps) {
  return (
    <button type={type ?? 'button'} className={cx('btn', `btn-${variant}`, size === 'sm' && 'btn-sm', className)} disabled={disabled || busy} {...rest}>
      {busy ? <Spinner size={15} /> : icon}
      {children !== undefined && <span>{children}</span>}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  active?: boolean;
}

/** A button that shows only an icon; `label` is its tooltip and accessible name. */
export function IconButton({ label, active, className, children, type, ...rest }: IconButtonProps) {
  return (
    <button type={type ?? 'button'} className={cx('icon-btn', active && 'is-active', className)} title={label} aria-label={label} {...rest}>
      {children}
    </button>
  );
}

const TIP_WIDTH = 248;

/** A small "i" that shows an explanation on hover or keyboard focus. */
export function Tip({ text }: { text: string }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    // The bubble is positioned against the window, so a scrolling panel cannot clip it; it is kept inside the window.
    setAt({ left: Math.max(8, Math.min(r.left - 10, window.innerWidth - TIP_WIDTH - 8)), top: r.bottom + 6 });
  };
  return (
    <span
      className="tip"
      tabIndex={0}
      role="note"
      aria-label={text}
      onMouseEnter={(e) => show(e.currentTarget)}
      onFocus={(e) => show(e.currentTarget)}
      onMouseLeave={() => setAt(null)}
      onBlur={() => setAt(null)}
    >
      <Info size={13} />
      {at && (
        <span className="tip-bubble" style={{ left: at.left, top: at.top, maxWidth: TIP_WIDTH }}>
          {text}
        </span>
      )}
    </span>
  );
}

/** Switches the interface between Vietnamese and English. */
export function LangToggle() {
  const lang = useLang((s) => s.lang);
  const setLang = useLang((s) => s.setLang);
  const next = lang === 'vi' ? 'en' : 'vi';
  return (
    <button type="button" className="lang-toggle" onClick={() => setLang(next)} title={next === 'en' ? 'Switch to English' : 'Chuyển sang tiếng Việt'} aria-label={next === 'en' ? 'Switch to English' : 'Chuyển sang tiếng Việt'}>
      {next === 'en' ? 'EN' : 'VI'}
    </button>
  );
}

/** Switches between the light and the dark theme. */
export function ThemeToggle() {
  const theme = useTheme((s) => s.theme);
  const toggle = useTheme((s) => s.toggle);
  return (
    <IconButton label={theme === 'dark' ? t('Chuyển sang giao diện sáng') : t('Chuyển sang giao diện tối')} className="theme-toggle" onClick={toggle}>
      {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
    </IconButton>
  );
}

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx('field', className)}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

const roundTo = (n: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

interface NumberInputProps {
  value: number;
  onChange(value: number): void;
  min?: number;
  max?: number;
  step?: number;
  /** Decimals shown. */
  digits?: number;
  disabled?: boolean;
  'aria-label'?: string;
}

/**
 * Number field that applies valid values while typing, so the canvas follows
 * along. Arrow keys step the value (Shift = 10 steps).
 */
export function NumberInput({ value, onChange, min = -Infinity, max = Infinity, step = 1, digits = 2, disabled, ...rest }: NumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const parseNumber = (text: string) => (text.trim() === '' ? NaN : Number(text.replace(',', '.')));
  return (
    <input
      className="input input-num"
      inputMode="decimal"
      disabled={disabled}
      value={draft ?? String(roundTo(value, digits))}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = parseNumber(e.target.value);
        if (Number.isFinite(n) && n >= min && n <= max) onChange(n);
      }}
      onBlur={() => {
        const n = draft === null ? NaN : parseNumber(draft);
        if (Number.isFinite(n)) onChange(clamp(n));
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const delta = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
          onChange(clamp(roundTo(value + delta, 4)));
          setDraft(null);
        }
      }}
      {...rest}
    />
  );
}

interface ColorInputProps {
  value: string;
  onChange(value: string): void;
  /** Quick picks shown under the field. */
  swatches?: string[];
  'aria-label'?: string;
}

export function ColorInput({ value, onChange, swatches, ...rest }: ColorInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div className="color-input">
      <div className="color-row">
        <span className="color-well" style={{ background: value }}>
          <input type="color" value={value.slice(0, 7)} onChange={(e) => onChange(e.target.value)} aria-label={rest['aria-label'] ?? t('Chọn màu')} />
        </span>
        <input
          className="input"
          spellCheck={false}
          value={draft ?? value}
          onChange={(e) => {
            setDraft(e.target.value);
            const hex = normalizeHex(e.target.value);
            if (hex) onChange(hex);
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
      </div>
      {swatches && swatches.length > 0 && (
        <div className="swatches">
          {swatches.map((c) => (
            <button key={c} type="button" className={cx('swatch', c.toLowerCase() === value.toLowerCase() && 'is-active')} style={{ background: c }} title={c} aria-label={t('Màu {color}', { color: c })} onClick={() => onChange(c)} />
          ))}
        </div>
      )}
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange(value: T): void; options: Array<{ value: T; label: ReactNode; title?: string }> }) {
  return (
    <div className="segmented" role="radiogroup">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} title={o.title} className={cx(o.value === value && 'is-active')} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Page numbers to show: the first, the last, and the pages around the current one, with gaps as null. */
function pageList(page: number, pages: number): Array<number | null> {
  const out: Array<number | null> = [];
  for (let n = 1; n <= pages; n++) {
    if (n === 1 || n === pages || Math.abs(n - page) <= 1) out.push(n);
    else if (out.at(-1) !== null) out.push(null);
  }
  return out;
}

export function Pagination({ page, pages, onChange }: { page: number; pages: number; onChange(page: number): void }) {
  if (pages <= 1) return null;
  return (
    <nav className="pagination" aria-label={t('Phân trang')}>
      <IconButton label={t('Trang trước')} disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft size={16} />
      </IconButton>
      {pageList(page, pages).map((n, i) =>
        n === null ? (
          <span key={`gap${i}`} className="pagination-gap">…</span>
        ) : (
          <button key={n} type="button" className={cx('pagination-page', n === page && 'is-active')} aria-current={n === page ? 'page' : undefined} onClick={() => onChange(n)}>
            {n}
          </button>
        ),
      )}
      <IconButton label={t('Trang sau')} disabled={page >= pages} onClick={() => onChange(page + 1)}>
        <ChevronRight size={16} />
      </IconButton>
    </nav>
  );
}

/** The quiet credit line under the pages and the sign-in form. */
export function Credit() {
  return (
    <p className="credit">
      <span>
        Vibe coded by <strong>someone</strong> from YayCommerce
      </span>
      <span className="credit-sep" aria-hidden="true">
        —
      </span>
      <span>no designers were harmed in the making of these banners.</span>
    </p>
  );
}

export function Modal({ title, onClose, children, footer, width = 480 }: { title: string; onClose(): void; children: ReactNode; footer?: ReactNode; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    // Focus the first field so the dialog can be used from the keyboard right away.
    ref.current?.querySelector<HTMLElement>('input, textarea, select, button.btn-primary')?.focus();
    return () => window.removeEventListener('keydown', onKey, true);
    // Runs once: the dialog is mounted for as long as it is open.
  }, []);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} style={{ width }} ref={ref}>
        <div className="modal-head">
          <h2>{title}</h2>
          <IconButton label={t('Đóng')} onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Confirmation dialog and toasts, usable from anywhere without wiring props.

interface ConfirmRequest {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  danger: boolean;
  resolve(ok: boolean): void;
}

interface Toast {
  id: number;
  kind: 'ok' | 'error';
  text: string;
}

interface FeedbackState {
  confirm: ConfirmRequest | null;
  toasts: Toast[];
}

const useFeedback = create<FeedbackState>(() => ({ confirm: null, toasts: [] }));
let toastId = 0;

export function confirmDialog(options: { title: string; message: ReactNode; confirmLabel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    useFeedback.setState({
      confirm: { title: options.title, message: options.message, confirmLabel: options.confirmLabel ?? t('Đồng ý'), danger: options.danger ?? false, resolve },
    });
  });
}

export function toast(text: string, kind: Toast['kind'] = 'ok'): void {
  const id = ++toastId;
  useFeedback.setState((s) => ({ toasts: [...s.toasts, { id, kind, text }] }));
  setTimeout(() => useFeedback.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? 6000 : 3000);
}

/** Mounted once at the root; renders the pending confirmation and the toasts. */
export function FeedbackHost() {
  const { confirm, toasts } = useFeedback();
  const answer = (ok: boolean) => {
    confirm?.resolve(ok);
    useFeedback.setState({ confirm: null });
  };
  return (
    <>
      {confirm && (
        <Modal
          title={confirm.title}
          onClose={() => answer(false)}
          width={420}
          footer={
            <>
              <Button onClick={() => answer(false)}>{t('Hủy')}</Button>
              <Button variant={confirm.danger ? 'danger' : 'primary'} onClick={() => answer(true)}>
                {confirm.confirmLabel}
              </Button>
            </>
          }
        >
          <div className="confirm-text">{confirm.message}</div>
        </Modal>
      )}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={cx('toast', t.kind === 'error' && 'toast-error')}>
            {t.text}
          </div>
        ))}
      </div>
    </>
  );
}

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <h3>{title}</h3>
      {children}
    </div>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <div className="note note-error" role="alert">
      {children}
    </div>
  );
}


/** "03/12/2026 15:40" for an ISO timestamp, or a dash when there is none. */
/** How long ago a moment was, in words ("2 giờ trước", "2 hours ago"); a date for anything older than a month. */
export function formatAgo(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const seconds = (d.getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto', style: 'short' });
  // Under a minute reads as "now"; then minutes, hours and days.
  if (Math.abs(seconds) < 60) return rtf.format(0, 'second');
  const steps: Array<[Intl.RelativeTimeFormatUnit, number, number]> = [['minute', 60, 60], ['hour', 3600, 24], ['day', 86400, 30]];
  for (const [unit, size, limit] of steps) {
    const value = Math.round(seconds / size);
    if (Math.abs(value) < limit) return rtf.format(value, unit);
  }
  return new Intl.DateTimeFormat(locale(), { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : new Intl.DateTimeFormat(locale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
}
