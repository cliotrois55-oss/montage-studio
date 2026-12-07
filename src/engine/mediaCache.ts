import { loadMediaFile } from '../lib/storage';
import { aacTrackToMp4, readAacTrack } from './isoAudio';

/** URL d'objet et AudioBuffer décodés, mis en cache par média. */

const urls = new Map<string, Promise<string | null>>();
const blobs = new Map<string, Blob>();
const audio = new Map<string, Promise<AudioBuffer | null>>();

let decodeCtx: AudioContext | null = null;

/** Enregistre un fichier tout juste importé, pour éviter de le relire depuis le stockage. */
export function primeMedia(id: string, blob: Blob): void {
  blobs.set(id, blob);
}

/**
 * Annonce le type d'un fichier vidéo qui n'en a pas (tous les fichiers relus depuis OPFS).
 * Sans lui, Safari sur iPhone met des secondes à se déplacer dans la vidéo, ou ne la charge jamais.
 */
export async function withType(blob: Blob): Promise<Blob> {
  if (blob.type) return blob;
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const ascii = String.fromCharCode(...b.subarray(4, 8));
  const type = ['ftyp', 'moov', 'mdat', 'wide', 'free'].includes(ascii) ? 'video/mp4' : b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 ? 'video/webm' : '';
  return type ? blob.slice(0, blob.size, type) : blob;
}

export async function mediaBlob(id: string): Promise<Blob | null> {
  const cached = blobs.get(id);
  if (cached) return cached;
  const stored = await loadMediaFile(id);
  const blob = stored && (await withType(stored));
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

/** Retire l'amorce du début d'un son décodé. */
function trimStart(ctx: BaseAudioContext, buf: AudioBuffer, seconds: number): AudioBuffer {
  const skip = Math.round(seconds * buf.sampleRate);
  if (skip <= 0 || skip >= buf.length) return buf;
  const out = ctx.createBuffer(buf.numberOfChannels, buf.length - skip, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(skip), c);
  return out;
}

/** Décode la piste audio d'un média (null s'il n'en a pas ou si le décodage échoue). */
export function mediaAudio(id: string): Promise<AudioBuffer | null> {
  let p = audio.get(id);
  if (!p) {
    p = (async () => {
      const blob = await mediaBlob(id);
      if (!blob) return null;
      // Son AAC d'un MP4/MOV : extrait seul (indispensable pour les MOV sur Safari, et plus léger en mémoire)
      const track = await readAacTrack(blob);
      if (track) {
        try {
          const ctx = getDecodeCtx();
          return trimStart(ctx, await ctx.decodeAudioData(await aacTrackToMp4(blob, track)), track.skip);
        } catch {
          // on retente avec le fichier entier
        }
      }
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
