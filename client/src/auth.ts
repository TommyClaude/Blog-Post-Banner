// The signed-in user, shared by every page.
import { create } from 'zustand';
import type { UserDto } from '../../shared/api';
import { api, setUnauthorizedHandler } from './api';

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

setUnauthorizedHandler(() => useAuth.setState({ user: null }));
