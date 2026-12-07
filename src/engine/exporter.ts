import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { ASPECTS } from '../lib/project';
import { sceneAt, sceneLayers } from '../lib/scene';
import { projectDuration } from '../lib/timeline';
import type { Project } from '../lib/types';
import { audioSegments, renderMix } from './audioGraph';
import { CancelledError, getFFmpeg, runFFmpeg } from './ffmpeg';
import { prepareAudio } from './audioPrep';
import { loadImage } from './imageCache';
import { mediaUrl } from './mediaCache';
import { drawFrame, ensureFonts, type FrameSource } from './render';
import { FrameVideo } from './seekVideo';

/**
 * Export image par image : chaque image est composée sur un canvas avec la même fonction
 * que l'aperçu, puis encodée en H.264 (WebCodecs) ; le son est mixé hors ligne puis encodé en AAC.
 */

export const SAMPLE_RATE = 48000;
const CHANNELS = 2;

export type ExportSize = '720' | '1080' | '2160';
export type ExportQuality = 'legere' | 'standard' | 'haute';

export interface ExportSettings {
  size: ExportSize;
  fps: 24 | 25 | 30 | 60;
  quality: ExportQuality;
}

export const DEFAULT_EXPORT: ExportSettings = { size: '1080', fps: 30, quality: 'standard' };

/** Dimensions (paires) et débit pour des réglages donnés. */
export function exportFormat(project: Pick<Project, 'aspect'>, s: ExportSettings): { width: number; height: number; bitrate: number; fps: number } {
  const base = ASPECTS[project.aspect];
  const k = { '720': 2 / 3, '1080': 1, '2160': 2 }[s.size];
  const even = (n: number) => Math.round((n * k) / 2) * 2;
  const mbps = 10 * { '720': 0.5, '1080': 1, '2160': 3.2 }[s.size] * { legere: 0.45, standard: 1, haute: 1.8 }[s.quality] * (s.fps === 60 ? 1.5 : 1);
  return { width: even(base.width), height: even(base.height), bitrate: Math.round(mbps * 1e6), fps: s.fps };
}

interface Format {
  width: number;
  height: number;
  bitrate: number;
  fps: number;
}

export interface ExportProgress {
  stage: 'preparation' | 'images' | 'son' | 'finalisation';
  /** 0..1 sur l'ensemble de l'export */
  progress: number;
  frame: number;
  totalFrames: number;
}

export class ExportError extends Error {
  constructor(
    message: string,
    readonly help: string,
  ) {
    super(message);
    this.name = 'ExportError';
  }
}

export interface ExportResult {
  blob: Blob;
  width: number;
  height: number;
  duration: number;
  method: 'webcodecs' | 'webcodecs+ffmpeg' | 'ffmpeg';
}

const H264_CANDIDATES = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.64002a', 'avc1.640033', 'avc1.640034', 'avc1.42001f'];

/** Interrupteurs réservés aux tests de bout en bout, pour exercer les replis ffmpeg. */
const testFlag = (name: string): boolean => (globalThis as unknown as Record<string, unknown>)[name] === true;

async function pickVideoCodec({ width, height, bitrate, fps }: Format): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || testFlag('__MONTAGE_NO_WEBCODECS__')) return null;
  for (const codec of H264_CANDIDATES) {
    for (const hardwareAcceleration of ['no-preference', 'prefer-software'] as const) {
      const config: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate,
        framerate: fps,
        hardwareAcceleration,
        avc: { format: 'avc' },
      };
      try {
        const r = await VideoEncoder.isConfigSupported(config);
        if (r.supported) return config;
      } catch {
        // configuration refusée, on essaie la suivante
      }
    }
  }
  return null;
}

async function aacSupported(): Promise<boolean> {
  if (typeof AudioEncoder === 'undefined' || testFlag('__MONTAGE_NO_AAC__')) return false;
  try {
    const r = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate: SAMPLE_RATE,
      numberOfChannels: CHANNELS,
      bitrate: 192_000,
    });
    return r.supported === true;
  } catch {
    return false;
  }
}

/** Lecteurs vidéo dédiés à l'export, positionnés image par image (deux pour un rush vu deux fois à la fois). */
class FrameSeeker {
  private videos = new Map<string, FrameVideo>();

  async seek(mediaId: string, t: number, copy = 0): Promise<HTMLVideoElement> {
    const key = `${mediaId}#${copy}`;
    let video = this.videos.get(key);
    if (!video) {
      const url = await mediaUrl(mediaId);
      if (!url) throw new ExportError('Une vidéo du montage est introuvable.', 'Réimporte le rush manquant puis relance l’export.');
      video = new FrameVideo(url);
      this.videos.set(key, video);
    }
    try {
      return await video.seek(t);
    } catch {
      throw new ExportError('Une vidéo du montage n’a pas pu être lue.', 'Réimporte ce rush puis relance l’export.');
    }
  }

  dispose() {
    for (const v of this.videos.values()) v.dispose();
    this.videos.clear();
  }
}

function throwIfFailed(f: { error: Error | null }): void {
  if (f.error) throw f.error;
}

function assertNotAborted(signal: AbortSignal) {
  if (signal.aborted) throw new CancelledError();
}

/** Encode un AudioBuffer en WAV PCM 16 bits (repli ffmpeg). */
export function audioBufferToWav(buffer: AudioBuffer): Uint8Array {
  const channels = buffer.numberOfChannels;
  const length = buffer.length;
  const bytes = 44 + length * channels * 2;
  const out = new DataView(new ArrayBuffer(bytes));
  const write = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i));
  };
  write(0, 'RIFF');
  out.setUint32(4, bytes - 8, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, channels, true);
  out.setUint32(24, buffer.sampleRate, true);
  out.setUint32(28, buffer.sampleRate * channels * 2, true);
  out.setUint16(32, channels * 2, true);
  out.setUint16(34, 16, true);
  write(36, 'data');
  out.setUint32(40, length * channels * 2, true);
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < channels; c++) {
      const s = Math.max(-1, Math.min(1, data[c]?.[i] ?? 0));
      out.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return new Uint8Array(out.buffer);
}

export async function exportProject(
  project: Project,
  onProgress: (p: ExportProgress) => void,
  signal: AbortSignal,
  settings: ExportSettings = DEFAULT_EXPORT,
): Promise<ExportResult> {
  const duration = projectDuration(project);
  if (duration <= 0) throw new ExportError('Le montage est vide.', 'Ajoute au moins une vidéo à la timeline.');
  const format = exportFormat(project, settings);
  const { width, height, fps: FPS } = format;
  const totalFrames = Math.max(1, Math.round(duration * FPS));
  const report = (stage: ExportProgress['stage'], progress: number, frame = 0) => {
    onProgress({ stage, progress: Math.min(1, progress), frame, totalFrames });
  };
  report('preparation', 0);
  await ensureFonts(project);

  // 1. Son : mixage hors ligne identique à l'aperçu
  const buffers = await prepareAudio(audioSegments(project));
  assertNotAborted(signal);
  const mix = await renderMix(project, totalFrames / FPS, buffers, { sampleRate: SAMPLE_RATE, channels: CHANNELS });
  assertNotAborted(signal);

  const videoConfig = await pickVideoCodec(format);
  if (!videoConfig) {
    return exportWithFFmpeg(project, mix, format, totalFrames, report, signal);
  }
  const useAac = await aacSupported();

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width, height, frameRate: FPS },
    ...(useAac ? { audio: { codec: 'aac' as const, numberOfChannels: CHANNELS, sampleRate: SAMPLE_RATE } } : {}),
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  const failure: { error: Error | null } = { error: null };
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (e) => {
      failure.error = e;
    },
  });
  videoEncoder.configure(videoConfig);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new ExportError('Le navigateur refuse de créer l’image d’export.', 'Ferme d’autres onglets et réessaie.');
  const seeker = new FrameSeeker();

  try {
    // 2. Images
    for (let i = 0; i < totalFrames; i++) {
      assertNotAborted(signal);
      throwIfFailed(failure);
      await renderFrameAt(ctx, width, height, project, i / FPS, FPS, seeker);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      videoEncoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
      frame.close();
      while (videoEncoder.encodeQueueSize > 6) {
        await new Promise((r) => setTimeout(r, 4));
        throwIfFailed(failure);
      }
      if (i % 3 === 0) report('images', (i / totalFrames) * 0.88, i);
    }
    await videoEncoder.flush();
    throwIfFailed(failure);

    // 3. Son
    report('son', 0.9, totalFrames);
    if (useAac) await encodeAac(muxer, mix, signal);
    assertNotAborted(signal);

    muxer.finalize();
    const mp4 = new Blob([target.buffer], { type: 'video/mp4' });
    if (useAac) {
      report('finalisation', 1, totalFrames);
      return { blob: mp4, width, height, duration: totalFrames / FPS, method: 'webcodecs' };
    }

    // 4. Pas d'encodeur AAC dans ce navigateur : ffmpeg ajoute le son
    report('finalisation', 0.93, totalFrames);
    const ff = await getFFmpeg();
    await ff.writeFile('video.mp4', new Uint8Array(target.buffer));
    await ff.writeFile('audio.wav', audioBufferToWav(mix));
    await runFFmpeg(
      ['-i', 'video.mp4', '-i', 'audio.wav', '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', 'final.mp4'],
      (p) => {
        report('finalisation', 0.93 + p * 0.07, totalFrames);
      },
      signal,
    );
    const out = await ff.readFile('final.mp4');
    await Promise.all(['video.mp4', 'audio.wav', 'final.mp4'].map((f) => ff.deleteFile(f).catch(() => undefined)));
    if (typeof out === 'string') throw new Error('Sortie ffmpeg inattendue');
    return { blob: new Blob([out.slice().buffer], { type: 'video/mp4' }), width, height, duration: totalFrames / FPS, method: 'webcodecs+ffmpeg' };
  } finally {
    seeker.dispose();
    if (videoEncoder.state !== 'closed') videoEncoder.close();
  }
}

async function renderFrameAt(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  project: Project,
  t: number,
  fps: number,
  seeker: FrameSeeker,
): Promise<void> {
  const sources = new Map<string, FrameSource | null>();
  const copies = new Map<string, number>();
  // Un soupçon après le début de l'image, pour éviter les erreurs d'arrondi aux bords des clips
  for (const layer of sceneLayers(sceneAt(project, t + 1e-6))) {
    const { mediaId, id } = layer.clip;
    if (project.media.find((m) => m.id === mediaId)?.kind === 'image') {
      sources.set(id, await loadImage(mediaId));
      continue;
    }
    const copy = copies.get(mediaId) ?? 0;
    copies.set(mediaId, copy + 1);
    sources.set(id, await seeker.seek(mediaId, layer.src + 0.25 / fps, copy));
  }
  if (project.watermark?.mediaId) await loadImage(project.watermark.mediaId);
  drawFrame(ctx, width, height, { project, time: t + 1e-6, source: (clipId) => sources.get(clipId) ?? null });
}

/** Compose une seule image du montage (couverture, image fixe). */
export async function renderStillCanvas(project: Project, time: number): Promise<HTMLCanvasElement> {
  const { width, height } = ASPECTS[project.aspect];
  await ensureFonts(project);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new ExportError('Le navigateur refuse de créer l’image.', 'Ferme d’autres onglets et réessaie.');
  const seeker = new FrameSeeker();
  try {
    await renderFrameAt(ctx, width, height, project, Math.max(0, Math.min(time, projectDuration(project) - 0.02)), 30, seeker);
  } finally {
    seeker.dispose();
  }
  return canvas;
}

/** Image d'un rush à un instant donné, dans sa définition d'origine (arrêt sur image). */
export async function grabFrame(mediaId: string, src: number): Promise<Blob> {
  const seeker = new FrameSeeker();
  try {
    const v = await seeker.seek(mediaId, src);
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext('2d')?.drawImage(v, 0, 0);
    return await canvasBlob(canvas);
  } finally {
    seeker.dispose();
  }
}

export async function canvasBlob(canvas: HTMLCanvasElement, type = 'image/jpeg'): Promise<Blob> {
  const blob = await new Promise<Blob | null>((r) => {
    canvas.toBlob(r, type, 0.94);
  });
  if (!blob) throw new ExportError('Mémoire insuffisante pour créer l’image.', 'Ferme d’autres onglets puis réessaie.');
  return blob;
}

/** Exporte seulement le son du montage, en MP3. */
export async function exportAudio(project: Project, signal: AbortSignal, onProgress?: (p: number) => void): Promise<Blob> {
  const duration = projectDuration(project);
  if (duration <= 0) throw new ExportError('Le montage est vide.', 'Ajoute une vidéo ou un son à la timeline.');
  const mix = await renderMix(project, duration, await prepareAudio(audioSegments(project)), { sampleRate: SAMPLE_RATE, channels: CHANNELS });
  assertNotAborted(signal);
  const ff = await getFFmpeg();
  await ff.writeFile('son.wav', audioBufferToWav(mix));
  await runFFmpeg(['-i', 'son.wav', '-c:a', 'libmp3lame', '-b:a', '192k', 'son.mp3'], onProgress, signal);
  const out = await ff.readFile('son.mp3');
  await Promise.all(['son.wav', 'son.mp3'].map((f) => ff.deleteFile(f).catch(() => undefined)));
  if (typeof out === 'string') throw new Error('Sortie ffmpeg inattendue');
  return new Blob([out.slice().buffer], { type: 'audio/mpeg' });
}

async function encodeAac(muxer: Muxer<ArrayBufferTarget>, mix: AudioBuffer, signal: AbortSignal): Promise<void> {
  const failure: { error: Error | null } = { error: null };
  const enc = new AudioEncoder({
    output: (chunk, meta) => {
      muxer.addAudioChunk(chunk, meta);
    },
    error: (e) => {
      failure.error = e;
    },
  });
  enc.configure({ codec: 'mp4a.40.2', sampleRate: SAMPLE_RATE, numberOfChannels: CHANNELS, bitrate: 192_000 });
  try {
    const block = SAMPLE_RATE; // 1 s par bloc
    const chans = Array.from({ length: CHANNELS }, (_, c) => mix.getChannelData(Math.min(c, mix.numberOfChannels - 1)));
    for (let start = 0; start < mix.length; start += block) {
      assertNotAborted(signal);
      throwIfFailed(failure);
      const n = Math.min(block, mix.length - start);
      const planar = new Float32Array(n * CHANNELS);
      chans.forEach((data, c) => {
        planar.set(data.subarray(start, start + n), c * n);
      });
      const data = new AudioData({
        format: 'f32-planar',
        sampleRate: SAMPLE_RATE,
        numberOfFrames: n,
        numberOfChannels: CHANNELS,
        timestamp: Math.round((start / SAMPLE_RATE) * 1e6),
        data: planar,
      });
      enc.encode(data);
      data.close();
    }
    await enc.flush();
    throwIfFailed(failure);
  } finally {
    if (enc.state !== 'closed') enc.close();
  }
}

/**
 * Repli sans WebCodecs : les images sont encodées en JPEG puis assemblées par ffmpeg.wasm
 * par tranches de 5 secondes pour limiter la mémoire.
 */
async function exportWithFFmpeg(
  project: Project,
  mix: AudioBuffer,
  { width, height, fps: FPS }: Format,
  totalFrames: number,
  report: (stage: ExportProgress['stage'], progress: number, frame?: number) => void,
  signal: AbortSignal,
): Promise<ExportResult> {
  const ff = await getFFmpeg();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new ExportError('Le navigateur refuse de créer l’image d’export.', 'Ferme d’autres onglets et réessaie.');
  const seeker = new FrameSeeker();
  const chunk = FPS * 5;
  const parts: string[] = [];
  try {
    for (let s = 0; s < totalFrames; s += chunk) {
      const n = Math.min(chunk, totalFrames - s);
      for (let i = 0; i < n; i++) {
        assertNotAborted(signal);
        await renderFrameAt(ctx, width, height, project, (s + i) / FPS, FPS, seeker);
        const blob = await new Promise<Blob | null>((r) => {
          canvas.toBlob(r, 'image/jpeg', 0.92);
        });
        if (!blob) throw new ExportError('Mémoire insuffisante pendant l’export.', 'Ferme d’autres onglets puis relance l’export.');
        await ff.writeFile(`f${String(i).padStart(4, '0')}.jpg`, new Uint8Array(await blob.arrayBuffer()));
        report('images', ((s + i) / totalFrames) * 0.85, s + i);
      }
      const part = `part${parts.length}.ts`;
      await runFFmpeg(
        ['-framerate', String(FPS), '-i', 'f%04d.jpg', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-pix_fmt', 'yuv420p', part],
        undefined,
        signal,
      );
      for (let i = 0; i < n; i++) await ff.deleteFile(`f${String(i).padStart(4, '0')}.jpg`).catch(() => undefined);
      parts.push(part);
    }
    report('son', 0.88, totalFrames);
    await ff.writeFile('audio.wav', audioBufferToWav(mix));
    await ff.writeFile('list.txt', new TextEncoder().encode(parts.map((p) => `file '${p}'`).join('\n')));
    await runFFmpeg(
      ['-f', 'concat', '-safe', '0', '-i', 'list.txt', '-i', 'audio.wav', '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', 'final.mp4'],
      (p) => {
        report('finalisation', 0.9 + p * 0.1, totalFrames);
      },
      signal,
    );
    const out = await ff.readFile('final.mp4');
    if (typeof out === 'string') throw new Error('Sortie ffmpeg inattendue');
    return { blob: new Blob([out.slice().buffer], { type: 'video/mp4' }), width, height, duration: totalFrames / FPS, method: 'ffmpeg' };
  } finally {
    seeker.dispose();
    if (!signal.aborted) {
      for (const f of [...parts, 'audio.wav', 'list.txt', 'final.mp4']) await ff.deleteFile(f).catch(() => undefined);
    }
  }
}

/** Nom de fichier propre pour le téléchargement. */
export function exportFileName(name: string, ext = 'mp4'): string {
  const base = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9-_ ]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase();
  return `${base || 'montage'}.${ext}`;
}

