import { clamp, clipLength, layoutVideo, speedOf, type PlacedVideoClip } from './timeline';
import type { Crop, MediaAsset, Project, ShakeTrack, TransitionType, VideoClip } from './types';

/** Ce qui est visible à un instant donné. Partagé par l'aperçu, l'export et la composition. */

export interface Layer {
  clip: VideoClip;
  /** Position sur la timeline */
  start: number;
  end: number;
  /** Instant à lire dans le rush */
  src: number;
  /** Image arrêtée : le rush n'a plus de matière (transition en bord de fichier) */
  held: boolean;
}

export interface Scene {
  /** Clip principal, ou clip sortant pendant une transition */
  main: Layer | null;
  /** Clip entrant pendant une transition */
  incoming: Layer | null;
  transition: { type: TransitionType; progress: number } | null;
  overlays: Layer[];
}

function layerFor(clip: VideoClip, start: number, end: number, t: number, media: MediaAsset | undefined): Layer {
  const wanted = clip.in + (t - start) * speedOf(clip);
  const max = media ? Math.max(0, media.duration - 0.04) : clip.out;
  const src = clamp(wanted, 0, max);
  return { clip, start, end, src, held: wanted < 0 || wanted > max };
}

/** Demi-durée réelle de la transition qui précède un clip : jamais plus de la moitié de chaque clip. */
export function halfTransition(prev: PlacedVideoClip | undefined, cur: PlacedVideoClip | undefined): number {
  if (!prev || !cur?.clip.transition) return 0;
  return Math.min(cur.clip.transition.duration / 2, clipLength(prev.clip) / 2, clipLength(cur.clip) / 2);
}

export function sceneAt(project: Project, t: number): Scene {
  const media = new Map(project.media.map((m) => [m.id, m]));
  const layout = layoutVideo(project.videoClips);
  const layer = (p: PlacedVideoClip) => layerFor(p.clip, p.start, p.end, t, media.get(p.clip.mediaId));
  const scene: Scene = { main: null, incoming: null, transition: null, overlays: [] };
  const i = layout.findIndex((p) => t >= p.start - 1e-9 && t < p.end - 1e-9);
  const cur = layout[i];
  if (cur) {
    scene.main = layer(cur);
    const prev = layout[i - 1];
    const next = layout[i + 1];
    const before = halfTransition(prev, cur);
    const after = halfTransition(cur, next);
    if (prev && cur.clip.transition && before > 0 && t < cur.start + before) {
      scene.main = layer(prev);
      scene.incoming = layer(cur);
      scene.transition = { type: cur.clip.transition.type, progress: clamp(0.5 + (t - cur.start) / (2 * before), 0, 1) };
    } else if (next?.clip.transition && after > 0 && t >= cur.end - after) {
      scene.incoming = layer(next);
      scene.transition = { type: next.clip.transition.type, progress: clamp(0.5 + (t - cur.end) / (2 * after), 0, 1) };
    }
  }
  for (const o of project.overlays ?? []) {
    const end = o.start + clipLength(o);
    if (t >= o.start - 1e-9 && t < end - 1e-9) scene.overlays.push(layerFor(o, o.start, end, t, media.get(o.mediaId)));
  }
  return scene;
}

export function sceneLayers(s: Scene): Layer[] {
  return [s.main, s.incoming, ...s.overlays].filter((l): l is Layer => l !== null);
}

const ease = (p: number) => p * p * (3 - 2 * p);

/** Cadrage animé (étapes d'animation, puis mouvement automatique) à un instant du rush. */
export function cropAt(clip: VideoClip, src: number): Crop {
  let crop: Crop = clip.crop;
  const keys = clip.keys;
  if (keys?.length) {
    const sorted = [...keys].sort((a, b) => a.t - b.t);
    const next = sorted.findIndex((k) => k.t > src);
    const a = next === -1 ? sorted[sorted.length - 1] : (sorted[next - 1] ?? sorted[0]);
    const b = next === -1 ? a : sorted[next];
    if (a && b) {
      const p = b.t > a.t ? ease(clamp((src - a.t) / (b.t - a.t), 0, 1)) : 0;
      const mix = (u: number, v: number) => u + (v - u) * p;
      crop = { scale: mix(a.scale, b.scale), x: mix(a.x, b.x), y: mix(a.y, b.y) };
    }
  }
  if (!clip.motion) return crop;
  const p = clamp((src - clip.in) / Math.max(0.001, clip.out - clip.in), 0, 1);
  switch (clip.motion) {
    case 'zoom-avant':
      return { ...crop, scale: crop.scale * (1 + 0.15 * p) };
    case 'zoom-arriere':
      return { ...crop, scale: crop.scale * (1.15 - 0.15 * p) };
    case 'gauche':
      return { ...crop, scale: crop.scale * 1.12, x: crop.x + 0.05 - 0.1 * p };
    case 'droite':
      return { ...crop, scale: crop.scale * 1.12, x: crop.x - 0.05 + 0.1 * p };
  }
}

/** Décalage à appliquer (fraction de l'image source) pour compenser le tremblement. */
export function shakeOffset(shake: ShakeTrack | undefined, src: number): { x: number; y: number } {
  if (!shake || shake.x.length === 0) return { x: 0, y: 0 };
  const smooth = (v: readonly number[]) => {
    const pos = clamp(src * shake.fps, 0, v.length - 1);
    const i = Math.floor(pos);
    const raw = (v[i] ?? 0) + ((v[i + 1] ?? v[i] ?? 0) - (v[i] ?? 0)) * (pos - i);
    // Trajectoire voulue : moyenne gaussienne sur ± 0,7 s
    const r = Math.round(shake.fps * 0.7);
    let sum = 0;
    let weight = 0;
    for (let k = i - 2 * r; k <= i + 2 * r; k++) {
      const w = Math.exp(-((k - pos) ** 2) / (2 * r * r * 0.36));
      sum += w * (v[clamp(k, 0, v.length - 1)] ?? 0);
      weight += w;
    }
    return clamp(sum / weight - raw, -STAB_MARGIN, STAB_MARGIN);
  };
  return { x: smooth(shake.x), y: smooth(shake.y) };
}
/** Marge de zoom qui cache les bords pendant la stabilisation */
export const STAB_MARGIN = 0.05;
