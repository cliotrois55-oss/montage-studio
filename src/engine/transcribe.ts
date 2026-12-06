import { buildCues, detectLanguage, mergeWordPieces } from '../lib/subtitles';
import { projectDuration } from '../lib/timeline';
import type { Language, Project, SubtitleCue, SubtitleSource, Word } from '../lib/types';
import type { WhisperModel, WhisperWorkerLike, WorkerMessage } from '../workers/whisperProtocol';
import { audioSegments, renderMix } from './audioGraph';
import { CancelledError } from './ffmpeg';
import { mediaAudio } from './mediaCache';

declare global {
  // Doublure du worker Whisper utilisée par les tests de bout en bout.
  var __MONTAGE_WHISPER_MOCK__: (() => WhisperWorkerLike) | undefined;
}

export class NoSpeechError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NoSpeechError';
  }
}

export type TranscribeStatus =
  | { stage: 'preparation' }
  | { stage: 'telechargement'; progress: number; loaded: number; total: number }
  | { stage: 'transcription'; device: 'webgpu' | 'wasm' | null };

let worker: WhisperWorkerLike | null = null;

function getWorker(): WhisperWorkerLike {
  if (!worker) {
    const mock = globalThis.__MONTAGE_WHISPER_MOCK__;
    worker = mock
      ? mock()
      : new Worker(new URL('../workers/whisper.worker.ts', import.meta.url), { type: 'module' });
  }
  return worker;
}

function resetWorker() {
  worker?.terminate();
  worker = null;
}

const SAMPLE_RATE = 16000;

/** Transcrit le montage et renvoie des sous-titres groupés, horodatés sur la timeline. */
export async function transcribe(
  project: Project,
  opts: { source: SubtitleSource; language: Language | null; model: WhisperModel },
  onStatus: (s: TranscribeStatus) => void,
  signal: AbortSignal,
): Promise<{ cues: SubtitleCue[]; language: Language }> {
  onStatus({ stage: 'preparation' });
  const mixOpts = { original: opts.source === 'rushs', voice: opts.source === 'voix', music: false };
  const segs = audioSegments(project, mixOpts);
  if (segs.length === 0) {
    throw new NoSpeechError(
      opts.source === 'voix'
        ? 'Il n’y a pas encore de voix off. Enregistre ta voix (ou place ton fichier son sur la piste Voix), ou choisis « Son des vidéos ».'
        : 'Les vidéos n’ont pas de son (ou il est coupé). Choisis « Voix off ».',
    );
  }
  const ids = [...new Set(segs.map((s) => s.mediaId))];
  const buffers = new Map(await Promise.all(ids.map(async (id) => [id, await mediaAudio(id)] as const)));
  const duration = Math.max(...segs.map((s) => s.end), projectDuration(project));
  const mix = await renderMix(project, duration, buffers, { sampleRate: SAMPLE_RATE, channels: 1, ...mixOpts });
  const audio = mix.getChannelData(0).slice();
  let energy = 0;
  for (let i = 0; i < audio.length; i += 8) energy = Math.max(energy, Math.abs(audio[i] ?? 0));
  if (energy < 0.003) throw new NoSpeechError('Aucun son n’a été détecté. Vérifie le volume de la voix ou des vidéos.');
  if (signal.aborted) throw new CancelledError();

  const w = getWorker();
  const result = await new Promise<{ text: string; words: Word[]; language: Language | null }>((resolve, reject) => {
    const onAbort = () => {
      resetWorker();
      reject(new CancelledError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    w.onerror = (e) => {
      signal.removeEventListener('abort', onAbort);
      resetWorker();
      reject(new Error(e.message || 'Le module de sous-titres a planté.'));
    };
    w.onmessage = (ev: MessageEvent<WorkerMessage>) => {
      const m = ev.data;
      switch (m.type) {
        case 'loading':
          onStatus({ stage: 'telechargement', progress: m.progress, loaded: m.loaded, total: m.total });
          break;
        case 'ready':
          onStatus({ stage: 'transcription', device: m.device });
          break;
        case 'transcribing':
          break;
        case 'result':
          signal.removeEventListener('abort', onAbort);
          resolve({
            text: m.text,
            language: m.language,
            words: m.chunks.map((c) => ({
              text: c.text,
              start: c.timestamp[0],
              end: c.timestamp[1] ?? c.timestamp[0] + 0.3,
            })),
          });
          break;
        case 'error':
          signal.removeEventListener('abort', onAbort);
          reject(new Error(m.message));
          break;
      }
    };
    w.postMessage({ type: 'transcribe', audio, language: opts.language, model: opts.model }, [audio.buffer]);
  });

  const cues = buildCues(mergeWordPieces(result.words));
  if (cues.length === 0) throw new NoSpeechError('Aucune parole n’a été reconnue dans ce son.');
  const language = opts.language ?? result.language ?? detectLanguage(result.text);
  return { cues, language };
}
