import { LogIn } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { errorMessage } from '../api';
import { useAuth } from '../auth';
import { Button, ErrorNote, Field, LangToggle, ThemeToggle, Credit } from '../components/ui';
import { t } from '../i18n';

export function LoginPage() {
  const user = useAuth((s) => s.user);
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from && from !== '/login' ? from : '/'} replace />;
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await useAuth.getState().login(email, password);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <LangToggle />
      <ThemeToggle />
      <form className="login-card" onSubmit={(e) => void submit(e)}>
        <div className="brand">
          <img src="/favicon.svg" alt="" width={32} height={32} />
          <span>Banner Studio</span>
        </div>
        <p className="login-intro">{t('Công cụ thiết kế banner cho bài viết blog. Đăng nhập bằng tài khoản quản trị viên đã cấp cho bạn.')}</p>
        <Field label="Email">
          <input className="input" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        <Field label={t('Mật khẩu')}>
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        {error && <ErrorNote>{error}</ErrorNote>}
        <Button type="submit" variant="primary" className="btn-block" busy={busy} icon={<LogIn size={16} />}>
          {t('Đăng nhập')}
        </Button>
      </form>
      <Credit />
    </div>
  );
}
