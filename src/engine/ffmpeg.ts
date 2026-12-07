import type { FFmpeg } from '@ffmpeg/ffmpeg';

/**
 * ffmpeg.wasm mono-thread, auto-hébergé dans /ffmpeg (GitHub Pages ne permet pas COOP/COEP).
 * Chargé uniquement si nécessaire : conversion HEVC/MOV et replis d'export.
 */

let instance: Promise<FFmpeg> | null = null;

export function getFFmpeg(): Promise<FFmpeg> {
  instance ??= (async () => {
    const { FFmpeg } = await import('@ffmpeg/ffmpeg');
    const ff = new FFmpeg();
    const base = new URL(`${import.meta.env.BASE_URL}ffmpeg/`, location.href).href;
    await ff.load({ coreURL: `${base}ffmpeg-core.js`, wasmURL: `${base}ffmpeg-core.wasm` });
    return ff;
  })();
  instance.catch(() => {
    instance = null;
  });
  return instance;
}

/** Arrête ffmpeg en cours (annulation) ; une nouvelle instance sera créée au prochain appel. */
export async function terminateFFmpeg(): Promise<void> {
  const p = instance;
  instance = null;
  if (!p) return;
  try {
    (await p).terminate();
  } catch {
    // déjà arrêté
  }
}

export class CancelledError extends Error {
  constructor() {
    super('Opération annulée');
    this.name = 'CancelledError';
  }
}

/** Exécute une commande ffmpeg avec progression (0..1) et annulation. */
export async function runFFmpeg(
  args: string[],
  onProgress?: (p: number) => void,
  signal?: AbortSignal,
): Promise<FFmpeg> {
  const ff = await getFFmpeg();
  if (signal?.aborted) throw new CancelledError();
  const handler = ({ progress }: { progress: number }) => {
    if (Number.isFinite(progress)) onProgress?.(Math.min(1, Math.max(0, progress)));
  };
  const abort = () => {
    void terminateFFmpeg();
  };
  ff.on('progress', handler);
  signal?.addEventListener('abort', abort);
  try {
    const code = await ff.exec(args);
    if (signal?.aborted) throw new CancelledError();
    if (code !== 0) throw new Error(`ffmpeg a échoué (code ${code})`);
    return ff;
  } catch (e) {
    if (signal?.aborted) throw new CancelledError();
    throw e;
  } finally {
    ff.off('progress', handler);
    signal?.removeEventListener('abort', abort);
  }
}

/** Convertit une vidéo (HEVC, MOV…) en MP4 H.264/AAC lisible partout. */
export async function convertToMp4(file: Blob, onProgress?: (p: number) => void, signal?: AbortSignal): Promise<Blob> {
  const ff = await getFFmpeg();
  const input = 'source.bin';
  await ff.writeFile(input, new Uint8Array(await file.arrayBuffer()));
  try {
    await runFFmpeg(
      [
        '-i', input,
        '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p",
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
        '-c:a', 'aac', '-b:a', '192k',
        '-movflags', '+faststart',
        'converted.mp4',
      ],
      onProgress,
      signal,
    );
    const data = await ff.readFile('converted.mp4');
    await ff.deleteFile('converted.mp4').catch(() => undefined);
    if (typeof data === 'string') throw new Error('Sortie ffmpeg inattendue');
    return new Blob([data.slice().buffer], { type: 'video/mp4' });
  } finally {
    if (!signal?.aborted) await ff.deleteFile(input).catch(() => undefined);
  }
}

/** Convertit un fichier avec ffmpeg et renvoie le résultat (son ou image que le navigateur ne lit pas). */
export async function convertFile(file: Blob, args: string[], output: string, type: string, onProgress?: (p: number) => void, signal?: AbortSignal): Promise<Blob> {
  const ff = await getFFmpeg();
  await ff.writeFile('entree.bin', new Uint8Array(await file.arrayBuffer()));
  try {
    await runFFmpeg(['-i', 'entree.bin', ...args, output], onProgress, signal);
    const data = await ff.readFile(output);
    await ff.deleteFile(output).catch(() => undefined);
    if (typeof data === 'string') throw new Error('Sortie ffmpeg inattendue');
    return new Blob([data.slice().buffer], { type });
  } finally {
    if (!signal?.aborted) await ff.deleteFile('entree.bin').catch(() => undefined);
  }
}
