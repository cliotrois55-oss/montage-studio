import { newId } from '../lib/ids';
import { saveMediaFile } from '../lib/storage';
import type { MediaAsset } from '../lib/types';
import { CancelledError, convertFile, convertToMp4 } from './ffmpeg';
import { declaresSound } from './isoAudio';
import { forgetMedia, mediaAudio, primeMedia, withType } from './mediaCache';
import { createHiddenVideo, disposeVideo, isAppleWebKit } from './videoHost';

export const PEAKS_PER_SECOND = 20;
const THUMB_COUNT = 8;
const THUMB_HEIGHT = 120;

const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', 'mts', 'm2ts', '3gp', '3g2', 'ogv', 'vob', 'mxf', 'divx'];
const AUDIO_EXTS = ['mp3', 'm4a', 'm4b', 'aac', 'wav', 'flac', 'ogg', 'oga', 'opus', 'aif', 'aiff', 'wma', 'amr', 'caf', 'mka', 'ac3'];
const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'svg', 'heic', 'heif', 'tif', 'tiff', 'jfif'];

export const ACCEPTED_MEDIA = ['video/*', 'audio/*', 'image/*', ...[...VIDEO_EXT, ...AUDIO_EXTS, ...IMAGE_EXT, 'srt', 'vtt'].map((e) => `.${e}`)].join(',');

/** Les photos n'ont pas de durée : on leur en donne une très longue, et le clip en prend quelques secondes au milieu. */
export const IMAGE_SPAN = 3600;
export const IMAGE_DEFAULT = 4;

export class UnsupportedFileError extends Error {
  constructor(name: string) {
    super(`« ${name} » n’est ni une vidéo, ni une photo, ni un son.`);
    this.name = 'UnsupportedFileError';
  }
}

export class UndecodableError extends Error {
  constructor(name: string) {
    super(`« ${name} » n’a pas pu être lue, même après conversion.`);
    this.name = 'UndecodableError';
  }
}

const ext = (file: File) => /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? '';

/** Son. Testé avant la vidéo : un .m4a est parfois annoncé « video/mp4 ». */
export function isAudioFile(file: File): boolean {
  return AUDIO_EXTS.includes(ext(file)) || (/^audio\//.test(file.type) && !VIDEO_EXT.includes(ext(file)));
}

export function isImageFile(file: File): boolean {
  return IMAGE_EXT.includes(ext(file)) || /^image\//.test(file.type);
}

export function isVideoFile(file: File): boolean {
  if (isAudioFile(file) || isImageFile(file)) return false;
  return VIDEO_EXT.includes(ext(file)) || /^video\//.test(file.type);
}

export const isSubtitleFile = (file: File): boolean => ['srt', 'vtt'].includes(ext(file));

const baseName = (file: File) => file.name.replace(/\.[^.]+$/, '');

interface Probe {
  video: HTMLVideoElement;
  url: string;
  duration: number;
}

function once(target: EventTarget, events: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    const handlers: [string, () => void][] = [];
    const finish = (name: string) => {
      for (const [ev, h] of handlers) target.removeEventListener(ev, h);
      clearTimeout(timer);
      resolve(name);
    };
    for (const ev of events) {
      const h = () => {
        finish(ev);
      };
      handlers.push([ev, h]);
      target.addEventListener(ev, h);
    }
    const timer = setTimeout(() => {
      finish('timeout');
    }, timeoutMs);
  });
}

/** Vérifie que le navigateur sait décoder l'image de la vidéo. */
async function probe(blob: Blob): Promise<Probe | null> {
  const url = URL.createObjectURL(blob);
  const video = createHiddenVideo();
  video.src = url;
  let ev = await once(video, ['loadeddata', 'error'], 15000);
  // iPhone en mode économie d'énergie : l'image n'est chargée qu'au prochain geste. Safari lit
  // les formats de l'iPhone, on se contente donc des métadonnées (dimensions connues).
  if (ev === 'timeout' && isAppleWebKit() && video.readyState >= 1) ev = 'loadeddata';
  if (ev !== 'loadeddata' || video.videoWidth === 0 || video.videoHeight === 0) {
    release(video, url);
    return null;
  }
  let duration = video.duration;
  if (!Number.isFinite(duration)) {
    // Fichiers WebM sans durée dans l'en-tête
    video.currentTime = 1e7;
    await once(video, ['seeked', 'durationchange'], 5000);
    duration = video.duration;
    video.currentTime = 0;
    await once(video, ['seeked'], 5000);
  }
  if (!Number.isFinite(duration) || duration <= 0) {
    release(video, url);
    return null;
  }
  // Certains codecs non pris en charge donnent des métadonnées mais aucune image : on essaie d'en dessiner une.
  try {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    c.getContext('2d')?.drawImage(video, 0, 0, 16, 16);
  } catch {
    release(video, url);
    return null;
  }
  return { video, url, duration };
}

function release(video: HTMLVideoElement, url: string) {
  disposeVideo(video);
  URL.revokeObjectURL(url);
}

async function thumbnails(video: HTMLVideoElement, duration: number): Promise<string[]> {
  const out: string[] = [];
  const ratio = video.videoWidth / video.videoHeight;
  const canvas = document.createElement('canvas');
  canvas.height = THUMB_HEIGHT;
  canvas.width = Math.max(1, Math.round(THUMB_HEIGHT * ratio));
  const ctx = canvas.getContext('2d');
  if (!ctx) return out;
  const count = duration < 2 ? 1 : THUMB_COUNT;
  for (let i = 0; i < count; i++) {
    const t = Math.min(duration - 0.05, (duration * (i + 0.5)) / count);
    video.currentTime = Math.max(0, t);
    const ev = await once(video, ['seeked', 'error'], 5000);
    if (ev !== 'seeked') break;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    out.push(canvas.toDataURL('image/jpeg', 0.7));
  }
  return out;
}

/** Pics de forme d'onde (0..1), PEAKS_PER_SECOND par seconde. */
export function computePeaks(buffer: AudioBuffer): number[] {
  const n = Math.max(1, Math.ceil(buffer.duration * PEAKS_PER_SECOND));
  const size = Math.max(1, Math.floor(buffer.length / n));
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const peaks: number[] = [];
  let max = 0;
  for (let i = 0; i < n; i++) {
    let peak = 0;
    const start = i * size;
    const end = Math.min(buffer.length, start + size);
    for (const data of channels) {
      for (let j = start; j < end; j += 4) {
        const v = Math.abs(data[j] ?? 0);
        if (v > peak) peak = v;
      }
    }
    peaks.push(peak);
    if (peak > max) max = peak;
  }
  const norm = max > 0 ? 1 / max : 0;
  return peaks.map((p) => Math.round(p * norm * 100) / 100);
}

export interface ImportProgress {
  stage: 'lecture' | 'conversion' | 'analyse' | 'enregistrement';
  progress: number;
}

/** Importe une vidéo : vérification, conversion si besoin, vignettes, forme d'onde, stockage. */
export async function importVideo(
  file: File,
  onProgress: (p: ImportProgress) => void,
  signal?: AbortSignal,
): Promise<MediaAsset> {
  if (!isVideoFile(file) && !isImageFile(file)) throw new UnsupportedFileError(file.name);
  onProgress({ stage: 'lecture', progress: 0 });
  let blob = await withType(file);
  let mimeType = blob.type || 'video/mp4';
  // Interrupteur réservé aux tests : force la conversion ffmpeg comme pour un HEVC illisible
  const forceConvert = (globalThis as unknown as Record<string, unknown>).__MONTAGE_FORCE_CONVERT__ === true;
  let probed = forceConvert ? null : await probe(blob);
  if (!probed) {
    onProgress({ stage: 'conversion', progress: 0 });
    blob = await convertToMp4(
      file,
      (p) => {
        onProgress({ stage: 'conversion', progress: p });
      },
      signal,
    );
    mimeType = 'video/mp4';
    probed = await probe(blob);
    if (!probed) throw new UndecodableError(file.name);
  }
  onProgress({ stage: 'analyse', progress: 0.3 });
  const { video, url, duration } = probed;
  const id = newId();
  try {
    const thumbs = await thumbnails(video, duration);
    onProgress({ stage: 'analyse', progress: 0.7 });
    primeMedia(id, blob);
    let audio = await mediaAudio(id);
    if (!audio && (await declaresSound(blob))) {
      // Image lisible mais son inconnu du navigateur (AC-3 d'un MKV…) : seul le son est converti
      try {
        const fixed = await convertFile(
          blob,
          ['-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-movflags', '+faststart'],
          'sortie.mp4',
          'video/mp4',
          (p) => {
            onProgress({ stage: 'conversion', progress: p });
          },
          signal,
        );
        forgetMedia(id);
        primeMedia(id, fixed);
        audio = await mediaAudio(id);
        blob = fixed;
        mimeType = 'video/mp4';
      } catch (e) {
        // Fichier trop gros pour la conversion : la vidéo est gardée sans son
        if (e instanceof CancelledError) throw e;
      }
    }
    const asset: MediaAsset = {
      id,
      name: baseName(file),
      kind: 'video',
      duration,
      width: video.videoWidth,
      height: video.videoHeight,
      hasAudio: audio !== null && audio.length > 0,
      thumbnails: thumbs,
      peaks: audio ? computePeaks(audio) : [],
      size: blob.size,
      mimeType,
      createdAt: Date.now(),
    };
    onProgress({ stage: 'enregistrement', progress: 0.9 });
    await saveMediaFile(id, blob);
    return asset;
  } finally {
    release(video, url);
  }
}

/** Importe un fichier son (musique, voix enregistrée ailleurs). */
export async function importAudio(file: File, onProgress: (p: ImportProgress) => void, signal?: AbortSignal): Promise<MediaAsset> {
  if (!isAudioFile(file)) throw new UnsupportedFileError(file.name);
  onProgress({ stage: 'analyse', progress: 0.2 });
  const id = newId();
  let blob: Blob = file;
  primeMedia(id, blob);
  let audio = await mediaAudio(id);
  if (!audio || audio.duration <= 0) {
    // Format que le navigateur ne lit pas (WMA, AMR, AIFF, FLAC selon les appareils)
    forgetMedia(id);
    onProgress({ stage: 'conversion', progress: 0 });
    try {
      blob = await convertFile(file, ['-vn', '-c:a', 'aac', '-b:a', '192k'], 'son.m4a', 'audio/mp4', (progress) => {
        onProgress({ stage: 'conversion', progress });
      }, signal);
    } catch (e) {
      if (e instanceof CancelledError) throw e;
      throw new UndecodableError(file.name);
    }
    primeMedia(id, blob);
    audio = await mediaAudio(id);
  }
  if (!audio || audio.duration <= 0) {
    forgetMedia(id);
    throw new UndecodableError(file.name);
  }
  onProgress({ stage: 'enregistrement', progress: 0.8 });
  const asset: MediaAsset = {
    id,
    name: baseName(file),
    kind: 'audio',
    duration: audio.duration,
    width: 0,
    height: 0,
    hasAudio: true,
    thumbnails: [],
    peaks: computePeaks(audio),
    size: blob.size,
    mimeType: blob.type || 'audio/mpeg',
    createdAt: Date.now(),
    imported: true,
  };
  await saveMediaFile(id, blob);
  return asset;
}

/* ---------- Photos ---------- */

async function decodeImage(blob: Blob): Promise<HTMLImageElement | null> {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
    return img.naturalWidth > 0 ? img : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Un GIF est animé s'il contient plusieurs images (blocs de contrôle graphique). */
export async function isAnimatedGif(file: Blob): Promise<boolean> {
  const b = new Uint8Array(await file.arrayBuffer());
  if (b[0] !== 0x47 || b[1] !== 0x49 || b[2] !== 0x46) return false;
  let frames = 0;
  for (let i = 0; i < b.length - 3; i++) if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 2] === 0x04 && ++frames > 1) return true;
  return false;
}

const MAX_IMAGE = 4096;

/** Importe une photo, un logo ou un autocollant. Les GIF animés deviennent des vidéos. */
export async function importImage(file: File, onProgress: (p: ImportProgress) => void, signal?: AbortSignal): Promise<MediaAsset> {
  if (ext(file) === 'gif' && (await isAnimatedGif(file))) return importVideo(file, onProgress, signal);
  onProgress({ stage: 'lecture', progress: 0.1 });
  let blob: Blob = file;
  let img = await decodeImage(blob);
  const heic = ['heic', 'heif'].includes(ext(file)) || /hei[cf]/.test(file.type);
  if (!img) {
    onProgress({ stage: 'conversion', progress: 0.3 });
    try {
      if (heic) {
        const { heicTo } = await import('heic-to');
        blob = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.92 });
      } else {
        blob = await convertFile(file, ['-frames:v', '1'], 'image.png', 'image/png', undefined, signal);
      }
    } catch (e) {
      if (e instanceof CancelledError) throw e;
      throw new UndecodableError(file.name);
    }
    img = await decodeImage(blob);
  }
  if (!img) throw new UndecodableError(file.name);
  onProgress({ stage: 'analyse', progress: 0.6 });
  const draw = (maxSide: number) => {
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
    return c;
  };
  let width = img.naturalWidth;
  let height = img.naturalHeight;
  const svg = ext(file) === 'svg' || file.type === 'image/svg+xml';
  // Photo géante, HEIC ou SVG : enregistrée dans un format que tous les navigateurs relisent
  if (heic || svg || Math.max(width, height) > MAX_IMAGE) {
    const c = draw(svg ? 2048 : MAX_IMAGE);
    const opaque = heic || /jpe?g|jfif/i.test(ext(file));
    const out = await new Promise<Blob | null>((r) => {
      c.toBlob(r, opaque ? 'image/jpeg' : 'image/png', 0.92);
    });
    if (out) {
      blob = out;
      width = c.width;
      height = c.height;
    }
  }
  const id = newId();
  primeMedia(id, blob);
  onProgress({ stage: 'enregistrement', progress: 0.9 });
  await saveMediaFile(id, blob);
  return {
    id,
    name: baseName(file),
    kind: 'image',
    duration: IMAGE_SPAN,
    width,
    height,
    hasAudio: false,
    thumbnails: [draw(160).toDataURL(/jpe?g/.test(blob.type) ? 'image/jpeg' : 'image/png', 0.7)],
    peaks: [],
    size: blob.size,
    mimeType: blob.type || 'image/jpeg',
    createdAt: Date.now(),
  };
}

/** Crée un média audio (prise de voix) à partir d'un enregistrement. */
export async function importVoiceTake(blob: Blob, name: string): Promise<MediaAsset> {
  const id = newId();
  primeMedia(id, blob);
  const audio = await mediaAudio(id);
  if (!audio) throw new Error('La prise de voix est illisible.');
  const asset: MediaAsset = {
    id,
    name,
    kind: 'audio',
    duration: audio.duration,
    width: 0,
    height: 0,
    hasAudio: true,
    thumbnails: [],
    peaks: computePeaks(audio),
    size: blob.size,
    mimeType: blob.type,
    createdAt: Date.now(),
  };
  await saveMediaFile(id, blob);
  return asset;
}
