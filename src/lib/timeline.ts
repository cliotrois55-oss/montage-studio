import { FRAME, snapToFrame } from './timecode';
import type { OverlayClip, Project, SubtitleCue, TextClip, VideoClip, VoiceClip } from './types';
import { newId } from './ids';

/** Durée minimale d'un clip après rognage ou coupe (3 images). */
export const MIN_CLIP = 3 * FRAME;

export interface PlacedVideoClip {
  clip: VideoClip;
  index: number;
  start: number;
  end: number;
}

export const speedOf = (c: { speed?: number }): number => c.speed ?? 1;

/** Durée d'un clip sur la timeline (tient compte de la vitesse). */
export const clipLength = (c: { in: number; out: number; speed?: number }): number => Math.max(0, c.out - c.in) / speedOf(c);

/** Positionne les clips vidéo bout à bout (piste magnétique). */
export function layoutVideo(clips: readonly VideoClip[]): PlacedVideoClip[] {
  let t = 0;
  return clips.map((clip, index) => {
    const start = t;
    t += clipLength(clip);
    return { clip, index, start, end: t };
  });
}

export function videoDuration(clips: readonly VideoClip[]): number {
  return clips.reduce((sum, c) => sum + clipLength(c), 0);
}

/** Durée totale du montage : la piste vidéo fait foi, sinon le dernier élément. */
export function projectDuration(p: Pick<Project, 'videoClips' | 'voiceClips' | 'textClips' | 'subtitles' | 'overlays'>): number {
  const v = videoDuration(p.videoClips);
  if (v > 0) return v;
  let end = 0;
  for (const c of p.voiceClips) end = Math.max(end, c.start + clipLength(c));
  for (const c of p.overlays ?? []) end = Math.max(end, c.start + clipLength(c));
  for (const c of p.textClips) end = Math.max(end, c.end);
  for (const c of p.subtitles.cues) end = Math.max(end, c.end);
  return end;
}

/** Clip vidéo visible à l'instant t (fin exclue). */
export function videoClipAt(clips: readonly VideoClip[], t: number): PlacedVideoClip | null {
  for (const placed of layoutVideo(clips)) {
    if (t >= placed.start - 1e-9 && t < placed.end - 1e-9) return placed;
  }
  return null;
}

/** Coupe le clip vidéo sous la tête de lecture. Renvoie null si la coupe est impossible. */
export function splitVideoAt(
  clips: readonly VideoClip[],
  t: number,
): { clips: VideoClip[]; leftId: string; rightId: string } | null {
  const time = snapToFrame(t);
  const placed = videoClipAt(clips, time);
  if (!placed) return null;
  const offset = time - placed.start;
  if (offset < MIN_CLIP - 1e-9 || placed.end - time < MIN_CLIP - 1e-9) return null;
  const cut = placed.clip.in + offset * speedOf(placed.clip);
  const left: VideoClip = { ...placed.clip, out: cut };
  const right: VideoClip = { ...placed.clip, id: newId(), in: cut, crop: { ...placed.clip.crop }, transition: undefined };
  const next = [...clips];
  next.splice(placed.index, 1, left, right);
  return { clips: next, leftId: left.id, rightId: right.id };
}

/**
 * Rogne le début ou la fin d'un clip vidéo.
 * `delta` est le déplacement de la poignée en secondes (positif = vers la droite).
 */
export function trimVideoClip<T extends VideoClip>(clip: T, edge: 'start' | 'end', delta: number, mediaDuration: number): T {
  const speed = speedOf(clip);
  const min = MIN_CLIP * speed;
  if (edge === 'start') {
    const nextIn = clamp(snapToFrame(clip.in + delta * speed), 0, clip.out - min);
    return { ...clip, in: Math.max(0, nextIn) };
  }
  const nextOut = clamp(snapToFrame(clip.out + delta * speed), clip.in + min, mediaDuration);
  return { ...clip, out: Math.min(mediaDuration, nextOut) };
}

/** Déplace un clip vidéo de `from` à `to` (indices dans la liste finale). */
export function moveVideoClip(clips: readonly VideoClip[], from: number, to: number): VideoClip[] {
  if (from < 0 || from >= clips.length) return [...clips];
  const target = clamp(to, 0, clips.length - 1);
  const next = [...clips];
  const [item] = next.splice(from, 1);
  if (!item) return [...clips];
  next.splice(target, 0, item);
  return next;
}

/** Indice d'insertion d'un clip glissé, selon la position `centerTime` (secondes) du pointeur. */
export function reorderTargetIndex(clips: readonly VideoClip[], from: number, centerTime: number): number {
  const others = layoutVideo(clips.filter((_, i) => i !== from));
  let index = 0;
  for (const p of others) {
    if (centerTime > (p.start + p.end) / 2) index = p.index + 1;
  }
  return index;
}

export function duplicateVideoClip(clips: readonly VideoClip[], id: string): { clips: VideoClip[]; newId: string } | null {
  const index = clips.findIndex((c) => c.id === id);
  const clip = clips[index];
  if (!clip) return null;
  const copy: VideoClip = { ...clip, id: newId(), crop: { ...clip.crop } };
  const next = [...clips];
  next.splice(index + 1, 0, copy);
  return { clips: next, newId: copy.id };
}

/* ---------- Clips libres (voix, texte, sous-titres) ---------- */

/** Aimante `value` sur le point le plus proche si la distance est inférieure au seuil. */
export function snap(value: number, points: readonly number[], threshold: number): { value: number; snapped: number | null } {
  let best: number | null = null;
  let bestDist = threshold;
  for (const p of points) {
    const d = Math.abs(p - value);
    if (d <= bestDist) {
      best = p;
      bestDist = d;
    }
  }
  return best === null ? { value, snapped: null } : { value: best, snapped: best };
}

/**
 * Aimante un intervalle [start, start+length] déplacé : le début ou la fin s'accroche au point le plus proche.
 */
export function snapRange(
  start: number,
  length: number,
  points: readonly number[],
  threshold: number,
): { start: number; snapped: number | null } {
  const a = snap(start, points, threshold);
  const b = snap(start + length, points, threshold);
  const da = a.snapped === null ? Infinity : Math.abs(a.snapped - start);
  const db = b.snapped === null ? Infinity : Math.abs(b.snapped - (start + length));
  if (da === Infinity && db === Infinity) return { start: Math.max(0, start), snapped: null };
  if (da <= db) return { start: Math.max(0, a.value), snapped: a.snapped };
  return { start: Math.max(0, b.value - length), snapped: b.snapped };
}

/** Points d'aimantation : 0, tête de lecture, bords de tous les clips (sauf ceux exclus). */
export function snapPoints(p: Project, playhead: number, excludeId?: string): number[] {
  const pts = new Set<number>([0, playhead, ...(p.markers ?? []).map((m) => m.t)]);
  for (const v of layoutVideo(p.videoClips)) {
    if (v.clip.id !== excludeId) {
      pts.add(v.start);
      pts.add(v.end);
    }
  }
  for (const c of [...p.voiceClips, ...(p.overlays ?? [])]) {
    if (c.id !== excludeId) {
      pts.add(c.start);
      pts.add(c.start + clipLength(c));
    }
  }
  for (const c of p.textClips) {
    if (c.id !== excludeId) {
      pts.add(c.start);
      pts.add(c.end);
    }
  }
  for (const c of p.subtitles.cues) {
    if (c.id !== excludeId) {
      pts.add(c.start);
      pts.add(c.end);
    }
  }
  return [...pts];
}

export function voiceEnd(c: VoiceClip | OverlayClip): number {
  return c.start + clipLength(c);
}

/** Rogne un clip à position libre (voix, musique, incrustation) : l'autre bord ne bouge pas. */
export function trimVoiceClip<T extends VoiceClip | OverlayClip>(clip: T, edge: 'start' | 'end', delta: number, mediaDuration: number): T {
  const speed = speedOf(clip);
  if (edge === 'start') {
    const d = clamp(delta, -clip.in / speed, clipLength(clip) - MIN_CLIP);
    const dd = clamp(d, -clip.start, Infinity);
    return { ...clip, in: clip.in + dd * speed, start: clip.start + dd };
  }
  const out = clamp(clip.out + delta * speed, clip.in + MIN_CLIP * speed, mediaDuration);
  return { ...clip, out };
}

export function splitVoiceAt<T extends VoiceClip | OverlayClip>(clip: T, t: number): [T, T] | null {
  const offset = t - clip.start;
  if (offset < MIN_CLIP || voiceEnd(clip) - t < MIN_CLIP) return null;
  const cut = clip.in + offset * speedOf(clip);
  return [
    { ...clip, out: cut },
    { ...clip, id: newId(), start: t, in: cut },
  ];
}

type Span = { start: number; end: number };

export function trimSpan<T extends Span>(clip: T, edge: 'start' | 'end', delta: number, max = Infinity): T {
  if (edge === 'start') {
    return { ...clip, start: clamp(clip.start + delta, 0, clip.end - MIN_CLIP) };
  }
  return { ...clip, end: clamp(clip.end + delta, clip.start + MIN_CLIP, max) };
}

export function moveSpan<T extends Span>(clip: T, newStart: number): T {
  const len = clip.end - clip.start;
  const start = Math.max(0, newStart);
  return { ...clip, start, end: start + len };
}

export function splitText(clip: TextClip, t: number): [TextClip, TextClip] | null {
  if (t - clip.start < MIN_CLIP || clip.end - t < MIN_CLIP) return null;
  return [
    { ...clip, end: t },
    { ...clip, id: newId(), start: t },
  ];
}

/** Répartit des clips qui se chevauchent sur des lignes (algorithme glouton). */
export function assignLanes<T extends { id: string }>(items: readonly T[], span: (i: T) => Span): Map<string, number> {
  const sorted = [...items].sort((a, b) => span(a).start - span(b).start);
  const laneEnds: number[] = [];
  const lanes = new Map<string, number>();
  for (const item of sorted) {
    const { start, end } = span(item);
    let lane = laneEnds.findIndex((e) => e <= start + 1e-6);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(end);
    } else {
      laneEnds[lane] = end;
    }
    lanes.set(item.id, lane);
  }
  return lanes;
}

export function activeCue(cues: readonly SubtitleCue[], t: number): SubtitleCue | null {
  for (const c of cues) if (t >= c.start && t < c.end) return c;
  return null;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
