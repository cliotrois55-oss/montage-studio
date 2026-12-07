/** Durée des fondus automatiques anti-clic (s). */
export const AUTO_FADE = 0.012;

export interface EnvelopePoint {
  t: number;
  v: number;
}

/**
 * Enveloppe de gain d'un segment audio [start, end] avec fondus courts d'entrée et de sortie.
 * Le fondu est raccourci si le segment est très court.
 */
export function envelopePoints(start: number, end: number, gain: number, fade = AUTO_FADE, fadeOut = fade): EnvelopePoint[] {
  const len = Math.max(0, end - start);
  if (len === 0) return [];
  const fi = Math.min(fade, len / 2);
  const fo = Math.min(fadeOut, len / 2);
  return [
    { t: start, v: 0 },
    { t: start + fi, v: gain },
    { t: end - fo, v: gain },
    { t: end, v: 0 },
  ];
}

/** Valeur de l'enveloppe à l'instant t (interpolation linéaire). */
export function envelopeAt(points: readonly EnvelopePoint[], t: number): number {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || t <= first.t || t >= last.t) return 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b && t <= b.t) {
      if (b.t === a.t) return b.v;
      return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
    }
  }
  return 0;
}

export interface AudioSegment {
  /** Position dans la timeline (s) */
  start: number;
  end: number;
  /** Point d'entrée dans le fichier source (s) */
  sourceIn: number;
  gain: number;
  mediaId: string;
  /** Fondus propres au segment (s), sinon le fondu anti-clic */
  fadeIn?: number;
  fadeOut?: number;
  /** Vitesse de lecture (la hauteur du son est conservée) */
  speed?: number;
  studio?: boolean;
  normalize?: boolean;
  /** Enveloppe supplémentaire en temps de timeline (musique baissée sous la voix) */
  duck?: readonly EnvelopePoint[];
}

export interface ScheduledSegment {
  /** Délai avant démarrage, relatif à l'instant de lancement (s) */
  delay: number;
  /** Position de lecture dans la source (s) */
  offset: number;
  duration: number;
  /** Points d'enveloppe relatifs à l'instant de lancement */
  envelope: EnvelopePoint[];
}

/** Calcule la planification d'un segment pour une lecture qui démarre à `from` dans la timeline. */
export function scheduleSegment(seg: AudioSegment, from: number, fade = AUTO_FADE): ScheduledSegment | null {
  if (seg.end <= from + 1e-6 || seg.end - seg.start <= 0) return null;
  const effStart = Math.max(seg.start, from);
  const env = envelopePoints(seg.start, seg.end, seg.gain, seg.fadeIn ?? fade, seg.fadeOut ?? fade);
  const startValue = envelopeAt(env, effStart);
  const rest = env.filter((p) => p.t > effStart);
  const points: EnvelopePoint[] = [{ t: effStart, v: effStart === seg.start ? 0 : startValue }, ...rest];
  return {
    delay: effStart - from,
    offset: seg.sourceIn + (effStart - seg.start),
    duration: seg.end - effStart,
    envelope: points.map((p) => ({ t: p.t - from, v: p.v })),
  };
}

/* ---------- Baisse de la musique sous la voix ---------- */

export const DUCK_LEVEL = 0.3;
const DUCK_ATTACK = 0.25;
const DUCK_RELEASE = 0.6;

/** Enveloppe qui baisse la musique pendant les intervalles de parole. */
export function duckEnvelope(speech: readonly { start: number; end: number }[], level = DUCK_LEVEL): EnvelopePoint[] {
  const merged: { start: number; end: number }[] = [];
  for (const r of [...speech].sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1];
    // Pas de remontée entre deux phrases proches : la musique « pomperait »
    if (last && r.start - last.end < DUCK_ATTACK + DUCK_RELEASE + 0.4) last.end = Math.max(last.end, r.end);
    else merged.push({ start: r.start, end: r.end });
  }
  return merged.flatMap((r) => [
    { t: r.start - DUCK_ATTACK, v: 1 },
    { t: r.start, v: level },
    { t: r.end, v: level },
    { t: r.end + DUCK_RELEASE, v: 1 },
  ]);
}

/** Valeur d'une enveloppe prolongée par ses extrémités. */
export function heldEnvelopeAt(points: readonly EnvelopePoint[], t: number): number {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return 1;
  if (t <= first.t) return first.v;
  if (t >= last.t) return last.v;
  return envelopeAt(points, t);
}
