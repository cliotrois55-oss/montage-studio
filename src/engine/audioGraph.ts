import { scheduleSegment, type AudioSegment } from '../lib/audioEnvelope';
import { clipLength, layoutVideo } from '../lib/timeline';
import type { Project } from '../lib/types';

/** Liste des segments audio du montage (son d'origine + voix). */
export function audioSegments(
  project: Project,
  opts: { original?: boolean; voice?: boolean } = {},
): AudioSegment[] {
  const { original = true, voice = true } = opts;
  const segs: AudioSegment[] = [];
  const mediaById = new Map(project.media.map((m) => [m.id, m]));
  if (original) {
    for (const v of layoutVideo(project.videoClips)) {
      const m = mediaById.get(v.clip.mediaId);
      if (!m?.hasAudio || v.clip.muted) continue;
      const gain = project.audio.originalVolume * v.clip.volume;
      if (gain <= 0) continue;
      segs.push({ start: v.start, end: v.end, sourceIn: v.clip.in, gain, mediaId: v.clip.mediaId });
    }
  }
  if (voice) {
    for (const c of project.voiceClips) {
      const gain = project.audio.voiceVolume * c.volume;
      if (gain <= 0 || clipLength(c) <= 0) continue;
      segs.push({ start: c.start, end: c.start + clipLength(c), sourceIn: c.in, gain, mediaId: c.mediaId });
    }
  }
  return segs;
}

/**
 * Programme la lecture des segments dans un contexte audio (temps réel ou hors ligne).
 * `startAt` est l'heure du contexte correspondant à `from` dans la timeline.
 * Renvoie une fonction d'arrêt.
 */
export function scheduleAudio(
  ctx: BaseAudioContext,
  destination: AudioNode,
  segments: readonly AudioSegment[],
  buffers: ReadonlyMap<string, AudioBuffer | null>,
  from: number,
  startAt: number,
): () => void {
  const nodes: AudioBufferSourceNode[] = [];
  for (const seg of segments) {
    const buffer = buffers.get(seg.mediaId);
    if (!buffer) continue;
    const s = scheduleSegment(seg, from);
    if (!s || s.offset >= buffer.duration) continue;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    const g = gain.gain;
    const first = s.envelope[0];
    g.setValueAtTime(first?.v ?? 0, startAt + (first?.t ?? 0));
    for (const p of s.envelope.slice(1)) g.linearRampToValueAtTime(p.v, startAt + p.t);
    src.connect(gain).connect(destination);
    const duration = Math.min(s.duration, buffer.duration - s.offset);
    src.start(startAt + s.delay, s.offset, duration);
    nodes.push(src);
  }
  return () => {
    for (const n of nodes) {
      try {
        n.stop();
      } catch {
        // déjà arrêté
      }
      n.disconnect();
    }
  };
}

/** Mixe tout le montage hors ligne (export et transcription). */
export async function renderMix(
  project: Project,
  duration: number,
  buffers: ReadonlyMap<string, AudioBuffer | null>,
  opts: { sampleRate: number; channels: number; original?: boolean; voice?: boolean },
): Promise<AudioBuffer> {
  const length = Math.max(1, Math.ceil(duration * opts.sampleRate));
  const ctx = new OfflineAudioContext(opts.channels, length, opts.sampleRate);
  scheduleAudio(ctx, ctx.destination, audioSegments(project, opts), buffers, 0, 0);
  return ctx.startRendering();
}
