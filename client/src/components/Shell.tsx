// Frame of the pages outside the editor: the top navigation and the account menu.
import { BadgeCheck, ChevronDown, Images, KeyRound, LogOut, Palette, Sparkles, Users } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import type { MyUsageDto } from '../../../shared/api';
import { api, errorMessage } from '../api';
import { roleName, useAuth } from '../auth';
import { locale, t } from '../i18n';
import { Button, Credit, cx, ErrorNote, Field, Modal, LangToggle, ThemeToggle, toast } from './ui';

function PasswordDialog({ onClose }: { onClose(): void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next.length < 8) return setError(t('Mật khẩu mới cần ít nhất 8 ký tự.'));
    if (next !== again) return setError(t('Hai lần nhập mật khẩu mới không giống nhau.'));
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/auth/password', { current, next });
      toast(t('Đã đổi mật khẩu. Các thiết bị khác đã được đăng xuất.'));
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t('Đổi mật khẩu')}
      onClose={onClose}
      width={400}
      footer={
        <>
          <Button onClick={onClose}>{t('Hủy')}</Button>
          <Button variant="primary" type="submit" form="password-form" busy={busy}>
            {t('Đổi mật khẩu')}
          </Button>
        </>
      }
    >
      <form id="password-form" className="form" onSubmit={(e) => void submit(e)}>
        <Field label={t('Mật khẩu hiện tại')}>
          <input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </Field>
        <Field label={t('Mật khẩu mới')} hint={t('Ít nhất 8 ký tự.')}>
          <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
        </Field>
        <Field label={t('Nhập lại mật khẩu mới')}>
          <input className="input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required />
        </Field>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Modal>
  );
}

export function Shell() {
  const user = useAuth((s) => s.user)!;
  const [menuOpen, setMenuOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [usage, setUsage] = useState<MyUsageDto | null>(null);

  // This week's AI spending, read afresh each time the menu opens. Weeks follow Vietnam time, so its date is shown in it.
  useEffect(() => {
    if (!menuOpen) return;
    let cancelled = false;
    api.get<MyUsageDto>('/api/auth/usage').then(
      (u) => !cancelled && setUsage(u),
      () => !cancelled && setUsage(null),
    );
    return () => {
      cancelled = true;
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menuOpen]);

  return (
    <div className="shell">
      <header className="topbar">
        <NavLink to="/" className="brand">
          <img src="/favicon.svg" alt="" width={26} height={26} />
          <span className="brand-name">Banner Studio</span>
        </NavLink>
        <nav className="topnav">
          <NavLink to="/" end title={t('Banner của tôi')}>
            <Images size={16} /> <span className="topnav-label">{t('Banner của tôi')}</span>
          </NavLink>
          {user.role === 'admin' && (
            <>
              <NavLink to="/admin/users" title={t('Người dùng')}>
                <Users size={16} /> <span className="topnav-label">{t('Người dùng')}</span>
              </NavLink>
              <NavLink to="/admin/styles" title={t('Style')}>
                <Palette size={16} /> <span className="topnav-label">{t('Style')}</span>
              </NavLink>
              <NavLink to="/admin/logos" title={t('Logo thương hiệu')}>
                <BadgeCheck size={16} /> <span className="topnav-label">{t('Logo thương hiệu')}</span>
              </NavLink>
              <NavLink to="/admin/ai" title={t('Cài đặt AI')}>
                <Sparkles size={16} /> <span className="topnav-label">{t('Cài đặt AI')}</span>
              </NavLink>
            </>
          )}
        </nav>
        <LangToggle />
        <ThemeToggle />
        <div className="menu-anchor" ref={menuRef}>
          <button type="button" className="account" onClick={() => setMenuOpen(!menuOpen)} aria-haspopup="menu" aria-expanded={menuOpen}>
            <span className="avatar">{user.name.trim().charAt(0).toUpperCase() || '?'}</span>
            <span className="account-name">{user.name}</span>
            <ChevronDown size={15} />
          </button>
          {menuOpen && (
            <div className="menu menu-right" role="menu">
              <div className="menu-note">
                {user.email}
                <br />
                {roleName(user.role)}
              </div>
              {usage && <UsageNote usage={usage} />}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setPasswordOpen(true);
                }}
              >
                <KeyRound size={15} /> {t('Đổi mật khẩu')}
              </button>
              <button type="button" role="menuitem" onClick={() => void useAuth.getState().logout()}>
                <LogOut size={15} /> {t('Đăng xuất')}
              </button>
            </div>
          )}
        </div>
      </header>
      <main className="shell-main">
        <Outlet />
      </main>
      <footer className="shell-footer">
        <Credit />
      </footer>
      {passwordOpen && <PasswordDialog onClose={() => setPasswordOpen(false)} />}
    </div>
  );
}

/** Dollars with cents: "$12.40". */
const usd = (value: number) => `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** This week's AI spending in the account menu: amount, a bar against the limit, and when it starts over. */
function UsageNote({ usage }: { usage: MyUsageDto }) {
  const limit = usage.weeklyLimitUsd;
  const share = limit ? Math.min(1, usage.weekCostUsd / limit) : 0;
  const state = !limit ? '' : share >= 1 ? 'is-over' : share >= 0.8 ? 'is-near' : '';
  const resets = new Intl.DateTimeFormat(locale(), { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(usage.resetsAt));
  return (
    <div className={cx('menu-usage', state)}>
      <div className="menu-usage-head">
        <span>{t('AI tuần này')}</span>
        <strong>{limit ? `${usd(usage.weekCostUsd)} / ${usd(limit)}` : usd(usage.weekCostUsd)}</strong>
      </div>
      {limit ? (
        <>
          <span className="menu-usage-bar">
            <span style={{ width: `${Math.round(share * 100)}%` }} />
          </span>
          <small>{share >= 1 ? t('Đã hết hạn mức. Làm mới lúc 0h {day}.', { day: resets }) : t('Làm mới lúc 0h {day}.', { day: resets })}</small>
        </>
      ) : (
        <small>{t('Không giới hạn')}</small>
      )}
    </div>
  );
}
