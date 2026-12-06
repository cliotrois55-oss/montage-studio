import { loadMediaFile } from '../lib/storage';

/** URL d'objet et AudioBuffer décodés, mis en cache par média. */

const urls = new Map<string, Promise<string | null>>();
const blobs = new Map<string, Blob>();
const audio = new Map<string, Promise<AudioBuffer | null>>();

let decodeCtx: AudioContext | null = null;

/** Enregistre un fichier tout juste importé, pour éviter de le relire depuis le stockage. */
export function primeMedia(id: string, blob: Blob): void {
  blobs.set(id, blob);
}

export async function mediaBlob(id: string): Promise<Blob | null> {
  const cached = blobs.get(id);
  if (cached) return cached;
  const blob = await loadMediaFile(id);
  if (blob) blobs.set(id, blob);
  return blob;
}

export function mediaUrl(id: string): Promise<string | null> {
  let p = urls.get(id);
  if (!p) {
    p = mediaBlob(id).then((b) => (b ? URL.createObjectURL(b) : null));
    urls.set(id, p);
    void p.then((u) => {
      if (!u) urls.delete(id);
    });
  }
  return p;
}

function getDecodeCtx(): AudioContext {
  decodeCtx ??= new AudioContext({ sampleRate: 48000 });
  return decodeCtx;
}

/** Décode la piste audio d'un média (null s'il n'en a pas ou si le décodage échoue). */
export function mediaAudio(id: string): Promise<AudioBuffer | null> {
  let p = audio.get(id);
  if (!p) {
    p = (async () => {
      const blob = await mediaBlob(id);
      if (!blob) return null;
      try {
        const data = await blob.arrayBuffer();
        return await getDecodeCtx().decodeAudioData(data);
      } catch {
        return null;
      }
    })();
    audio.set(id, p);
  }
  return p;
}

export function forgetMedia(id: string): void {
  void urls.get(id)?.then((u) => {
    if (u) URL.revokeObjectURL(u);
  });
  urls.delete(id);
  blobs.delete(id);
  audio.delete(id);
}

export function forgetAllMedia(): void {
  for (const id of [...urls.keys(), ...blobs.keys()]) forgetMedia(id);
  audio.clear();
}
