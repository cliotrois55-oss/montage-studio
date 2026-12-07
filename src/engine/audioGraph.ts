import { duckEnvelope, heldEnvelopeAt, scheduleSegment, type AudioSegment } from '../lib/audioEnvelope';
import { softLimit } from '../lib/dsp';
import { halfTransition } from '../lib/scene';
import { clipLength, layoutVideo, speedOf, videoDuration } from '../lib/timeline';
import type { MediaAsset, Project } from '../lib/types';
import { segmentKey, type Prepared } from './audioPrep';

/** Fondus de la musique : entrée douce, sortie longue (fin du clip ou fin de la vidéo). */
export const MUSIC_FADE_IN = 0.3;
export const MUSIC_FADE_OUT = 1.5;

export interface MixOptions {
  original?: boolean;
  voice?: boolean;
  music?: boolean;
}

const PEAKS_PER_SECOND = 20;

/** Moments où l'on entend quelque chose dans un segment, d'après la forme d'onde. */
function speechIn(seg: AudioSegment, media: MediaAsset | undefined): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  const speed = seg.speed ?? 1;
  const step = 1 / PEAKS_PER_SECOND;
  for (let t = seg.start; t < seg.end; t += step) {
    const peak = media?.peaks[Math.floor((seg.sourceIn + (t - seg.start) * speed) * PEAKS_PER_SECOND)] ?? 0;
    if (peak < 0.16) continue;
    const last = out[out.length - 1];
    if (last && t - last.end < 0.5) last.end = t + step;
    else out.push({ start: t, end: t + step });
  }
  // Un bruit bref n'est pas de la parole
  return out.filter((r) => r.end - r.start >= 0.15);
}

/** Une voix laisse des blancs ; le vent, la rue ou une musique n'en laissent pas et ne doivent pas faire baisser la musique. */
function looksLikeSpeech(m: MediaAsset | undefined): boolean {
  if (!m?.peaks.length) return false;
  return m.peaks.filter((v) => v < 0.12).length / m.peaks.length > 0.08;
}

/** Liste des segments audio du montage (son d'origine, voix, musique, bruitages). */
export function audioSegments(project: Project, opts: MixOptions = {}): AudioSegment[] {
  const { original = true, voice = true, music = true } = opts;
  const segs: AudioSegment[] = [];
  const mediaById = new Map(project.media.map((m) => [m.id, m]));
  const a = project.audio;
  if (original) {
    const extra = { ...(a.studioOriginal ? { studio: true } : {}), ...(a.normalize ? { normalize: true } : {}) };
    const layout = layoutVideo(project.videoClips);
    layout.forEach((v, i) => {
      const m = mediaById.get(v.clip.mediaId);
      if (!m?.hasAudio || v.clip.muted) return;
      const gain = a.originalVolume * v.clip.volume;
      if (gain <= 0) return;
      const speed = speedOf(v.clip);
      const seg: AudioSegment = { start: v.start, end: v.end, sourceIn: v.clip.in, gain, mediaId: v.clip.mediaId, ...extra };
      if (speed !== 1) seg.speed = speed;
      // Transitions : le son se croise comme l'image, dans la limite de ce que contient le rush
      const before = halfTransition(layout[i - 1], v);
      const next = layout[i + 1];
      const after = halfTransition(v, next);
      const dips = (type: string | undefined) => type === 'noir' || type === 'blanc';
      if (before > 0) {
        const ext = dips(v.clip.transition?.type) ? 0 : Math.min(before, v.clip.in / speed);
        seg.start -= ext;
        seg.sourceIn -= ext * speed;
        seg.fadeIn = before + ext;
      }
      if (after > 0) {
        const ext = dips(next?.clip.transition?.type) ? 0 : Math.max(0, Math.min(after, (m.duration - v.clip.out) / speed));
        seg.end += ext;
        seg.fadeOut = after + ext;
      }
      segs.push(seg);
    });
    for (const o of project.overlays ?? []) {
      const m = mediaById.get(o.mediaId);
      const gain = a.originalVolume * o.volume;
      if (!m?.hasAudio || o.muted || gain <= 0) continue;
      const speed = speedOf(o);
      segs.push({ start: o.start, end: o.start + clipLength(o), sourceIn: o.in, gain, mediaId: o.mediaId, ...(speed !== 1 ? { speed } : {}), ...extra });
    }
  }
  if (voice) {
    for (const c of project.voiceClips) {
      if (c.track !== 'voice') continue;
      const gain = a.voiceVolume * c.volume;
      if (gain <= 0 || clipLength(c) <= 0) continue;
      const speed = speedOf(c);
      segs.push({
        start: c.start,
        end: c.start + clipLength(c),
        sourceIn: c.in,
        gain,
        mediaId: c.mediaId,
        ...(speed !== 1 ? { speed } : {}),
        ...(a.studioVoice ? { studio: true } : {}),
        ...(a.normalize ? { normalize: true } : {}),
      });
    }
  }
  if (music) {
    const voices = new Set(project.voiceClips.filter((c) => c.track === 'voice').map((c) => c.mediaId));
    const talking = segs.filter((s) => voices.has(s.mediaId) || looksLikeSpeech(mediaById.get(s.mediaId)));
    const duck = a.ducking ? duckEnvelope(talking.flatMap((s) => speechIn(s, mediaById.get(s.mediaId)))) : [];
    // La musique s'arrête en fondu à la fin des vidéos, même si le morceau est plus long
    const videoEnd = videoDuration(project.videoClips);
    for (const c of project.voiceClips) {
      if (c.track === 'voice') continue;
      const isMusic = c.track === 'music';
      const gain = (isMusic ? a.musicVolume : 1) * c.volume;
      const end = videoEnd > 0 ? Math.min(c.start + clipLength(c), videoEnd) : c.start + clipLength(c);
      if (gain <= 0 || end - c.start <= 0) continue;
      const speed = speedOf(c);
      segs.push({
        start: c.start,
        end,
        sourceIn: c.in,
        gain,
        mediaId: c.mediaId,
        ...(isMusic ? { fadeIn: MUSIC_FADE_IN, fadeOut: MUSIC_FADE_OUT } : {}),
        ...(speed !== 1 ? { speed } : {}),
        ...(isMusic && duck.length ? { duck } : {}),
      });
    }
  }
  return segs;
}

/** Sortie protégée : au-delà du maximum, le son est arrondi au lieu de saturer. */
export function limiter(ctx: BaseAudioContext, destination: AudioNode): AudioNode {
  const RANGE = 4;
  const input = ctx.createGain();
  input.gain.value = 1 / RANGE;
  const shaper = ctx.createWaveShaper();
  const n = 8193;
  shaper.curve = Float32Array.from({ length: n }, (_, i) => softLimit(((i / (n - 1)) * 2 - 1) * RANGE));
  input.connect(shaper).connect(destination);
  return input;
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
  sounds: ReadonlyMap<string, Prepared | null>,
  from: number,
  startAt: number,
): () => void {
  const nodes: AudioBufferSourceNode[] = [];
  for (const seg of segments) {
    const sound = sounds.get(segmentKey(seg));
    if (!sound) continue;
    const { buffer } = sound;
    const s = scheduleSegment(seg, from);
    if (!s) continue;
    // Le son étiré commence au début du segment ; sinon on lit le fichier à sa position
    const offset = (seg.speed ?? 1) !== 1 ? s.offset - seg.sourceIn : s.offset;
    if (offset >= buffer.duration) continue;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    const g = gain.gain;
    const first = s.envelope[0];
    g.setValueAtTime((first?.v ?? 0) * sound.gain, startAt + (first?.t ?? 0));
    for (const p of s.envelope.slice(1)) g.linearRampToValueAtTime(p.v * sound.gain, startAt + p.t);
    let out: AudioNode = src.connect(gain);
    if (seg.duck) {
      const begin = Math.max(seg.start, from);
      const d = ctx.createGain();
      d.gain.setValueAtTime(heldEnvelopeAt(seg.duck, begin), startAt + begin - from);
      for (const p of seg.duck) if (p.t > begin) d.gain.linearRampToValueAtTime(p.v, startAt + p.t - from);
      out = out.connect(d);
    }
    out.connect(destination);
    const duration = Math.min(s.duration, buffer.duration - offset);
    src.start(startAt + s.delay, offset, duration);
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
  sounds: ReadonlyMap<string, Prepared | null>,
  opts: { sampleRate: number; channels: number } & MixOptions,
): Promise<AudioBuffer> {
  const length = Math.max(1, Math.ceil(duration * opts.sampleRate));
  const ctx = new OfflineAudioContext(opts.channels, length, opts.sampleRate);
  scheduleAudio(ctx, limiter(ctx, ctx.destination), audioSegments(project, opts), sounds, 0, 0);
  return ctx.startRendering();
}
