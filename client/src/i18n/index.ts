// Interface language. The Vietnamese text in the source is both the text shown in
// Vietnamese and the key of its English translation, so a missing translation
// shows the Vietnamese rather than nothing.
import { create } from 'zustand';
import { EN } from './en';

export type Lang = 'vi' | 'en';

const KEY = 'bb-lang';

function initial(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'vi' || saved === 'en') return saved;
  } catch {
    // Storage is unavailable: fall through to the browser's language.
  }
  return (navigator.language || '').toLowerCase().startsWith('vi') ? 'vi' : 'en';
}

export const useLang = create<{ lang: Lang; setLang(lang: Lang): void }>((set) => {
  const lang = initial();
  document.documentElement.lang = lang;
  return {
    lang,
    setLang(next) {
      document.documentElement.lang = next;
      try {
        localStorage.setItem(KEY, next);
      } catch {
        // Not saved; the choice still holds for this visit.
      }
      set({ lang: next });
    },
  };
});

export const currentLang = (): Lang => useLang.getState().lang;

/**
 * The text in the current language. `text` is the Vietnamese wording; `{name}`
 * placeholders are filled from `vars` in either language.
 */
export function t(text: string, vars?: Record<string, string | number>): string {
  const out = currentLang() === 'en' ? (EN[text] ?? text) : text;
  return vars ? out.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : out;
}

/** Locale for numbers and dates. */
export const locale = (): string => (currentLang() === 'en' ? 'en-US' : 'vi-VN');
