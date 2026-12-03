// Frame of the pages outside the editor: the top navigation and the account menu.
import { ChevronDown, Images, KeyRound, LogOut, Palette, Sparkles, Users } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { Button, ErrorNote, Field, Modal, LangToggle, ThemeToggle, toast } from './ui';

function PasswordDialog({ onClose }: { onClose(): void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next.length < 8) return setError('Mật khẩu mới cần ít nhất 8 ký tự.');
    if (next !== again) return setError('Hai lần nhập mật khẩu mới không giống nhau.');
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/auth/password', { current, next });
      toast('Đã đổi mật khẩu. Các thiết bị khác đã được đăng xuất.');
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Đổi mật khẩu"
      onClose={onClose}
      width={400}
      footer={
        <>
          <Button onClick={onClose}>Hủy</Button>
          <Button variant="primary" type="submit" form="password-form" busy={busy}>
            Đổi mật khẩu
          </Button>
        </>
      }
    >
      <form id="password-form" className="form" onSubmit={(e) => void submit(e)}>
        <Field label="Mật khẩu hiện tại">
          <input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </Field>
        <Field label="Mật khẩu mới" hint="Ít nhất 8 ký tự.">
          <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
        </Field>
        <Field label="Nhập lại mật khẩu mới">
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
          <span>Banner Studio</span>
        </NavLink>
        <nav className="topnav">
          <NavLink to="/" end>
            <Images size={16} /> Banner của tôi
          </NavLink>
          {user.role === 'admin' && (
            <>
              <NavLink to="/admin/users">
                <Users size={16} /> Người dùng
              </NavLink>
              <NavLink to="/admin/styles">
                <Palette size={16} /> Style
              </NavLink>
              <NavLink to="/admin/ai">
                <Sparkles size={16} /> Cài đặt AI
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
                {user.role === 'admin' ? 'Quản trị viên' : 'Người dùng'}
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setPasswordOpen(true);
                }}
              >
                <KeyRound size={15} /> Đổi mật khẩu
              </button>
              <button type="button" role="menuitem" onClick={() => void useAuth.getState().logout()}>
                <LogOut size={15} /> Đăng xuất
              </button>
            </div>
          )}
        </div>
      </header>
      <main className="shell-main">
        <Outlet />
      </main>
      {passwordOpen && <PasswordDialog onClose={() => setPasswordOpen(false)} />}
    </div>
  );
}
