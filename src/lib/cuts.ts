import { newId } from './ids';
import { FRAME, snapToFrame } from './timecode';
import { clipLength, layoutVideo, MIN_CLIP, speedOf } from './timeline';
import type { Project, VoiceClip } from './types';

export interface Range {
  start: number;
  end: number;
}

/** Trie, cale sur les images et fusionne des intervalles. */
export function mergeRanges(ranges: readonly Range[]): Range[] {
  const out: Range[] = [];
  const clean = ranges
    .map((r) => ({ start: snapToFrame(Math.max(0, r.start)), end: snapToFrame(r.end) }))
    .filter((r) => r.end - r.start > FRAME / 2)
    .sort((a, b) => a.start - b.start);
  for (const r of clean) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + 1e-6) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

/** Parties de [start, end] qui restent une fois les intervalles retirés. */
export function subtractRanges(start: number, end: number, ranges: readonly Range[]): Range[] {
  const out: Range[] = [];
  let t = start;
  for (const r of ranges) {
    if (r.end <= t || r.start >= end) continue;
    if (r.start > t) out.push({ start: t, end: r.start });
    t = Math.max(t, r.end);
  }
  if (t < end) out.push({ start: t, end });
  return out.filter((r) => r.end - r.start > FRAME / 2);
}

/** Nouvelle position d'un instant une fois les intervalles retirés. */
export function mapTime(t: number, ranges: readonly Range[]): number {
  let removed = 0;
  for (const r of ranges) {
    if (t <= r.start) break;
    removed += Math.min(t, r.end) - r.start;
  }
  return t - removed;
}

/**
 * Retire des passages du montage. Textes, sous-titres, incrustations et repères suivent la vidéo.
 * Avec `cutVoice`, la voix off est coupée aussi ; sinon elle est seulement décalée. La musique reste continue.
 */
export function removeRanges(p: Project, input: readonly Range[], opts: { cutVoice: boolean }): Project {
  const ranges = mergeRanges(input);
  if (!ranges.length) return p;
  const map = (t: number) => mapTime(t, ranges);
  const span = <T extends Range>(c: T): T | null => {
    const start = map(c.start);
    const end = map(c.end);
    return end - start >= MIN_CLIP - 1e-6 ? { ...c, start, end } : null;
  };
  return {
    ...p,
    videoClips: layoutVideo(p.videoClips).flatMap(({ clip, start, end }) =>
      subtractRanges(start, end, ranges).map((r, i) => {
        const s = speedOf(clip);
        const piece = { ...clip, crop: { ...clip.crop }, in: clip.in + (r.start - start) * s, out: clip.in + (r.end - start) * s };
        return i === 0 ? piece : { ...piece, id: newId(), transition: undefined };
      }),
    ),
    voiceClips: p.voiceClips.flatMap((c): VoiceClip[] => {
      if (c.track !== 'voice' || !opts.cutVoice) return [{ ...c, start: map(c.start) }];
      return subtractRanges(c.start, c.start + clipLength(c), ranges).map((r, i) => ({
        ...c,
        id: i === 0 ? c.id : newId(),
        start: map(r.start),
        in: c.in + (r.start - c.start) * speedOf(c),
        out: c.in + (r.end - c.start) * speedOf(c),
      }));
    }),
    overlays: p.overlays?.flatMap((c) => {
      const s = span({ start: c.start, end: c.start + clipLength(c) });
      return s ? [{ ...c, start: s.start, out: c.in + (s.end - s.start) * speedOf(c) }] : [];
    }),
    textClips: p.textClips.map(span).filter((c) => c !== null),
    markers: p.markers?.filter((m) => !ranges.some((r) => m.t > r.start && m.t < r.end)).map((m) => ({ ...m, t: map(m.t) })),
    subtitles: {
      ...p.subtitles,
      cues: p.subtitles.cues.flatMap((c) => {
        const s = span(c);
        if (!s) return [];
        const words = c.words.map((w) => ({ ...w, start: map(w.start), end: map(w.end) })).filter((w) => w.end - w.start > 0.02);
        return words.length ? [{ ...s, words }] : [];
      }),
    },
  };
}

/** Retire des passages d'une prise de voix et recolle les morceaux. Les intervalles sont en temps du fichier. */
export function tightenVoice(clip: VoiceClip, silences: readonly Range[]): VoiceClip[] {
  let t = clip.start;
  return subtractRanges(clip.in, clip.out, silences).map((r, i) => {
    const piece = { ...clip, id: i === 0 ? clip.id : newId(), start: t, in: r.start, out: r.end };
    t += clipLength(piece);
    return piece;
  });
}

/** Cale chaque coupe de la piste vidéo sur le temps fort le plus proche, en rognant ou rallongeant la fin des clips. */
export function alignCutsToBeats(p: Project, beats: readonly number[], maxShift = 0.6): Project {
  if (!beats.length) return p;
  let t = 0;
  const clips = p.videoClips.map((c, i) => {
    const end = t + clipLength(c);
    const media = p.media.find((m) => m.id === c.mediaId);
    let next = c;
    if (i < p.videoClips.length - 1) {
      const beat = beats.reduce((best, b) => (Math.abs(b - end) < Math.abs(best - end) ? b : best), Infinity);
      const target = snapToFrame(beat);
      const out = c.in + (target - t) * speedOf(c);
      if (Math.abs(target - end) <= maxShift && target - t >= MIN_CLIP && out <= (media?.duration ?? c.out)) next = { ...c, out };
    }
    t += clipLength(next);
    return next;
  });
  return { ...p, videoClips: clips };
}
