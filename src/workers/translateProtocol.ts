export interface TranslateRequest {
  texts: string[];
  from: 'fr' | 'en';
}

export type TranslateMessage =
  | { type: 'loading'; progress: number; loaded: number; total: number }
  | { type: 'progress'; done: number; total: number }
  | { type: 'result'; texts: string[] }
  | { type: 'error'; message: string };

/** Interface commune au vrai worker et à sa doublure de test. */
export interface TranslateWorkerLike {
  postMessage(msg: TranslateRequest): void;
  terminate(): void;
  onmessage: ((ev: MessageEvent<TranslateMessage>) => void) | null;
  onerror: ((ev: ErrorEvent) => void) | null;
}
