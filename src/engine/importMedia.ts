import { newId } from '../lib/ids';
import { saveMediaFile } from '../lib/storage';
import type { MediaAsset } from '../lib/types';
import { convertToMp4 } from './ffmpeg';
import { forgetMedia, mediaAudio, primeMedia } from './mediaCache';
import { createHiddenVideo, disposeVideo, isAppleWebKit } from './videoHost';

export const PEAKS_PER_SECOND = 20;
const THUMB_COUNT = 8;
const THUMB_HEIGHT = 120;

export const ACCEPTED_MEDIA =
  '.mp4,.mov,.m4v,.webm,video/mp4,video/quicktime,video/webm,.mp3,.m4a,.aac,.wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/aac,audio/wav,audio/x-wav';

export class UnsupportedFileError extends Error {
  constructor(name: string) {
    super(`« ${name} » n’est ni une vidéo (MP4, MOV, WebM) ni un son (MP3, M4A, WAV).`);
    this.name = 'UnsupportedFileError';
  }
}

export class UndecodableError extends Error {
  constructor(name: string) {
    super(`« ${name} » n’a pas pu être lue, même après conversion.`);
    this.name = 'UndecodableError';
  }
}

const AUDIO_EXT = /\.(mp3|m4a|aac|wav)$/i;

/** Son (MP3, M4A, AAC, WAV). Testé avant la vidéo : un .m4a est parfois annoncé « video/mp4 ». */
export function isAudioFile(file: File): boolean {
  return AUDIO_EXT.test(file.name) || /^audio\//.test(file.type);
}

export function isVideoFile(file: File): boolean {
  if (isAudioFile(file)) return false;
  return /^video\//.test(file.type) || /\.(mp4|mov|m4v|webm)$/i.test(file.name);
}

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
  if (!isVideoFile(file)) throw new UnsupportedFileError(file.name);
  onProgress({ stage: 'lecture', progress: 0 });
  let blob: Blob = file;
  let mimeType = file.type || 'video/mp4';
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
    const audio = await mediaAudio(id);
    const asset: MediaAsset = {
      id,
      name: file.name.replace(/\.[^.]+$/, ''),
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
export async function importAudio(file: File, onProgress: (p: ImportProgress) => void): Promise<MediaAsset> {
  if (!isAudioFile(file)) throw new UnsupportedFileError(file.name);
  onProgress({ stage: 'analyse', progress: 0.2 });
  const id = newId();
  primeMedia(id, file);
  const audio = await mediaAudio(id);
  if (!audio || audio.duration <= 0) {
    forgetMedia(id);
    throw new UndecodableError(file.name);
  }
  onProgress({ stage: 'enregistrement', progress: 0.8 });
  const asset: MediaAsset = {
    id,
    name: file.name.replace(/\.[^.]+$/, ''),
    kind: 'audio',
    duration: audio.duration,
    width: 0,
    height: 0,
    hasAudio: true,
    thumbnails: [],
    peaks: computePeaks(audio),
    size: file.size,
    mimeType: file.type || 'audio/mpeg',
    createdAt: Date.now(),
    imported: true,
  };
  await saveMediaFile(id, file);
  return asset;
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
