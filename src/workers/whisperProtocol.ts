/** Messages échangés avec le worker Whisper. */

export type WhisperModel = 'rapide' | 'precis';

export const WHISPER_MODELS: Record<WhisperModel, { id: string; label: string; size: string }> = {
  rapide: { id: 'onnx-community/whisper-base_timestamped', label: 'Rapide', size: '≈ 80 Mo' },
  precis: { id: 'onnx-community/whisper-small_timestamped', label: 'Précis', size: '≈ 250 Mo' },
};

export interface TranscribeRequest {
  type: 'transcribe';
  /** Audio mono 16 kHz */
  audio: Float32Array;
  /** null : détection automatique */
  language: 'fr' | 'en' | null;
  model: WhisperModel;
}

export interface WordChunk {
  text: string;
  timestamp: [number, number | null];
}

export type WorkerMessage =
  | { type: 'loading'; progress: number; loaded: number; total: number }
  | { type: 'ready'; device: 'webgpu' | 'wasm' }
  | { type: 'transcribing' }
  | { type: 'result'; text: string; chunks: WordChunk[]; language: 'fr' | 'en' }
  | { type: 'error'; message: string };

/** Interface minimale commune au vrai worker et à sa doublure de test. */
export interface WhisperWorkerLike {
  postMessage(msg: TranscribeRequest, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((ev: MessageEvent<WorkerMessage>) => void) | null;
  onerror: ((ev: ErrorEvent) => void) | null;
}
