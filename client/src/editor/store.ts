// State of one open document: the banner (or style template) being edited, the
// selection and the undo history. A store is created per editor, so the banner
// editor and the style template editor do not share anything.
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { newElementId } from '../../../shared/doc';
import type { ContentColorDto } from '../../../shared/api';
import type { BannerDoc, BannerElement, StyleConfig } from '../../../shared/schema';
import { t } from '../i18n';

const HISTORY_LIMIT = 80;
/** Changes with the same key that follow each other this quickly form one undo step. */
const COALESCE_MS = 1000;

export interface EditorState {
  doc: BannerDoc;
  /** The style the document belongs to: palettes, assets, guides. */
  style: StyleConfig;
  selectedId: string | null;
  /** Element whose text is being typed directly on the canvas. */
  editingId: string | null;
  past: BannerDoc[];
  future: BannerDoc[];
  /** Counts edits made by the user; saving watches it. */
  revision: number;
  /** True while the AI is working on the banner; the document cannot be edited meanwhile. */
  busy: boolean;
  showGuides: boolean;
  /** Editing a style's template rather than a banner. */
  templateMode: boolean;
  lastKey: string | null;
  lastAt: number;
  /** Brand colours of the article's subject, offered as backgrounds. */
  contentColors: ContentColorDto[];

  /** Show another document (a different variant); history and selection start over. */
  reset(doc: BannerDoc): void;
  /** Take a document that is already saved (an AI edit). `undoable` adds an undo step. */
  adopt(doc: BannerDoc, undoable: boolean): void;
  /** Edit the document. Edits sharing a `key` in quick succession are one undo step. */
  change(recipe: (doc: BannerDoc) => BannerDoc, key?: string): void;
  patch(id: string, patch: Record<string, unknown>, key?: string): void;
  /** Start of a drag: remember the document once, then use `live` for every move. */
  checkpoint(): void;
  live(recipe: (doc: BannerDoc) => BannerDoc): void;
  undo(): void;
  redo(): void;
  select(id: string | null): void;
  startEditing(id: string): void;
  stopEditing(): void;
  add(element: BannerElement): void;
  remove(id: string): void;
  duplicate(id: string): void;
  reorder(id: string, to: 'front' | 'back' | 'forward' | 'backward'): void;
  setBusy(busy: boolean): void;
  setStyle(style: StyleConfig): void;
  setShowGuides(show: boolean): void;
  setContentColors(colors: ContentColorDto[]): void;
}

export type EditorStore = StoreApi<EditorState>;

export function createEditorStore(init: { doc: BannerDoc; style: StyleConfig; templateMode?: boolean; contentColors?: ContentColorDto[] }): EditorStore {
  return createStore<EditorState>((set, get) => {
    const keepSelection = (doc: BannerDoc, id: string | null) => (id && doc.elements.some((e) => e.id === id) ? id : null);

    return {
      doc: init.doc,
      style: init.style,
      selectedId: null,
      editingId: null,
      past: [],
      future: [],
      revision: 0,
      busy: false,
      // The template editor defines the padding and the illustration area, so it shows them from the start.
      showGuides: init.templateMode ?? false,
      templateMode: init.templateMode ?? false,
      lastKey: null,
      lastAt: 0,
      contentColors: init.contentColors ?? [],

      reset(doc) {
        set({ doc, selectedId: null, editingId: null, past: [], future: [], lastKey: null });
      },

      adopt(doc, undoable) {
        const s = get();
        set({
          doc,
          past: undoable ? [...s.past, s.doc].slice(-HISTORY_LIMIT) : s.past,
          future: undoable ? [] : s.future,
          selectedId: keepSelection(doc, s.selectedId),
          editingId: null,
          lastKey: null,
        });
      },

      change(recipe, key) {
        const s = get();
        if (s.busy) return;
        const next = recipe(s.doc);
        if (next === s.doc) return;
        const now = Date.now();
        const coalesce = key !== undefined && key === s.lastKey && now - s.lastAt < COALESCE_MS;
        set({
          doc: next,
          past: coalesce ? s.past : [...s.past, s.doc].slice(-HISTORY_LIMIT),
          future: [],
          revision: s.revision + 1,
          lastKey: key ?? null,
          lastAt: now,
        });
      },

      patch(id, patch, key) {
        get().change(
          (doc) => ({ ...doc, elements: doc.elements.map((el) => (el.id === id ? ({ ...el, ...patch } as BannerElement) : el)) }),
          key,
        );
      },

      checkpoint() {
        const s = get();
        if (s.busy) return;
        set({ past: [...s.past, s.doc].slice(-HISTORY_LIMIT), future: [], lastKey: null });
      },

      live(recipe) {
        const s = get();
        if (s.busy) return;
        const next = recipe(s.doc);
        if (next !== s.doc) set({ doc: next, revision: s.revision + 1 });
      },

      undo() {
        const s = get();
        if (s.busy || s.past.length === 0) return;
        const doc = s.past[s.past.length - 1];
        set({
          doc,
          past: s.past.slice(0, -1),
          future: [s.doc, ...s.future],
          revision: s.revision + 1,
          selectedId: keepSelection(doc, s.selectedId),
          editingId: null,
          lastKey: null,
        });
      },

      redo() {
        const s = get();
        if (s.busy || s.future.length === 0) return;
        const doc = s.future[0];
        set({
          doc,
          past: [...s.past, s.doc],
          future: s.future.slice(1),
          revision: s.revision + 1,
          selectedId: keepSelection(doc, s.selectedId),
          editingId: null,
          lastKey: null,
        });
      },

      select(id) {
        if (get().selectedId !== id) set({ selectedId: id, editingId: null });
      },

      startEditing(id) {
        const s = get();
        const el = s.doc.elements.find((e) => e.id === id);
        if (s.busy || !el || el.locked || (el.type !== 'text' && el.type !== 'badge')) return;
        set({ selectedId: id, editingId: id });
      },

      stopEditing() {
        if (get().editingId) set({ editingId: null });
      },

      add(element) {
        get().change((doc) => ({ ...doc, elements: [...doc.elements, element] }));
        if (get().doc.elements.some((e) => e.id === element.id)) set({ selectedId: element.id, editingId: null });
      },

      remove(id) {
        get().change((doc) => ({ ...doc, elements: doc.elements.filter((e) => e.id !== id) }));
        if (get().selectedId === id) set({ selectedId: null, editingId: null });
      },

      duplicate(id) {
        const s = get();
        const source = s.doc.elements.find((e) => e.id === id);
        if (!source) return;
        // A banner has one title, one badge, one logo...; the copy is a plain element.
        const { role: _role, ...rest } = source;
        const copy = { ...rest, id: newElementId(s.doc, source.type), x: source.x + 16, y: source.y + 16 } as BannerElement;
        s.change((doc) => {
          const index = doc.elements.findIndex((e) => e.id === id);
          return { ...doc, elements: [...doc.elements.slice(0, index + 1), copy, ...doc.elements.slice(index + 1)] };
        });
        if (get().doc.elements.some((e) => e.id === copy.id)) set({ selectedId: copy.id });
      },

      reorder(id, to) {
        get().change((doc) => {
          const from = doc.elements.findIndex((e) => e.id === id);
          if (from < 0) return doc;
          const last = doc.elements.length - 1;
          const target = to === 'front' ? last : to === 'back' ? 0 : to === 'forward' ? Math.min(last, from + 1) : Math.max(0, from - 1);
          if (target === from) return doc;
          const elements = doc.elements.slice();
          const [el] = elements.splice(from, 1);
          elements.splice(target, 0, el);
          return { ...doc, elements };
        });
      },

      setBusy(busy) {
        set(busy ? { busy, editingId: null } : { busy });
      },

      setStyle(style) {
        set({ style });
      },

      setShowGuides(showGuides) {
        set({ showGuides });
      },

      setContentColors(contentColors) {
        set({ contentColors });
      },
    };
  });
}

export const EditorContext = createContext<EditorStore | null>(null);

export function useEditorStore(): EditorStore {
  const store = useContext(EditorContext);
  if (!store) throw new Error('Editor components must be rendered inside an EditorContext');
  return store;
}

export function useEditor<T>(selector: (state: EditorState) => T): T {
  return useStore(useEditorStore(), selector);
}

/**
 * Label of an element in lists, in the interface language: its name, or a description of what it is.
 * Names given by the seeds and the AI are Vietnamese words with an English translation.
 */
export function elementLabel(el: BannerElement): string {
  if (el.name) {
    // Pictures drawn by an image model are named after it: 'Hình minh họa (Gemini)'.
    const drawn = /^Hình minh họa \((.+)\)$/.exec(el.name);
    return drawn ? t('Hình minh họa ({maker})', { maker: drawn[1] }) : t(el.name);
  }
  switch (el.type) {
    case 'text':
      return el.text.split('\n')[0].slice(0, 30) || t('Chữ');
    case 'badge':
      return t('Badge');
    case 'image':
      return t('Ảnh');
    case 'svg':
      return t('Hình minh họa');
    case 'shape':
      return el.shape === 'ellipse' ? t('Hình elip') : t('Hình chữ nhật');
  }
}
