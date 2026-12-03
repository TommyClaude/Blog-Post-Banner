// Light and dark theme. The choice is kept in the browser; until one is made the system setting decides.
import { create } from 'zustand';

export type Theme = 'light' | 'dark';

const KEY = 'bb-theme';

function initial(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Storage is unavailable (private mode): fall through to the system setting.
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function apply(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}

export const useTheme = create<{ theme: Theme; toggle(): void }>((set, get) => {
  const theme = initial();
  apply(theme);
  return {
    theme,
    toggle() {
      const next: Theme = get().theme === 'dark' ? 'light' : 'dark';
      apply(next);
      try {
        localStorage.setItem(KEY, next);
      } catch {
        // Not saved; the choice still holds for this visit.
      }
      set({ theme: next });
    },
  };
});
