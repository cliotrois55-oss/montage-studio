import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { ASPECTS } from '../lib/project';
import { FPS } from '../lib/timecode';
import { projectDuration, videoClipAt } from '../lib/timeline';
import type { Project } from '../lib/types';
import { audioSegments, renderMix } from './audioGraph';
import { CancelledError, getFFmpeg, runFFmpeg } from './ffmpeg';
import { mediaAudio, mediaUrl } from './mediaCache';
import { drawFrame, ensureFonts } from './render';
import { createHiddenVideo, disposeVideo } from './videoHost';

/**
 * Export image par image : chaque image est composée sur un canvas avec la même fonction
 * que l'aperçu, puis encodée en H.264 (WebCodecs) ; le son est mixé hors ligne puis encodé en AAC.
 */

export const SAMPLE_RATE = 48000;
const CHANNELS = 2;
const VIDEO_BITRATE = 10_000_000;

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

const H264_CANDIDATES = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.640033', 'avc1.42001f'];

/** Interrupteurs réservés aux tests de bout en bout, pour exercer les replis ffmpeg. */
const testFlag = (name: string): boolean => (globalThis as unknown as Record<string, unknown>)[name] === true;

async function pickVideoCodec(width: number, height: number): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || testFlag('__MONTAGE_NO_WEBCODECS__')) return null;
  for (const codec of H264_CANDIDATES) {
    for (const hardwareAcceleration of ['no-preference', 'prefer-software'] as const) {
      const config: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate: VIDEO_BITRATE,
        framerate: FPS,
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

/** Lecteurs vidéo dédiés à l'export, un par rush, positionnés image par image. */
class FrameSeeker {
  private videos = new Map<string, HTMLVideoElement>();

  async get(mediaId: string): Promise<HTMLVideoElement> {
    const existing = this.videos.get(mediaId);
    if (existing) return existing;
    const url = await mediaUrl(mediaId);
    if (!url) throw new ExportError('Une vidéo du montage est introuvable.', 'Réimporte le rush manquant puis relance l’export.');
    const v = createHiddenVideo();
    v.src = url;
    await new Promise<void>((resolve, reject) => {
      v.onloadeddata = () => {
        resolve();
      };
      v.onerror = () => {
        reject(new ExportError('Une vidéo du montage n’a pas pu être lue.', 'Réimporte ce rush puis relance l’export.'));
      };
    });
    this.videos.set(mediaId, v);
    return v;
  }

  async seek(mediaId: string, t: number): Promise<HTMLVideoElement> {
    const v = await this.get(mediaId);
    const target = Math.min(Math.max(0, t), Math.max(0, v.duration - 0.001));
    if (Math.abs(v.currentTime - target) > 1e-4 || v.readyState < 2) {
      await new Promise<void>((resolve) => {
        const done = () => {
          v.removeEventListener('seeked', done);
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, 4000);
        v.addEventListener('seeked', done);
        v.currentTime = target;
      });
    }
    return v;
  }

  dispose() {
    for (const v of this.videos.values()) disposeVideo(v);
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
): Promise<ExportResult> {
  const duration = projectDuration(project);
  if (duration <= 0) throw new ExportError('Le montage est vide.', 'Ajoute au moins une vidéo à la timeline.');
  const { width, height } = ASPECTS[project.aspect];
  const totalFrames = Math.max(1, Math.round(duration * FPS));
  const report = (stage: ExportProgress['stage'], progress: number, frame = 0) => {
    onProgress({ stage, progress: Math.min(1, progress), frame, totalFrames });
  };
  report('preparation', 0);
  await ensureFonts();

  // 1. Son : mixage hors ligne identique à l'aperçu
  const ids = [...new Set(audioSegments(project).map((s) => s.mediaId))];
  const buffers = new Map(await Promise.all(ids.map(async (id) => [id, await mediaAudio(id)] as const)));
  assertNotAborted(signal);
  const mix = await renderMix(project, totalFrames / FPS, buffers, { sampleRate: SAMPLE_RATE, channels: CHANNELS });
  assertNotAborted(signal);

  const videoConfig = await pickVideoCodec(width, height);
  if (!videoConfig) {
    return exportWithFFmpeg(project, mix, width, height, totalFrames, report, signal);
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
      await renderFrameAt(ctx, width, height, project, i, seeker);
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
  frameIndex: number,
  seeker: FrameSeeker,
): Promise<void> {
  // Milieu de l'image pour éviter les erreurs d'arrondi aux bords des clips
  const t = frameIndex / FPS;
  const placed = videoClipAt(project.videoClips, t + 1e-6);
  let source: HTMLVideoElement | null = null;
  if (placed) source = await seeker.seek(placed.clip.mediaId, placed.clip.in + (t - placed.start) + 0.25 / FPS);
  drawFrame(ctx, width, height, {
    project,
    time: t,
    source: (clipId) => (placed && clipId === placed.clip.id ? source : null),
  });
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
  width: number,
  height: number,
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
        await renderFrameAt(ctx, width, height, project, s + i, seeker);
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
export function exportFileName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9-_ ]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase();
  return `${base || 'montage'}.mp4`;
}

