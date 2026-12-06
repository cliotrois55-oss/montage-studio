/** Historique annuler/rétablir immuable, générique. */
export interface History<T> {
  past: T[];
  present: T;
  future: T[];
}

export const HISTORY_LIMIT = 200;

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [] };
}

/** Enregistre un nouvel état. Rien ne change si l'état est identique (même référence). */
export function pushState<T>(h: History<T>, next: T, limit = HISTORY_LIMIT): History<T> {
  if (next === h.present) return h;
  const past = [...h.past, h.present];
  if (past.length > limit) past.splice(0, past.length - limit);
  return { past, present: next, future: [] };
}

/** Remplace l'état courant sans créer d'étape (gestes en cours). */
export function replaceState<T>(h: History<T>, next: T): History<T> {
  return { ...h, present: next };
}

/**
 * Valide un geste : `before` est l'état au début du geste.
 * Une seule étape d'historique est créée, quel que soit le nombre de remplacements intermédiaires.
 */
export function commitGesture<T>(h: History<T>, before: T, limit = HISTORY_LIMIT): History<T> {
  if (before === h.present) return h;
  const past = [...h.past, before];
  if (past.length > limit) past.splice(0, past.length - limit);
  return { past, present: h.present, future: [] };
}

export function undo<T>(h: History<T>): History<T> {
  const prev = h.past[h.past.length - 1];
  if (prev === undefined) return h;
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
}

export function redo<T>(h: History<T>): History<T> {
  const next = h.future[0];
  if (next === undefined) return h;
  return { past: [...h.past, h.present], present: next, future: h.future.slice(1) };
}

export const canUndo = <T>(h: History<T>): boolean => h.past.length > 0;
export const canRedo = <T>(h: History<T>): boolean => h.future.length > 0;
