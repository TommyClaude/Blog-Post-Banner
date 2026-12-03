// Administration of accounts: who can sign in, and how much each of them has made.
import { Images, Lock, Pencil, Trash2, UserPlus } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { AdminUserDto, UserRole } from '../../../shared/api';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { Button, confirmDialog, cx, ErrorNote, Field, formatDate, IconButton, Modal, Spinner, toast } from '../components/ui';

function UserDialog({ user, isSelf, onClose, onSaved }: { user: AdminUserDto | null; isSelf: boolean; onClose(): void; onSaved(user: AdminUserDto): void }) {
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [role, setRole] = useState<UserRole>(user?.role ?? 'user');
  const [password, setPassword] = useState('');
  const [disabled, setDisabled] = useState(user?.disabled ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('Tên không được để trống.');
    if ((!user || password) && password.length < 8) return setError('Mật khẩu cần ít nhất 8 ký tự.');
    setBusy(true);
    setError(null);
    try {
      const saved = user
        ? await api.patch<{ user: AdminUserDto }>(`/api/admin/users/${user.id}`, {
            name: name.trim(),
            email: email.trim(),
            ...(password ? { password } : {}),
            // The server refuses these two for your own account, so they are only sent for others.
            ...(isSelf ? {} : { role, disabled }),
          })
        : await api.post<{ user: AdminUserDto }>('/api/admin/users', { name: name.trim(), email: email.trim(), role, password });
      onSaved(saved.user);
      toast(user ? 'Đã lưu thay đổi.' : 'Đã tạo người dùng.');
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={user ? 'Sửa người dùng' : 'Thêm người dùng'}
      onClose={onClose}
      width={460}
      footer={
        <>
          <Button onClick={onClose}>Hủy</Button>
          <Button variant="primary" type="submit" form="user-form" busy={busy}>
            {user ? 'Lưu thay đổi' : 'Tạo người dùng'}
          </Button>
        </>
      }
    >
      <form id="user-form" className="form" onSubmit={(e) => void submit(e)}>
        <Field label="Tên hiển thị">
          <input className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} required />
        </Field>
        <Field label="Email đăng nhập">
          <input className="input" type="email" value={email} maxLength={200} onChange={(e) => setEmail(e.target.value)} required autoComplete="off" />
        </Field>
        <Field label="Vai trò" hint={isSelf ? 'Bạn không thể tự đổi vai trò của chính mình.' : 'Quản trị viên quản lý được người dùng và style.'}>
          <select className="input" value={role} onChange={(e) => setRole(e.target.value as UserRole)} disabled={isSelf}>
            <option value="user">Người dùng</option>
            <option value="admin">Quản trị viên</option>
          </select>
        </Field>
        <Field label={user ? 'Mật khẩu mới' : 'Mật khẩu'} hint={user ? 'Để trống nếu không đổi. Đổi mật khẩu sẽ đăng xuất người này khỏi mọi thiết bị.' : 'Ít nhất 8 ký tự.'}>
          <input className="input" type="password" value={password} maxLength={200} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required={!user} />
        </Field>
        {user && !isSelf && (
          <label className="check">
            <input type="checkbox" checked={disabled} onChange={(e) => setDisabled(e.target.checked)} />
            <span>Khóa tài khoản (không đăng nhập được, dữ liệu vẫn giữ nguyên)</span>
          </label>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Modal>
  );
}

export function AdminUsersPage() {
  const me = useAuth((s) => s.user)!;
  const [users, setUsers] = useState<AdminUserDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ user: AdminUserDto | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.get<{ users: AdminUserDto[] }>('/api/admin/users').then(
      (res) => !cancelled && setUsers(res.users),
      (err) => !cancelled && setError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const saved = (user: AdminUserDto) => {
    setUsers((list) => {
      const rest = list ?? [];
      return rest.some((u) => u.id === user.id) ? rest.map((u) => (u.id === user.id ? user : u)) : [...rest, user];
    });
    // Keep the account menu in step when administrators rename themselves.
    if (user.id === me.id) useAuth.setState({ user: { ...me, name: user.name, email: user.email } });
  };

  const remove = async (user: AdminUserDto) => {
    const ok = await confirmDialog({
      title: 'Xóa người dùng?',
      message: (
        <>
          Tài khoản <strong>{user.name}</strong> ({user.email}) sẽ bị xóa cùng {user.bannerCount} banner và {user.variantCount} ảnh của người này. Thao tác này không hoàn tác được. Nếu chỉ muốn chặn đăng nhập, hãy khóa tài khoản thay vì xóa.
        </>
      ),
      confirmLabel: 'Xóa người dùng',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/api/admin/users/${user.id}`);
      setUsers((list) => (list ?? []).filter((u) => u.id !== user.id));
      toast('Đã xóa người dùng.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const totals = (users ?? []).reduce((sum, u) => ({ banners: sum.banners + u.bannerCount, images: sum.images + u.variantCount, ai: sum.ai + u.aiRequestCount }), { banners: 0, images: 0, ai: 0 });

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Người dùng</h1>
          <p>Tạo, sửa, khóa hoặc xóa tài khoản và xem mỗi người đã tạo bao nhiêu ảnh.</p>
        </div>
        <div className="page-actions">
          <Button variant="primary" icon={<UserPlus size={16} />} onClick={() => setDialog({ user: null })}>
            Thêm người dùng
          </Button>
        </div>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}
      {!users && !error && (
        <div className="page-center">
          <Spinner size={22} />
        </div>
      )}
      {users && (
        <>
          <div className="stats">
            <div className="stat">
              <strong>{users.length}</strong>
              <span>Người dùng</span>
            </div>
            <div className="stat">
              <strong>{totals.banners}</strong>
              <span>Banner</span>
            </div>
            <div className="stat">
              <strong>{totals.images}</strong>
              <span>Ảnh đã tạo</span>
            </div>
            <div className="stat">
              <strong>{totals.ai}</strong>
              <span>Lượt dùng AI</span>
            </div>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Người dùng</th>
                  <th>Vai trò</th>
                  <th className="num">Banner</th>
                  <th className="num">Ảnh đã tạo</th>
                  <th className="num">Lượt dùng AI</th>
                  <th>Đăng nhập gần nhất</th>
                  <th>Banner gần nhất</th>
                  <th aria-label="Thao tác" />
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id} className={cx(user.disabled && 'is-off')}>
                    <td>
                      <div className="user-cell">
                        <span className="avatar">{user.name.trim().charAt(0).toUpperCase() || '?'}</span>
                        <div>
                          <strong>
                            {user.name}
                            {user.id === me.id && <span className="tag">Bạn</span>}
                          </strong>
                          <span>{user.email}</span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={cx('tag', user.role === 'admin' && 'tag-accent')}>{user.role === 'admin' ? 'Quản trị viên' : 'Người dùng'}</span>
                      {user.disabled && (
                        <span className="tag tag-danger">
                          <Lock size={11} /> Đã khóa
                        </span>
                      )}
                    </td>
                    <td className="num">{user.bannerCount}</td>
                    <td className="num">{user.variantCount}</td>
                    <td className="num">{user.aiRequestCount}</td>
                    <td>{formatDate(user.lastLoginAt)}</td>
                    <td>{formatDate(user.lastBannerAt)}</td>
                    <td>
                      <div className="row-actions">
                        <Link to={`/admin/users/${user.id}`} className="btn btn-default btn-sm">
                          <Images size={14} />
                          <span>Xem ảnh</span>
                        </Link>
                        <IconButton label="Sửa" onClick={() => setDialog({ user })}>
                          <Pencil size={15} />
                        </IconButton>
                        <IconButton label={user.id === me.id ? 'Không thể xóa tài khoản của chính bạn' : 'Xóa'} className="is-danger" disabled={user.id === me.id} onClick={() => void remove(user)}>
                          <Trash2 size={15} />
                        </IconButton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {dialog && <UserDialog user={dialog.user} isSelf={dialog.user?.id === me.id} onClose={() => setDialog(null)} onSaved={saved} />}
    </div>
  );
}
