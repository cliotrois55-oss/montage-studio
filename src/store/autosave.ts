import { create } from 'zustand';
import { isQuotaError, saveProject } from '../lib/storage';
import type { Project } from '../lib/types';
import { useEditor } from './editor';
import { notify } from './notices';

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'error';

export const useSaveStatus = create<{ status: SaveStatus }>(() => ({ status: 'saved' }));

let timer: ReturnType<typeof setTimeout> | null = null;
let pending: Project | null = null;
let lastSaved: Project | null = null;
let running: Promise<void> | null = null;

async function doSave(): Promise<void> {
  const p = pending;
  if (!p || p === lastSaved) {
    useSaveStatus.setState({ status: 'saved' });
    return;
  }
  pending = null;
  useSaveStatus.setState({ status: 'saving' });
  try {
    await saveProject(p);
    lastSaved = p;
    useSaveStatus.setState({ status: pending ? 'pending' : 'saved' });
  } catch (e) {
    useSaveStatus.setState({ status: 'error' });
    notify(
      isQuotaError(e)
        ? {
            tone: 'error',
            title: 'Le stockage est plein : tes dernières modifications ne sont pas enregistrées.',
            help: 'Supprime d’anciens projets depuis l’accueil, ou retire des rushs inutilisés de la médiathèque.',
          }
        : { tone: 'error', title: 'La sauvegarde automatique a échoué.', help: 'Recharge la page : ton projet sera repris au dernier état enregistré.' },
    );
  }
}

/** Enregistre tout de suite (fermeture d'onglet, retour à l'accueil). */
export async function flushSave(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (running) await running;
  running = doSave().finally(() => {
    running = null;
  });
  await running;
}

/** Lance la sauvegarde automatique continue. Renvoie la fonction d'arrêt. */
export function startAutosave(): () => void {
  lastSaved = useEditor.getState().history?.present ?? null;
  const unsub = useEditor.subscribe((s, prev) => {
    const p = s.history?.present;
    // Pendant un geste (glisser, saisie), on attend sa fin pour enregistrer.
    if (!p || s.gestureStart || p === lastSaved || p === pending) return;
    if (prev.history && prev.history.present.id !== p.id) {
      lastSaved = p;
      return;
    }
    pending = p;
    useSaveStatus.setState({ status: 'pending' });
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void flushSave();
    }, 500);
  });
  const onHide = () => {
    if (document.visibilityState === 'hidden') void flushSave();
  };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onHide);
  return () => {
    unsub();
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('pagehide', onHide);
  };
}
