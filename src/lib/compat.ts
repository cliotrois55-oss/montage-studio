/** Vérifie les fonctions indispensables du navigateur. */
export interface Compat {
  ok: boolean;
  missing: string[];
  fastExport: boolean;
  canRecord: boolean;
  isMobile: boolean;
}

export function checkCompat(): Compat {
  const missing: string[] = [];
  if (typeof indexedDB === 'undefined') missing.push('stockage local');
  if (typeof AudioContext === 'undefined' || typeof OfflineAudioContext === 'undefined') missing.push('son (Web Audio)');
  if (typeof Worker === 'undefined') missing.push('Web Workers');
  if (typeof HTMLCanvasElement === 'undefined') missing.push('canvas');
  return {
    ok: missing.length === 0,
    missing,
    fastExport: typeof VideoEncoder !== 'undefined',
    canRecord: typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia,
    isMobile: matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820,
  };
}

export const BROWSER_HELP = 'Utilise Google Chrome ou Microsoft Edge (version récente) sur ordinateur, ou Safari 17 ou plus récent.';
