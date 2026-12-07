import { mediaBeats, mediaSilences } from '../engine/analyze';
import { audioBufferToWav, grabFrame } from '../engine/exporter';
import { IMAGE_DEFAULT, IMAGE_SPAN, importImage, importVoiceTake } from '../engine/importMedia';
import { alignCutsToBeats, mergeRanges, removeRanges, tightenVoice, type Range } from '../lib/cuts';
import { newId } from '../lib/ids';
import { DEFAULT_CROP } from '../lib/project';
import { cropAt } from '../lib/scene';
import { SFX, makeSfx, type SfxId } from '../lib/sfx';
import { fillerRanges, parseSrt } from '../lib/subtitles';
import { snapToFrame } from '../lib/timecode';
import {
  clipLength,
  duplicateVideoClip,
  layoutVideo,
  MIN_CLIP,
  projectDuration,
  speedOf,
  splitText,
  splitVideoAt,
  splitVoiceAt,
  videoClipAt,
  videoDuration,
  voiceEnd,
} from '../lib/timeline';
import type { AudioTrack, Crop, ItemRef, MediaAsset, OverlayClip, Project, SubtitleCue, TextClip, TextStyle, VideoClip, VoiceClip } from '../lib/types';
import { insertClip } from '../lib/template';
import { currentProject, selectedItems, useEditor } from './editor';
import { notify } from './notices';
import { usePlayback } from './playback';

const apply = (fn: (p: Project) => Project) => {
  useEditor.getState().apply(fn);
};
const playhead = () => usePlayback.getState().time;

/* ---------- Ajouter des médias ---------- */

/** Nouveau clip pour un média. Une photo dure 4 s avec un léger zoom. */
function clipFor(media: MediaAsset, range?: Range): VideoClip {
  const base = { id: newId(), mediaId: media.id, muted: false, volume: 1, crop: { ...DEFAULT_CROP } };
  if (media.kind === 'image') return { ...base, in: IMAGE_SPAN / 2, out: IMAGE_SPAN / 2 + IMAGE_DEFAULT, motion: 'zoom-avant' };
  return { ...base, in: range?.start ?? 0, out: range?.end ?? media.duration };
}

export function addMediaToProject(media: MediaAsset, appendToTimeline: boolean): void {
  apply((p) => {
    const next = { ...p, media: [...p.media, media] };
    return appendToTimeline && media.kind !== 'audio' ? insertClip(next, clipFor(media)) : next;
  });
}

export function appendVideoClip(mediaId: string, index?: number, range?: Range): void {
  apply((p) => {
    const media = p.media.find((m) => m.id === mediaId);
    return !media || media.kind === 'audio' ? p : insertClip(p, clipFor(media, range), index);
  });
}

/** Pose une photo ou une vidéo par-dessus le montage, à la tête de lecture. */
export function addOverlay(mediaId: string, at?: number, range?: Range): string | null {
  const p = currentProject();
  const media = p?.media.find((m) => m.id === mediaId);
  if (!p || !media || media.kind === 'audio') return null;
  const total = videoDuration(p.videoClips);
  let start = Math.max(0, at ?? playhead());
  if (total > 0 && start > total - 0.5) start = Math.max(0, total - IMAGE_DEFAULT);
  const base = clipFor(media, range);
  const room = total > 0 ? Math.max(MIN_CLIP, total - start) : Infinity;
  const clip: OverlayClip = {
    ...base,
    start,
    out: Math.min(base.out, base.in + room),
    muted: media.kind === 'video',
    crop: { scale: 0.42, x: 0.22, y: -0.3 },
    motion: undefined,
  };
  apply((pr) => ({ ...pr, overlays: [...(pr.overlays ?? []), clip] }));
  useEditor.getState().select({ kind: 'overlay', id: clip.id });
  return clip.id;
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
  const p = currentProject();
  const media = p?.media.find((m) => m.id === mediaId);
  if (!p || media?.kind !== 'audio') return null;
  const clip = musicClipFor(p, media, at);
  apply((pr) => ({ ...pr, voiceClips: [...pr.voiceClips, clip] }));
  useEditor.getState().select({ kind: 'voice', id: clip.id });
  return clip.id;
}

/** Ajoute un son importé au projet et le place sur la piste musique (une seule étape d'annulation). */
export function addAudioToProject(media: MediaAsset): void {
  const p = currentProject();
  if (!p) return;
  const clip = musicClipFor(p, media);
  apply((pr) => ({ ...pr, media: [...pr.media, media], voiceClips: [...pr.voiceClips, clip] }));
  useEditor.getState().select({ kind: 'voice', id: clip.id });
}

/** Ajoute un bruitage à la tête de lecture. Le même son n'est enregistré qu'une fois par projet. */
export async function addSfx(id: SfxId): Promise<void> {
  const name = SFX[id].label;
  const found = currentProject()?.media.find((m) => m.mimeType === `audio/wav;bruitage=${id}`);
  let media = found;
  if (!media) {
    const data = makeSfx(id);
    const buffer = new AudioBuffer({ numberOfChannels: 1, length: data.length, sampleRate: 48000 });
    buffer.getChannelData(0).set(data);
    media = { ...(await importVoiceTake(new Blob([audioBufferToWav(buffer).slice().buffer], { type: 'audio/wav' }), name)), mimeType: `audio/wav;bruitage=${id}` };
  }
  const asset = media;
  const clip: VoiceClip = { id: newId(), mediaId: asset.id, track: 'sfx', start: playhead(), in: 0, out: asset.duration, volume: 1 };
  apply((p) => ({ ...p, media: found ? p.media : [...p.media, asset], voiceClips: [...p.voiceClips, clip] }));
  useEditor.getState().select({ kind: 'voice', id: clip.id });
}

export function removeMedia(mediaId: string): void {
  apply((p) => ({
    ...p,
    media: p.media.filter((m) => m.id !== mediaId),
    videoClips: p.videoClips.filter((c) => c.mediaId !== mediaId),
    voiceClips: p.voiceClips.filter((c) => c.mediaId !== mediaId),
    overlays: p.overlays?.filter((c) => c.mediaId !== mediaId),
    watermark: p.watermark?.mediaId === mediaId ? { ...p.watermark, mediaId: undefined } : p.watermark,
  }));
}

export function renameMedia(mediaId: string, name: string): void {
  const clean = name.trim();
  if (clean) apply((p) => ({ ...p, media: p.media.map((m) => (m.id === mediaId ? { ...m, name: clean } : m)) }));
}

/* ---------- Modifier un élément ---------- */

/** Modifie un clip vidéo ou une incrustation. */
export function updateClip(ref: ItemRef, fn: (c: VideoClip) => VideoClip): void {
  apply((p) =>
    ref.kind === 'overlay'
      ? { ...p, overlays: p.overlays?.map((c) => (c.id === ref.id ? { ...c, ...fn(c) } : c)) }
      : { ...p, videoClips: p.videoClips.map((c) => (c.id === ref.id ? fn(c) : c)) },
  );
}

/** Instant du rush affiché à la tête de lecture pour un clip, ou null si elle est ailleurs. */
export function sourceTimeAt(p: Project, ref: ItemRef, t: number): number | null {
  const placed =
    ref.kind === 'overlay'
      ? p.overlays?.filter((c) => c.id === ref.id).map((clip) => ({ clip, start: clip.start, end: voiceEnd(clip) }))[0]
      : layoutVideo(p.videoClips).find((v) => v.clip.id === ref.id);
  if (!placed || t < placed.start - 1e-6 || t > placed.end + 1e-6) return null;
  return placed.clip.in + (t - placed.start) * speedOf(placed.clip);
}

const KEY_NEAR = 0.07;

/** Change le cadrage. Si le clip est animé, c'est l'étape à la tête de lecture qui est créée ou modifiée. */
export function editCrop(ref: ItemRef, fn: (c: Crop) => Crop): void {
  const p = currentProject();
  const src = p ? sourceTimeAt(p, ref, playhead()) : null;
  updateClip(ref, (c) => {
    if (!c.keys?.length || src === null) return { ...c, crop: fn(c.crop) };
    const now = fn(cropAt({ ...c, motion: undefined }, src));
    return { ...c, keys: [...c.keys.filter((k) => Math.abs(k.t - src) > KEY_NEAR), { t: src, ...now }].sort((a, b) => a.t - b.t) };
  });
}

/** Ajoute ou retire une étape d'animation à la tête de lecture. */
export function toggleKeyframe(ref: ItemRef): void {
  const p = currentProject();
  const src = p ? sourceTimeAt(p, ref, playhead()) : null;
  if (src === null) return;
  updateClip(ref, (c) => {
    const keys = c.keys ?? [];
    const rest = keys.filter((k) => Math.abs(k.t - src) > KEY_NEAR);
    if (rest.length < keys.length) return { ...c, keys: rest.length ? rest : undefined };
    return { ...c, motion: undefined, keys: [...keys, { t: src, ...cropAt({ ...c, motion: undefined }, src) }].sort((a, b) => a.t - b.t) };
  });
}

export const hasKeyAt = (c: VideoClip, src: number | null): boolean => src !== null && (c.keys ?? []).some((k) => Math.abs(k.t - src) <= KEY_NEAR);

export function updateVoice(id: string, fn: (c: VoiceClip) => VoiceClip): void {
  apply((p) => ({ ...p, voiceClips: p.voiceClips.map((c) => (c.id === id ? fn(c) : c)) }));
}

/** Donne les couleurs d'un clip à tous les autres. */
export function applyColorToAll(clip: VideoClip): void {
  apply((p) => ({ ...p, videoClips: p.videoClips.map((c) => ({ ...c, color: clip.color, filter: clip.filter })) }));
}

export function applyTransitionToAll(clip: VideoClip): void {
  apply((p) => ({ ...p, videoClips: p.videoClips.map((c, i) => (i === 0 ? c : { ...c, transition: clip.transition })) }));
}

/** Coupe l'élément sélectionné (voix, texte, incrustation) ou le clip vidéo sous la tête de lecture. Renvoie false si rien n'a été coupé. */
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
  if (selection?.kind === 'overlay') {
    const clip = p.overlays?.find((c) => c.id === selection.id);
    const parts = clip && splitVoiceAt(clip, t);
    if (parts) {
      apply((pr) => ({ ...pr, overlays: pr.overlays?.flatMap((c) => (c.id === selection.id ? parts : [c])) }));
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
  const items = selectedItems();
  if (!items.length) return;
  const keep =
    (kind: ItemRef['kind']) =>
    (c: { id: string }): boolean =>
      !items.some((x) => x.kind === kind && x.id === c.id);
  apply((p) => ({
    ...p,
    videoClips: p.videoClips.filter(keep('video')),
    overlays: p.overlays?.filter(keep('overlay')),
    voiceClips: p.voiceClips.filter(keep('voice')),
    textClips: p.textClips.filter(keep('text')),
    subtitles: { ...p.subtitles, cues: p.subtitles.cues.filter(keep('cue')) },
  }));
  useEditor.getState().select(null);
  clampPlayhead();
}

export function duplicateSelection(): void {
  const { selection, extra, history, select } = useEditor.getState();
  if (!selection || !history) return;
  if (extra.length) {
    copySelection();
    pasteClipboard();
    return;
  }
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
  } else if (selection.kind === 'overlay') {
    const c = p.overlays?.find((x) => x.id === selection.id);
    if (!c) return;
    const copy: OverlayClip = { ...c, id: newId(), start: voiceEnd(c) };
    apply((pr) => ({ ...pr, overlays: [...(pr.overlays ?? []), copy] }));
    select({ kind: 'overlay', id: copy.id });
  } else if (selection.kind === 'text') {
    const c = p.textClips.find((x) => x.id === selection.id);
    if (!c) return;
    const len = c.end - c.start;
    const copy: TextClip = { ...c, id: newId(), start: c.end, end: c.end + len };
    apply((pr) => ({ ...pr, textClips: [...pr.textClips, copy] }));
    select({ kind: 'text', id: copy.id });
  }
}

/* ---------- Copier, coller ---------- */

interface Clipboard {
  projectId: string;
  /** Premier instant copié : les écarts sont conservés au collage */
  origin: number;
  videos: VideoClip[];
  overlays: OverlayClip[];
  voices: VoiceClip[];
  texts: TextClip[];
  cues: SubtitleCue[];
}

let clipboard: Clipboard | null = null;
export const canPaste = (): boolean => clipboard !== null && clipboard.projectId === currentProject()?.id;

export function copySelection(): boolean {
  const p = currentProject();
  const items = selectedItems();
  if (!p || !items.length) return false;
  const has = (kind: ItemRef['kind']) => (c: { id: string }) => items.some((x) => x.kind === kind && x.id === c.id);
  const clip = {
    videos: p.videoClips.filter(has('video')),
    overlays: (p.overlays ?? []).filter(has('overlay')),
    voices: p.voiceClips.filter(has('voice')),
    texts: p.textClips.filter(has('text')),
    cues: p.subtitles.cues.filter(has('cue')),
  };
  const starts = [...clip.overlays, ...clip.voices, ...clip.texts, ...clip.cues].map((c) => c.start);
  clipboard = { projectId: p.id, origin: starts.length ? Math.min(...starts) : 0, ...clip };
  return true;
}

/** Colle à la tête de lecture. Les vidéos s'insèrent à la coupe la plus proche. */
export function pasteClipboard(): void {
  const p = currentProject();
  const cb = clipboard;
  if (!p || !cb || cb.projectId !== p.id) return;
  const t = playhead();
  const dt = t - cb.origin;
  const fresh = <T extends { id: string }>(c: T): T => ({ ...c, id: newId() });
  const moved = <T extends { id: string; start: number }>(c: T): T => ({ ...fresh(c), start: c.start + dt });
  const videos = cb.videos.map(fresh);
  const overlays = cb.overlays.map(moved);
  const voices = cb.voices.map(moved);
  const texts = cb.texts.map((c) => ({ ...moved(c), end: c.end + dt }));
  const cues = cb.cues.map((c) => ({ ...moved(c), end: c.end + dt, words: c.words.map((w) => ({ ...w, start: w.start + dt, end: w.end + dt })) }));
  const index = layoutVideo(p.videoClips).filter((v) => (v.start + v.end) / 2 < t).length;
  apply((pr) => {
    const clips = [...pr.videoClips];
    clips.splice(index, 0, ...videos);
    return {
      ...pr,
      videoClips: clips,
      overlays: overlays.length ? [...(pr.overlays ?? []), ...overlays] : pr.overlays,
      voiceClips: [...pr.voiceClips, ...voices],
      textClips: [...pr.textClips, ...texts],
      subtitles: cues.length ? { ...pr.subtitles, cues: [...pr.subtitles.cues, ...cues].sort((a, b) => a.start - b.start) } : pr.subtitles,
    };
  });
  const ref = (kind: ItemRef['kind']) => (c: { id: string }): ItemRef => ({ kind, id: c.id });
  useEditor
    .getState()
    .selectMany([...videos.map(ref('video')), ...overlays.map(ref('overlay')), ...voices.map(ref('voice')), ...texts.map(ref('text')), ...cues.map(ref('cue'))]);
}

export function selectAll(): void {
  const p = currentProject();
  if (!p) return;
  const ref = (kind: ItemRef['kind']) => (c: { id: string }): ItemRef => ({ kind, id: c.id });
  useEditor
    .getState()
    .selectMany([
      ...p.videoClips.map(ref('video')),
      ...(p.overlays ?? []).map(ref('overlay')),
      ...p.voiceClips.map(ref('voice')),
      ...p.textClips.map(ref('text')),
      ...p.subtitles.cues.map(ref('cue')),
    ]);
}

/** Décale ensemble des éléments à position libre (glisser une sélection multiple). */
export function shiftItems(base: Project, items: readonly ItemRef[], dx: number): Project {
  const has = (kind: ItemRef['kind'], id: string) => items.some((x) => x.kind === kind && x.id === id);
  const starts = [
    ...base.voiceClips.filter((c) => has('voice', c.id)),
    ...(base.overlays ?? []).filter((c) => has('overlay', c.id)),
    ...base.textClips.filter((c) => has('text', c.id)),
    ...base.subtitles.cues.filter((c) => has('cue', c.id)),
  ].map((c) => c.start);
  const d = Math.max(dx, -Math.min(...starts, Infinity));
  if (!Number.isFinite(d)) return base;
  return {
    ...base,
    voiceClips: base.voiceClips.map((c) => (has('voice', c.id) ? { ...c, start: c.start + d } : c)),
    overlays: base.overlays?.map((c) => (has('overlay', c.id) ? { ...c, start: c.start + d } : c)),
    textClips: base.textClips.map((c) => (has('text', c.id) ? { ...c, start: c.start + d, end: c.end + d } : c)),
    subtitles: {
      ...base.subtitles,
      cues: base.subtitles.cues.map((c) =>
        has('cue', c.id) ? { ...c, start: c.start + d, end: c.end + d, words: c.words.map((w) => ({ ...w, start: w.start + d, end: w.end + d })) } : c,
      ),
    },
  };
}

/* ---------- Passages, silences ---------- */

export function markRange(edge: 'start' | 'end'): void {
  const { range, setRange } = useEditor.getState();
  const t = snapToFrame(playhead());
  const next = { start: range?.start ?? null, end: range?.end ?? null, [edge]: t };
  if (next.start !== null && next.end !== null && next.end <= next.start) next[edge === 'start' ? 'end' : 'start'] = null;
  setRange(next);
}

/** Retire le passage marqué de toutes les pistes (la musique reste continue). */
export function removeMarkedRange(): boolean {
  const { range, setRange } = useEditor.getState();
  if (range?.start == null || range.end == null) return false;
  const { start, end } = range;
  apply((p) => removeRanges(p, [{ start, end }], { cutVoice: true }));
  setRange(null);
  usePlayback.getState().setTime(start);
  clampPlayhead();
  return true;
}

const seconds = (n: number) => `${n.toFixed(1).replace('.', ',')} s`;

/** Retire les silences (et les « euh » repérés par les sous-titres) d'une voix, d'un clip ou de tout le montage. */
export async function removeSilences(target: ItemRef | null): Promise<number> {
  const p = currentProject();
  if (!p) return 0;
  if (target?.kind === 'voice') {
    const clip = p.voiceClips.find((c) => c.id === target.id);
    if (!clip) return 0;
    const silences = (await mediaSilences(clip.mediaId)).map((r) => ({ start: Math.max(r.start, clip.in), end: Math.min(r.end, clip.out) })).filter((r) => r.end > r.start);
    const pieces = tightenVoice(clip, silences);
    const removed = clipLength(clip) - pieces.reduce((n, c) => n + clipLength(c), 0);
    if (removed < 0.05 || !pieces.length) return 0;
    const onTimeline = silences.map((r) => ({ start: clip.start + (r.start - clip.in) / speedOf(clip), end: clip.start + (r.end - clip.in) / speedOf(clip) }));
    apply((pr) => ({
      ...pr,
      voiceClips: pr.voiceClips.flatMap((c) => (c.id === clip.id ? pieces : [c])),
      // Les sous-titres de la voix off suivent
      subtitles: pr.subtitles.source === 'voix' ? removeRanges(pr, onTimeline, { cutVoice: false }).subtitles : pr.subtitles,
    }));
    return removed;
  }
  const ranges: Range[] = [];
  for (const v of layoutVideo(p.videoClips)) {
    if (target && target.id !== v.clip.id) continue;
    const media = p.media.find((m) => m.id === v.clip.mediaId);
    if (!media?.hasAudio || v.clip.muted) continue;
    const s = speedOf(v.clip);
    const found = (await mediaSilences(media.id))
      .map((r) => ({ start: Math.max(v.start, v.start + (r.start - v.clip.in) / s), end: Math.min(v.end, v.start + (r.end - v.clip.in) / s) }))
      .filter((r) => r.end > r.start);
    if (p.subtitles.source === 'rushs') found.push(...fillerRanges(p.subtitles.cues).filter((r) => r.start >= v.start && r.end <= v.end));
    // Jamais un clip entier : un plan sans parole est un choix de montage
    const merged = mergeRanges(found);
    if (merged.reduce((n, r) => n + r.end - r.start, 0) < v.end - v.start - 0.3) ranges.push(...merged);
  }
  const before = projectDuration(p);
  const next = removeRanges(p, ranges, { cutVoice: false });
  const removed = before - projectDuration(next);
  if (removed < 0.05) return 0;
  apply(() => next);
  clampPlayhead();
  return removed;
}

export async function removeSilencesWithNotice(target: ItemRef | null): Promise<void> {
  try {
    const n = await removeSilences(target);
    notify(
      n > 0
        ? { tone: 'success', title: `${seconds(n)} de silence en moins.`, help: 'Si une coupe ne te plaît pas, annule avec Ctrl+Z ou rallonge le clip avec sa poignée.' }
        : { tone: 'info', title: 'Aucun silence à retirer.', help: 'Le son est continu, ou les pauses durent moins d’une demi-seconde.' },
    );
  } catch {
    notify({ tone: 'error', title: 'Le son n’a pas pu être analysé.', help: 'Recharge la page et réessaie.' });
  }
}

/** Sépare le son d'un clip vidéo : il devient un clip son, et la vidéo est coupée. */
export function detachAudio(ref: ItemRef, track: AudioTrack = 'voice'): void {
  const p = currentProject();
  if (!p) return;
  const placed =
    ref.kind === 'overlay'
      ? p.overlays?.filter((c) => c.id === ref.id).map((clip) => ({ clip, start: clip.start }))[0]
      : layoutVideo(p.videoClips).find((v) => v.clip.id === ref.id);
  if (!placed || !p.media.find((m) => m.id === placed.clip.mediaId)?.hasAudio) return;
  const { clip, start } = placed;
  const sound: VoiceClip = { id: newId(), mediaId: clip.mediaId, track, start, in: clip.in, out: clip.out, volume: clip.volume, ...(clip.speed ? { speed: clip.speed } : {}) };
  const mute = <T extends VideoClip>(c: T): T => (c.id === ref.id ? { ...c, muted: true } : c);
  apply((pr) => ({ ...pr, videoClips: pr.videoClips.map(mute), overlays: pr.overlays?.map(mute), voiceClips: [...pr.voiceClips, sound] }));
  useEditor.getState().select({ kind: 'voice', id: sound.id });
}

const FREEZE = 2;

/** Arrêt sur image : insère une photo de 2 s de l'instant affiché. */
export async function freezeFrame(): Promise<void> {
  const p = currentProject();
  const placed = p && videoClipAt(p.videoClips, playhead());
  const media = placed && p.media.find((m) => m.id === placed.clip.mediaId);
  if (!placed || media?.kind !== 'video') {
    notify({ tone: 'info', title: 'Place la tête de lecture sur une vidéo pour figer l’image.' });
    return;
  }
  const t = playhead();
  try {
    const blob = await grabFrame(media.id, placed.clip.in + (t - placed.start) * speedOf(placed.clip));
    const image = await importImage(new File([blob], `${media.name} (image figée).jpg`, { type: 'image/jpeg' }), () => undefined);
    apply((pr) => {
      const { clip } = placed;
      const still: VideoClip = {
        ...clip,
        id: newId(),
        mediaId: image.id,
        in: IMAGE_SPAN / 2,
        out: IMAGE_SPAN / 2 + FREEZE,
        speed: undefined,
        transition: undefined,
        keys: undefined,
        motion: undefined,
        stabilize: undefined,
      };
      const split = splitVideoAt(pr.videoClips, t);
      const clips = [...(split?.clips ?? pr.videoClips)];
      const at = split ? clips.findIndex((c) => c.id === split.rightId) : clips.findIndex((c) => c.id === clip.id) + (t - placed.start > clipLength(clip) / 2 ? 1 : 0);
      clips.splice(at, 0, still);
      return { ...pr, media: [...pr.media, image], videoClips: clips };
    });
  } catch {
    notify({ tone: 'error', title: 'L’image n’a pas pu être figée.', help: 'Attends que l’aperçu s’affiche, puis réessaie.' });
  }
}

/* ---------- Repères et rythme ---------- */

export function toggleMarker(at = playhead()): void {
  const t = snapToFrame(at);
  apply((p) => {
    const list = p.markers ?? [];
    const near = list.filter((m) => Math.abs(m.t - t) < 0.06);
    return { ...p, markers: near.length ? list.filter((m) => !near.includes(m)) : [...list, { t }].sort((a, b) => a.t - b.t) };
  });
}

export function clearMarkers(): void {
  apply((p) => (p.markers?.length ? { ...p, markers: undefined } : p));
}

/** Pose des repères sur les temps forts d'une musique. */
export async function markBeats(clipId: string): Promise<number> {
  const clip = currentProject()?.voiceClips.find((c) => c.id === clipId);
  if (!clip) return 0;
  const { bpm, beats } = await mediaBeats(clip.mediaId);
  const marks = beats.filter((b) => b >= clip.in && b < clip.out).map((b) => ({ t: clip.start + (b - clip.in) / speedOf(clip), beat: true }));
  if (!marks.length) {
    notify({ tone: 'info', title: 'Pas de rythme assez net dans ce morceau.', help: 'Tu peux poser des repères toi-même avec la touche M pendant l’écoute.' });
    return 0;
  }
  apply((p) => ({ ...p, markers: [...(p.markers ?? []).filter((m) => !m.beat), ...marks].sort((a, b) => a.t - b.t) }));
  notify({ tone: 'success', title: `Rythme trouvé : ${Math.round(bpm)} battements par minute.`, help: 'Les clips s’aimantent maintenant aux repères.' });
  return marks.length;
}

export function alignToBeats(): void {
  apply((p) => alignCutsToBeats(p, (p.markers ?? []).map((m) => m.t)));
}

/* ---------- Textes ---------- */

export const TEXT_DEFAULTS: Record<TextStyle, { label: string; sample: string; y: number }> = {
  titre: { label: 'Titre', sample: 'Ton titre ici', y: 0.22 },
  bandeau: { label: 'Bandeau', sample: 'Partie 1', y: 0.14 },
  verset: { label: 'Verset', sample: '« Ta parole est une lampe à mes pieds. »\nPsaume 119:105', y: 0.42 },
  simple: { label: 'Simple', sample: 'Ton texte ici', y: 0.5 },
  contour: { label: 'Contour', sample: 'Regarde bien', y: 0.3 },
  emoji: { label: 'Emoji', sample: '🙏', y: 0.35 },
};

export function addText(style: TextStyle, sample?: string): string {
  const t = playhead();
  const p = currentProject();
  const total = p ? projectDuration(p) : 0;
  const start = total > 0 && t >= total - 0.1 ? Math.max(0, total - 3) : t;
  const clip: TextClip = {
    id: newId(),
    text: sample ?? TEXT_DEFAULTS[style].sample,
    style,
    x: 0.5,
    y: TEXT_DEFAULTS[style].y,
    start,
    end: start + 3,
    ...(style === 'emoji' ? { anim: 'pop' as const } : {}),
  };
  apply((pr) => ({ ...pr, textClips: [...pr.textClips, clip] }));
  useEditor.getState().select({ kind: 'text', id: clip.id });
  return clip.id;
}

/** Remplace les sous-titres par ceux d'un fichier .srt ou .vtt. */
export async function importSubtitles(file: File): Promise<void> {
  const cues = parseSrt(await file.text());
  if (!cues.length) {
    notify({ tone: 'error', title: `« ${file.name} » ne contient aucun sous-titre lisible.`, help: 'Choisis un fichier .srt ou .vtt.' });
    return;
  }
  apply((p) => ({ ...p, subtitles: { ...p.subtitles, cues, visible: true } }));
  notify({ tone: 'success', title: `${cues.length} sous-titres importés.` });
}

export function addVoiceTake(media: MediaAsset, start: number): string {
  const clip: VoiceClip = { id: newId(), mediaId: media.id, track: 'voice', start, in: 0, out: media.duration, volume: 1 };
  apply((p) => ({ ...p, media: [...p.media, media], voiceClips: [...p.voiceClips, clip] }));
  useEditor.getState().select({ kind: 'voice', id: clip.id });
  return clip.id;
}

/** Ramène la tête de lecture dans la durée du montage. */
export function clampPlayhead(): void {
  const p = currentProject();
  if (!p) return;
  const total = projectDuration(p);
  if (playhead() > total) usePlayback.getState().setTime(total);
}
