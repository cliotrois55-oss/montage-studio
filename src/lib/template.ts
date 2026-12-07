import { usedMediaIds } from './project';
import { clipLength, layoutVideo } from './timeline';
import type { Project, VideoClip } from './types';

/** Insère un clip. Sans indice : à la fin, mais avant le clip de fin d'un modèle, dont les textes suivent. */
export function insertClip(p: Project, clip: VideoClip, index?: number): Project {
  const clips = [...p.videoClips];
  if (index !== undefined || !clips.at(-1)?.outro) {
    clips.splice(index ?? clips.length, 0, clip);
    return { ...p, videoClips: clips };
  }
  const at = layoutVideo(clips).at(-1)?.start ?? 0;
  const d = clipLength(clip);
  clips.splice(clips.length - 1, 0, clip);
  return { ...p, videoClips: clips, textClips: p.textClips.map((t) => (t.start >= at - 1e-3 ? { ...t, start: t.start + d, end: t.end + d } : t)) };
}

export interface TemplateParts {
  /** Garder le premier clip */
  intro: boolean;
  /** Garder le dernier clip */
  outro: boolean;
  texts: boolean;
  music: boolean;
}

/**
 * Ce qu'un modèle garde d'un projet : format, styles, logo et réglages de son,
 * plus les parties choisies. La voix et les sous-titres n'y sont jamais.
 */
export function templateFrom(p: Project, parts: TemplateParts): Partial<Project> {
  const layout = layoutVideo(p.videoClips);
  const first = parts.intro ? layout[0] : undefined;
  const last = parts.outro && layout.length > (parts.intro ? 1 : 0) ? layout.at(-1) : undefined;
  const videoClips = [...(first ? [first.clip] : []), ...(last ? [{ ...last.clip, transition: first ? last.clip.transition : undefined, outro: true }] : [])];
  const introEnd = first?.end ?? 0;
  const textClips = !parts.texts
    ? []
    : p.textClips.flatMap((t) => {
        if (last && t.start >= last.start - 1e-3) return [{ ...t, start: t.start - last.start + introEnd, end: t.end - last.start + introEnd }];
        // Avec un clip de fin, un texte du milieu tomberait dessus
        return last && t.start >= introEnd ? [] : [t];
      });
  const duration = new Map(p.media.map((m) => [m.id, m.duration]));
  const voiceClips = parts.music ? p.voiceClips.filter((c) => c.track === 'music').map((c) => ({ ...c, out: duration.get(c.mediaId) ?? c.out })) : [];
  const kept: Partial<Project> = { videoClips, textClips, voiceClips, overlays: undefined, markers: undefined, subtitles: { ...p.subtitles, cues: [] } };
  const used = usedMediaIds({ ...p, ...kept });
  return { ...kept, media: p.media.filter((m) => used.has(m.id)) };
}
