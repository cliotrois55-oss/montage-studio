import { create } from 'zustand';
import { canRedo, canUndo, commitGesture, createHistory, pushState, redo, replaceState, undo, type History } from '../lib/history';
import type { ItemRef, Project, Selection } from '../lib/types';

interface EditorState {
  history: History<Project> | null;
  selection: Selection;
  /** Autres éléments sélectionnés (Maj ou Ctrl + clic) */
  extra: ItemRef[];
  /** Passage marqué avec I et O (s) */
  range: { start: number | null; end: number | null } | null;
  /** État au début du geste en cours (glisser, rogner…) */
  gestureStart: Project | null;
  /** Échelle de la timeline, en pixels par seconde */
  zoom: number;
  open: (p: Project) => void;
  close: () => void;
  /** Applique une modification au projet. Pendant un geste, aucune étape d'historique n'est créée. */
  apply: (fn: (p: Project) => Project) => void;
  beginGesture: () => void;
  endGesture: () => void;
  cancelGesture: () => void;
  undo: () => void;
  redo: () => void;
  select: (s: Selection) => void;
  toggleSelect: (ref: ItemRef) => void;
  selectMany: (refs: readonly ItemRef[]) => void;
  setRange: (r: { start: number | null; end: number | null } | null) => void;
  setZoom: (z: number) => void;
}

export const MIN_ZOOM = 8;
export const MAX_ZOOM = 400;

export const useEditor = create<EditorState>((set, get) => ({
  history: null,
  selection: null,
  extra: [],
  range: null,
  gestureStart: null,
  zoom: 60,
  open: (p) => {
    set({ history: createHistory(p), selection: null, extra: [], range: null, gestureStart: null });
  },
  close: () => {
    set({ history: null, selection: null, extra: [], range: null, gestureStart: null });
  },
  apply: (fn) => {
    const { history, gestureStart } = get();
    if (!history) return;
    const next = fn(history.present);
    if (next === history.present) return;
    const stamped = { ...next, updatedAt: Date.now() };
    set({ history: gestureStart ? replaceState(history, stamped) : pushState(history, stamped) });
  },
  beginGesture: () => {
    const { history, gestureStart } = get();
    if (history && !gestureStart) set({ gestureStart: history.present });
  },
  endGesture: () => {
    const { history, gestureStart } = get();
    if (!history || !gestureStart) return;
    set({ history: commitGesture(history, gestureStart), gestureStart: null });
  },
  cancelGesture: () => {
    const { history, gestureStart } = get();
    if (!history || !gestureStart) return;
    set({ history: replaceState(history, gestureStart), gestureStart: null });
  },
  undo: () => {
    const { history, gestureStart } = get();
    if (!history || gestureStart) return;
    set({ history: undo(history), selection: keepSelection(get().selection, undo(history).present), extra: [] });
  },
  redo: () => {
    const { history, gestureStart } = get();
    if (!history || gestureStart) return;
    set({ history: redo(history), selection: keepSelection(get().selection, redo(history).present), extra: [] });
  },
  select: (s) => {
    set({ selection: s, extra: [] });
  },
  toggleSelect: (ref) => {
    const { selection, extra } = get();
    if (!selection) {
      set({ selection: ref });
      return;
    }
    if (sameItem(selection, ref)) set({ selection: extra[0] ?? null, extra: extra.slice(1) });
    else if (extra.some((x) => sameItem(x, ref))) set({ extra: extra.filter((x) => !sameItem(x, ref)) });
    else set({ extra: [...extra, ref] });
  },
  selectMany: (refs) => {
    set({ selection: refs[0] ?? null, extra: refs.slice(1) });
  },
  setRange: (range) => {
    set({ range });
  },
  setZoom: (z) => {
    set({ zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) });
  },
}));

export const sameItem = (a: ItemRef, b: ItemRef): boolean => a.kind === b.kind && a.id === b.id;

/** Tous les éléments sélectionnés. */
export function selectedItems(): ItemRef[] {
  const { selection, extra } = useEditor.getState();
  return selection ? [selection, ...extra] : [];
}

/** Conserve la sélection seulement si l'élément existe encore. */
function keepSelection(sel: Selection, p: Project): Selection {
  if (!sel) return null;
  const exists =
    (sel.kind === 'video' && p.videoClips.some((c) => c.id === sel.id)) ||
    (sel.kind === 'overlay' && (p.overlays ?? []).some((c) => c.id === sel.id)) ||
    (sel.kind === 'voice' && p.voiceClips.some((c) => c.id === sel.id)) ||
    (sel.kind === 'text' && p.textClips.some((c) => c.id === sel.id)) ||
    (sel.kind === 'cue' && p.subtitles.cues.some((c) => c.id === sel.id));
  return exists ? sel : null;
}

export const useProject = (): Project | null => useEditor((s) => s.history?.present ?? null);

/** Accès au projet courant hors React (moteurs). */
export function currentProject(): Project | null {
  return useEditor.getState().history?.present ?? null;
}

export const useCanUndo = (): boolean => useEditor((s) => (s.history ? canUndo(s.history) && !s.gestureStart : false));
export const useCanRedo = (): boolean => useEditor((s) => (s.history ? canRedo(s.history) && !s.gestureStart : false));
