import { newId } from '../lib/ids';
import { DEFAULT_CROP } from '../lib/project';
import {
  duplicateVideoClip,
  MIN_CLIP,
  videoDuration,
  layoutVideo,
  projectDuration,
  splitText,
  splitVideoAt,
  splitVoiceAt,
  voiceEnd,
} from '../lib/timeline';
import type { MediaAsset, Project, TextClip, TextStyle, VoiceClip } from '../lib/types';
import { useEditor } from './editor';
import { usePlayback } from './playback';

const apply = (fn: (p: Project) => Project) => {
  useEditor.getState().apply(fn);
};
const playhead = () => usePlayback.getState().time;

export function addMediaToProject(media: MediaAsset, appendToTimeline: boolean): void {
  apply((p) => {
    const next = { ...p, media: [...p.media, media] };
    if (appendToTimeline && media.kind === 'video') {
      next.videoClips = [
        ...p.videoClips,
        { id: newId(), mediaId: media.id, in: 0, out: media.duration, muted: false, volume: 1, crop: { ...DEFAULT_CROP } },
      ];
    }
    return next;
  });
}

export function appendVideoClip(mediaId: string, index?: number): void {
  apply((p) => {
    const media = p.media.find((m) => m.id === mediaId);
    if (!media || media.kind !== 'video') return p;
    const clip = { id: newId(), mediaId, in: 0, out: media.duration, muted: false, volume: 1, crop: { ...DEFAULT_CROP } };
    const clips = [...p.videoClips];
    clips.splice(index ?? clips.length, 0, clip);
    return { ...p, videoClips: clips };
  });
}

/**
 * Clip musique pour un son. Par défaut : au début si la piste est vide, sinon à la tête de lecture.
 * Le clip est raccourci à la fin des vidéos (on peut le rallonger avec la poignée).
 */
function musicClipFor(p: Project, media: MediaAsset, at?: number): VoiceClip {
  const hasMusic = p.voiceClips.some((c) => c.track === 'music');
  const videoEnd = videoDuration(p.videoClips);
  let start = Math.max(0, at ?? (hasMusic ? playhead() : 0));
  if (videoEnd > 0 && start > videoEnd - MIN_CLIP) start = 0;
  const room = videoEnd > 0 ? videoEnd - start : media.duration;
  return {
    id: newId(),
    mediaId: media.id,
    track: 'music',
    start,
    in: 0,
    out: Math.max(MIN_CLIP, Math.min(media.duration, room)),
    volume: 1,
  };
}

/** Place un son déjà importé sur la piste musique. */
export function addMusicClip(mediaId: string, at?: number): string | null {
  const p = useEditor.getState().history?.present;
  const media = p?.media.find((m) => m.id === mediaId);
  if (!p || media?.kind !== 'audio') return null;
  const clip = musicClipFor(p, media, at);
  apply((pr) => ({ ...pr, voiceClips: [...pr.voiceClips, clip] }));
  useEditor.getState().select({ kind: 'voice', id: clip.id });
  return clip.id;
}

/** Ajoute un son importé au projet et le place sur la piste musique (une seule étape d'annulation). */
export function addAudioToProject(media: MediaAsset): void {
  const p = useEditor.getState().history?.present;
  if (!p) return;
  const clip = musicClipFor(p, media);
  apply((pr) => ({ ...pr, media: [...pr.media, media], voiceClips: [...pr.voiceClips, clip] }));
  useEditor.getState().select({ kind: 'voice', id: clip.id });
}

export function removeMedia(mediaId: string): void {
  apply((p) => ({
    ...p,
    media: p.media.filter((m) => m.id !== mediaId),
    videoClips: p.videoClips.filter((c) => c.mediaId !== mediaId),
    voiceClips: p.voiceClips.filter((c) => c.mediaId !== mediaId),
  }));
}

/** Coupe l'élément sélectionné (voix, texte) ou le clip vidéo sous la tête de lecture. Renvoie false si rien n'a été coupé. */
export function splitAtPlayhead(): boolean {
  const { history, selection } = useEditor.getState();
  if (!history) return false;
  const p = history.present;
  const t = playhead();
  if (selection?.kind === 'voice') {
    const clip = p.voiceClips.find((c) => c.id === selection.id);
    const parts = clip && splitVoiceAt(clip, t);
    if (parts) {
      apply((pr) => ({ ...pr, voiceClips: pr.voiceClips.flatMap((c) => (c.id === selection.id ? parts : [c])) }));
      return true;
    }
  }
  if (selection?.kind === 'text') {
    const clip = p.textClips.find((c) => c.id === selection.id);
    const parts = clip && splitText(clip, t);
    if (parts) {
      apply((pr) => ({ ...pr, textClips: pr.textClips.flatMap((c) => (c.id === selection.id ? parts : [c])) }));
      return true;
    }
  }
  const r = splitVideoAt(p.videoClips, t);
  if (!r) return false;
  apply((pr) => ({ ...pr, videoClips: r.clips }));
  useEditor.getState().select({ kind: 'video', id: r.rightId });
  return true;
}

export function deleteSelection(): void {
  const { selection, select } = useEditor.getState();
  if (!selection) return;
  apply((p) => {
    switch (selection.kind) {
      case 'video':
        return { ...p, videoClips: p.videoClips.filter((c) => c.id !== selection.id) };
      case 'voice':
        return { ...p, voiceClips: p.voiceClips.filter((c) => c.id !== selection.id) };
      case 'text':
        return { ...p, textClips: p.textClips.filter((c) => c.id !== selection.id) };
      case 'cue':
        return { ...p, subtitles: { ...p.subtitles, cues: p.subtitles.cues.filter((c) => c.id !== selection.id) } };
    }
  });
  select(null);
  clampPlayhead();
}

export function duplicateSelection(): void {
  const { selection, history, select } = useEditor.getState();
  if (!selection || !history) return;
  const p = history.present;
  if (selection.kind === 'video') {
    const r = duplicateVideoClip(p.videoClips, selection.id);
    if (!r) return;
    apply((pr) => ({ ...pr, videoClips: r.clips }));
    select({ kind: 'video', id: r.newId });
  } else if (selection.kind === 'voice') {
    const c = p.voiceClips.find((x) => x.id === selection.id);
    if (!c) return;
    const copy: VoiceClip = { ...c, id: newId(), start: voiceEnd(c) };
    apply((pr) => ({ ...pr, voiceClips: [...pr.voiceClips, copy] }));
    select({ kind: 'voice', id: copy.id });
  } else if (selection.kind === 'text') {
    const c = p.textClips.find((x) => x.id === selection.id);
    if (!c) return;
    const len = c.end - c.start;
    const copy: TextClip = { ...c, id: newId(), start: c.end, end: c.end + len };
    apply((pr) => ({ ...pr, textClips: [...pr.textClips, copy] }));
    select({ kind: 'text', id: copy.id });
  }
}

export const TEXT_DEFAULTS: Record<TextStyle, { label: string; sample: string; y: number }> = {
  titre: { label: 'Titre', sample: 'Ton titre ici', y: 0.22 },
  bandeau: { label: 'Bandeau', sample: 'Partie 1', y: 0.14 },
  verset: { label: 'Verset', sample: '« Ta parole est une lampe à mes pieds. »\nPsaume 119:105', y: 0.42 },
};

export function addText(style: TextStyle): string {
  const t = playhead();
  const p = useEditor.getState().history?.present;
  const total = p ? projectDuration(p) : 0;
  const start = total > 0 && t >= total - 0.1 ? Math.max(0, total - 3) : t;
  const clip: TextClip = {
    id: newId(),
    text: TEXT_DEFAULTS[style].sample,
    style,
    x: 0.5,
    y: TEXT_DEFAULTS[style].y,
    start,
    end: start + 3,
  };
  apply((pr) => ({ ...pr, textClips: [...pr.textClips, clip] }));
  useEditor.getState().select({ kind: 'text', id: clip.id });
  return clip.id;
}

export function addVoiceTake(media: MediaAsset, start: number): string {
  const clip: VoiceClip = { id: newId(), mediaId: media.id, track: 'voice', start, in: 0, out: media.duration, volume: 1 };
  apply((p) => ({ ...p, media: [...p.media, media], voiceClips: [...p.voiceClips, clip] }));
  useEditor.getState().select({ kind: 'voice', id: clip.id });
  return clip.id;
}

/** Ramène la tête de lecture dans la durée du montage. */
export function clampPlayhead(): void {
  const p = useEditor.getState().history?.present;
  if (!p) return;
  const total = projectDuration(p);
  if (playhead() > total) usePlayback.getState().setTime(total);
}

export function selectedVideoStart(p: Project, id: string): number {
  return layoutVideo(p.videoClips).find((v) => v.clip.id === id)?.start ?? 0;
}
