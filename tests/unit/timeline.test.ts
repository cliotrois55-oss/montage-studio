import { describe, expect, it } from 'vitest';
import {
  MIN_CLIP,
  assignLanes,
  duplicateVideoClip,
  layoutVideo,
  moveSpan,
  moveVideoClip,
  projectDuration,
  reorderTargetIndex,
  snap,
  snapPoints,
  snapRange,
  splitText,
  splitVideoAt,
  splitVoiceAt,
  trimSpan,
  trimVideoClip,
  trimVoiceClip,
  videoClipAt,
} from '../../src/lib/timeline';
import { createProject, DEFAULT_CROP } from '../../src/lib/project';
import type { TextClip, VideoClip, VoiceClip } from '../../src/lib/types';

const vc = (id: string, inP: number, out: number, mediaId = 'm1'): VideoClip => ({
  id, mediaId, in: inP, out, muted: false, volume: 1, crop: { ...DEFAULT_CROP },
});

describe('piste vidéo magnétique', () => {
  const clips = [vc('a', 0, 4), vc('b', 2, 5), vc('c', 10, 11.5)];

  it('enchaîne les clips', () => {
    const l = layoutVideo(clips);
    expect(l.map((p) => [p.start, p.end])).toEqual([[0, 4], [4, 7], [7, 8.5]]);
  });

  it('trouve le clip sous la tête de lecture (fin exclue)', () => {
    expect(videoClipAt(clips, 0)?.clip.id).toBe('a');
    expect(videoClipAt(clips, 4)?.clip.id).toBe('b');
    expect(videoClipAt(clips, 8.4)?.clip.id).toBe('c');
    expect(videoClipAt(clips, 8.5)).toBeNull();
    expect(videoClipAt([], 0)).toBeNull();
  });

  it('coupe à la tête de lecture', () => {
    const r = splitVideoAt(clips, 5);
    expect(r).not.toBeNull();
    if (!r) return;
    expect(r.clips).toHaveLength(4);
    expect(r.clips[1]).toMatchObject({ id: 'b', in: 2, out: 3 });
    expect(r.clips[2]).toMatchObject({ in: 3, out: 5, mediaId: 'm1' });
    expect(r.clips[2]?.id).not.toBe('b');
    // durée totale inchangée
    expect(layoutVideo(r.clips).at(-1)?.end).toBeCloseTo(8.5);
  });

  it('refuse de couper sur un bord ou hors des clips', () => {
    expect(splitVideoAt(clips, 4)).toBeNull();
    expect(splitVideoAt(clips, 4 + MIN_CLIP / 2)).toBeNull();
    expect(splitVideoAt(clips, 20)).toBeNull();
    expect(splitVideoAt([], 1)).toBeNull();
  });

  it('coupe un clip de moins d’une seconde', () => {
    const r = splitVideoAt([vc('s', 0, 0.5)], 0.2);
    expect(r?.clips.map((c) => [c.in, c.out])).toEqual([[0, 0.2], [0.2, 0.5]]);
  });

  it('rogne le début et la fin dans les limites du rush', () => {
    const c = vc('x', 1, 3);
    expect(trimVideoClip(c, 'start', -5, 10).in).toBe(0);
    expect(trimVideoClip(c, 'start', 0.5, 10).in).toBeCloseTo(1.5);
    expect(trimVideoClip(c, 'start', 10, 10).in).toBeCloseTo(3 - MIN_CLIP);
    expect(trimVideoClip(c, 'end', 100, 10).out).toBe(10);
    expect(trimVideoClip(c, 'end', -100, 10).out).toBeCloseTo(1 + MIN_CLIP);
  });

  it('réordonne', () => {
    expect(moveVideoClip(clips, 0, 2).map((c) => c.id)).toEqual(['b', 'c', 'a']);
    expect(moveVideoClip(clips, 2, 0).map((c) => c.id)).toEqual(['c', 'a', 'b']);
    expect(moveVideoClip(clips, 5, 0).map((c) => c.id)).toEqual(['a', 'b', 'c']);
    expect(moveVideoClip(clips, 1, 99).map((c) => c.id)).toEqual(['a', 'c', 'b']);
  });

  it('calcule l’indice de dépôt', () => {
    // On glisse "a" (4 s) : les autres sont b [0,3] et c [3,4.5]
    expect(reorderTargetIndex(clips, 0, 0.5)).toBe(0);
    expect(reorderTargetIndex(clips, 0, 2)).toBe(1);
    expect(reorderTargetIndex(clips, 0, 4.4)).toBe(2);
  });

  it('duplique juste après', () => {
    const r = duplicateVideoClip(clips, 'b');
    expect(r?.clips.map((c) => c.id).slice(0, 2)).toEqual(['a', 'b']);
    expect(r?.clips[2]).toMatchObject({ in: 2, out: 5 });
    expect(r?.clips).toHaveLength(4);
    expect(duplicateVideoClip(clips, 'zz')).toBeNull();
  });
});

describe('aimantation', () => {
  it('s’accroche au point le plus proche sous le seuil', () => {
    expect(snap(4.95, [0, 5, 10], 0.1)).toEqual({ value: 5, snapped: 5 });
    expect(snap(4.5, [0, 5, 10], 0.1)).toEqual({ value: 4.5, snapped: null });
    expect(snap(5.04, [5, 5.1], 0.1).value).toBe(5);
  });
  it('aimante un intervalle par son début ou sa fin', () => {
    expect(snapRange(3.05, 2, [0, 3, 10], 0.1)).toEqual({ start: 3, snapped: 3 });
    expect(snapRange(7.95, 2, [0, 3, 10], 0.1)).toEqual({ start: 8, snapped: 10 });
    expect(snapRange(-0.5, 1, [], 0.1).start).toBe(0);
  });
  it('rassemble les points de toutes les pistes', () => {
    const p = createProject();
    p.videoClips = [vc('a', 0, 2)];
    p.voiceClips = [{ id: 'v', mediaId: 'm', track: 'voice', start: 3, in: 0, out: 1, volume: 1 }];
    p.textClips = [{ id: 't', text: 'x', style: 'titre', x: 0.5, y: 0.5, start: 5, end: 6 }];
    const pts = snapPoints(p, 1.5, 'v');
    expect(pts).toEqual(expect.arrayContaining([0, 1.5, 2, 5, 6]));
    expect(pts).not.toContain(3);
  });
});

describe('clips libres', () => {
  const voice: VoiceClip = { id: 'v', mediaId: 'm', track: 'voice', start: 2, in: 1, out: 4, volume: 1 };
  it('rogne une voix par le début en gardant le son aligné', () => {
    const r = trimVoiceClip(voice, 'start', 0.5, 10);
    expect(r).toMatchObject({ start: 2.5, in: 1.5, out: 4 });
    const r2 = trimVoiceClip(voice, 'start', -5, 10);
    expect(r2).toMatchObject({ start: 1, in: 0 });
    const r3 = trimVoiceClip({ ...voice, start: 0.2 }, 'start', -1, 10);
    expect(r3.start).toBe(0);
    expect(r3.in).toBeCloseTo(0.8);
  });
  it('rogne une voix par la fin', () => {
    expect(trimVoiceClip(voice, 'end', 10, 5).out).toBe(5);
  });
  it('coupe une voix', () => {
    const r = splitVoiceAt(voice, 3);
    expect(r?.[0]).toMatchObject({ start: 2, in: 1, out: 2 });
    expect(r?.[1]).toMatchObject({ start: 3, in: 2, out: 4 });
    expect(splitVoiceAt(voice, 2)).toBeNull();
  });
  const text: TextClip = { id: 't', text: 'x', style: 'titre', x: 0.5, y: 0.5, start: 1, end: 3 };
  it('rogne et déplace un texte', () => {
    expect(trimSpan(text, 'start', -5).start).toBe(0);
    expect(trimSpan(text, 'end', -5).end).toBeCloseTo(1 + MIN_CLIP);
    expect(moveSpan(text, -1)).toMatchObject({ start: 0, end: 2 });
    expect(moveSpan(text, 4)).toMatchObject({ start: 4, end: 6 });
  });
  it('coupe un texte', () => {
    expect(splitText(text, 2)?.map((c) => [c.start, c.end])).toEqual([[1, 2], [2, 3]]);
    expect(splitText(text, 1)).toBeNull();
  });
  it('répartit les chevauchements sur des lignes', () => {
    const items = [
      { id: 'a', start: 0, end: 2 },
      { id: 'b', start: 1, end: 3 },
      { id: 'c', start: 2, end: 4 },
    ];
    const lanes = assignLanes(items, (i) => i);
    expect([lanes.get('a'), lanes.get('b'), lanes.get('c')]).toEqual([0, 1, 0]);
  });
});

describe('durée du projet', () => {
  it('vaut 0 pour un projet vide', () => {
    expect(projectDuration(createProject())).toBe(0);
  });
  it('suit la vidéo, sinon le dernier élément', () => {
    const p = createProject();
    p.voiceClips = [{ id: 'v', mediaId: 'm', track: 'voice', start: 3, in: 0, out: 2, volume: 1 }];
    expect(projectDuration(p)).toBe(5);
    p.videoClips = [vc('a', 0, 2)];
    expect(projectDuration(p)).toBe(2);
  });
});
