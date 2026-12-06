import { create } from 'zustand';
import { canRedo, canUndo, commitGesture, createHistory, pushState, redo, replaceState, undo, type History } from '../lib/history';
import type { Project, Selection } from '../lib/types';

interface EditorState {
  history: History<Project> | null;
  selection: Selection;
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
  setZoom: (z: number) => void;
}

export const MIN_ZOOM = 8;
export const MAX_ZOOM = 400;

export const useEditor = create<EditorState>((set, get) => ({
  history: null,
  selection: null,
  gestureStart: null,
  zoom: 60,
  open: (p) => {
    set({ history: createHistory(p), selection: null, gestureStart: null });
  },
  close: () => {
    set({ history: null, selection: null, gestureStart: null });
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
    set({ history: undo(history), selection: keepSelection(get().selection, undo(history).present) });
  },
  redo: () => {
    const { history, gestureStart } = get();
    if (!history || gestureStart) return;
    set({ history: redo(history), selection: keepSelection(get().selection, redo(history).present) });
  },
  select: (s) => {
    set({ selection: s });
  },
  setZoom: (z) => {
    set({ zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) });
  },
}));

/** Conserve la sélection seulement si l'élément existe encore. */
function keepSelection(sel: Selection, p: Project): Selection {
  if (!sel) return null;
  const exists =
    (sel.kind === 'video' && p.videoClips.some((c) => c.id === sel.id)) ||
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
