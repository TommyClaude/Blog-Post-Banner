// The signed-in user, shared by every page.
import { create } from 'zustand';
import type { UserDto, UserRole } from '../../shared/api';
import { api, setUnauthorizedHandler } from './api';
import { currentLang, t } from './i18n';

interface AuthState {
  user: UserDto | null;
  /** False until the first check of the session has finished. */
  ready: boolean;
  load(): Promise<void>;
  login(email: string, password: string): Promise<void>;
  logout(): Promise<void>;
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  ready: false,
  async load() {
    try {
      const { user } = await api.get<{ user: UserDto | null }>('/api/auth/me');
      set({ user, ready: true });
    } catch {
      set({ user: null, ready: true });
    }
  },
  async login(email, password) {
    const { user } = await api.post<{ user: UserDto }>('/api/auth/login', { email, password });
    set({ user });
  },
  async logout() {
    try {
      await api.post('/api/auth/logout');
    } finally {
      set({ user: null });
    }
  },
}));

/**
 * Name of a role in the interface language. "Người dùng" is also the heading "Users"
 * (navigation, page title), so the singular English role name cannot share its key.
 */
export const roleName = (role: UserRole): string => (role === 'admin' ? t('Quản trị viên') : currentLang() === 'en' ? 'User' : 'Người dùng');

setUnauthorizedHandler(() => useAuth.setState({ user: null }));
