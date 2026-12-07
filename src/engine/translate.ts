import { sentenceGroups, spreadTranslation } from '../lib/subtitles';
import type { Language, SubtitleCue } from '../lib/types';
import type { TranslateMessage, TranslateWorkerLike } from '../workers/translateProtocol';
import { CancelledError } from './ffmpeg';

declare global {
  // Doublure du traducteur utilisée par les tests de bout en bout.
  var __MONTAGE_TRANSLATE_MOCK__: (() => TranslateWorkerLike) | undefined;
}

export type TranslateStatus = { stage: 'telechargement'; progress: number; loaded: number; total: number } | { stage: 'traduction'; progress: number };

/** Traduit les sous-titres (français ↔ anglais) sur l'appareil, phrase par phrase. */
export async function translateCues(
  cues: readonly SubtitleCue[],
  from: Language,
  onStatus: (s: TranslateStatus) => void,
  signal: AbortSignal,
): Promise<Map<string, string>> {
  const groups = sentenceGroups(cues);
  const mock = globalThis.__MONTAGE_TRANSLATE_MOCK__;
  const w: TranslateWorkerLike = mock ? mock() : new Worker(new URL('../workers/translate.worker.ts', import.meta.url), { type: 'module' });
  onStatus({ stage: 'telechargement', progress: 0, loaded: 0, total: 0 });
  try {
    const texts = await new Promise<string[]>((resolve, reject) => {
      signal.addEventListener('abort', () => {
        reject(new CancelledError());
      }, { once: true });
      w.onerror = (e) => {
        reject(new Error(e.message || 'Le traducteur a planté.'));
      };
      w.onmessage = (ev: MessageEvent<TranslateMessage>) => {
        const m = ev.data;
        if (m.type === 'loading') onStatus({ stage: 'telechargement', progress: m.progress, loaded: m.loaded, total: m.total });
        else if (m.type === 'progress') onStatus({ stage: 'traduction', progress: m.done / m.total });
        else if (m.type === 'result') resolve(m.texts);
        else reject(new Error(m.message));
      };
      w.postMessage({ texts: groups.map((g) => g.text), from });
    });
    const out = new Map<string, string>();
    groups.forEach((g, gi) => {
      spreadTranslation(cues, g, texts[gi] ?? '').forEach((t, i) => {
        const cue = cues[g.from + i];
        if (cue) out.set(cue.id, t);
      });
    });
    return out;
  } finally {
    w.terminate();
  }
}
