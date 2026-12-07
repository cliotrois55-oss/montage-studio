import type { Range } from '../lib/cuts';
import { findBeats, findSilences, profiles, profileShift, type SilenceOptions } from '../lib/dsp';
import type { MediaAsset, ShakeTrack } from '../lib/types';
import { monoOf } from './audioPrep';
import { CancelledError } from './ffmpeg';
import { mediaAudio, mediaUrl } from './mediaCache';
import { FrameVideo } from './seekVideo';

export async function mediaSilences(mediaId: string, opts?: SilenceOptions): Promise<Range[]> {
  const audio = await mediaAudio(mediaId);
  return audio ? findSilences(monoOf(audio), audio.sampleRate, opts) : [];
}

export async function mediaBeats(mediaId: string): Promise<{ bpm: number; beats: number[] }> {
  const audio = await mediaAudio(mediaId);
  return audio ? findBeats(monoOf(audio), audio.sampleRate) : { bpm: 0, beats: [] };
}

const SHAKE_FPS = 15;

/** Mesure le tremblement d'un rush en comparant des images réduites. */
export async function measureShake(media: MediaAsset, onProgress: (p: number) => void, signal: AbortSignal): Promise<ShakeTrack> {
  const url = await mediaUrl(media.id);
  if (!url) throw new Error('Rush introuvable');
  const source = new FrameVideo(url);
  try {
    let v = await source.load();
    const w = 192;
    const h = Math.max(48, Math.round((w * v.videoHeight) / v.videoWidth));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas indisponible');
    const n = Math.max(1, Math.floor(media.duration * SHAKE_FPS));
    const x = [0];
    const y = [0];
    let prev: ReturnType<typeof profiles> | null = null;
    for (let i = 0; i < n; i++) {
      if (signal.aborted) throw new CancelledError();
      v = await source.seek(i / SHAKE_FPS + 0.01);
      ctx.drawImage(v, 0, 0, w, h);
      const cur = profiles(ctx.getImageData(0, 0, w, h).data, w, h);
      if (prev) {
        x.push((x[x.length - 1] ?? 0) + profileShift(prev.cols, cur.cols, 16) / w);
        y.push((y[y.length - 1] ?? 0) + profileShift(prev.rows, cur.rows, 16) / h);
      }
      prev = cur;
      if (i % 5 === 0) onProgress(i / n);
    }
    const round = (a: number[]) => a.map((value) => Math.round(value * 1e4) / 1e4);
    return { fps: SHAKE_FPS, x: round(x), y: round(y) };
  } finally {
    source.dispose();
  }
}
