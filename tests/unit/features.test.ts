import { describe, expect, it } from 'vitest';
import { applyMatrix, clipMatrix } from '../../src/lib/color';
import { alignCutsToBeats, mapTime, mergeRanges, removeRanges, subtractRanges, tightenVoice } from '../../src/lib/cuts';
import { findBeats, findSilences, loudnessGain, profileShift, studioVoice, timeStretch } from '../../src/lib/dsp';
import { createProject, DEFAULT_CROP, FILTER_IDS, parseProject, serializeProject } from '../../src/lib/project';
import { cropAt, sceneAt } from '../../src/lib/scene';
import { makeSfx, SFX, type SfxId } from '../../src/lib/sfx';
import { autoEmphasis, cueText, distribute, fillerRanges, parseSrt, sentenceGroups, spreadTranslation, toSrt } from '../../src/lib/subtitles';
import { insertClip, templateFrom } from '../../src/lib/template';
import { layoutVideo, videoDuration } from '../../src/lib/timeline';
import type { MediaAsset, Project, SubtitleCue, VideoClip } from '../../src/lib/types';

const media = (id: string, duration: number, kind: MediaAsset['kind'] = 'video'): MediaAsset => ({
  id, name: id, kind, duration, width: 100, height: 100, hasAudio: true, thumbnails: [], peaks: [], size: 1, mimeType: '', createdAt: 0,
});
const clip = (id: string, from: number, to: number, more: Partial<VideoClip> = {}): VideoClip => ({
  id, mediaId: 'm', in: from, out: to, muted: false, volume: 1, crop: { ...DEFAULT_CROP }, ...more,
});
const project = (clips: VideoClip[]): Project => ({ ...createProject('t'), media: [media('m', 20)], videoClips: clips });
const cue = (id: string, text: string, start: number, end: number): SubtitleCue => ({ id, start, end, words: distribute(text.split(' '), start, end) });
const tone = (seconds: number, rate: number, f = 220, amp = 0.4) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / rate));

describe('transitions et scène', () => {
  const p = project([clip('a', 0, 4), clip('b', 5, 9, { transition: { type: 'fondu', duration: 1 } })]);
  it('montre les deux clips autour de la coupe, sans changer la durée', () => {
    expect(videoDuration(p.videoClips)).toBe(8);
    expect(sceneAt(p, 3).incoming).toBeNull();
    const mid = sceneAt(p, 4);
    expect(mid.main?.clip.id).toBe('a');
    expect(mid.incoming?.clip.id).toBe('b');
    expect(mid.transition?.progress).toBeCloseTo(0.5);
    expect(sceneAt(p, 3.75).incoming?.src).toBeCloseTo(4.75);
    expect(sceneAt(p, 4.6).main?.clip.id).toBe('b');
  });
  it('tient compte de la vitesse', () => {
    const fast = project([clip('a', 2, 10, { speed: 2 })]);
    expect(videoDuration(fast.videoClips)).toBe(4);
    expect(sceneAt(fast, 1).main?.src).toBeCloseTo(4);
  });
  it('interpole les images clés', () => {
    const c = clip('a', 0, 4, { keys: [{ t: 0, scale: 1, x: 0, y: 0 }, { t: 2, scale: 2, x: 0.2, y: 0 }] });
    expect(cropAt(c, 0).scale).toBeCloseTo(1);
    expect(cropAt(c, 1).scale).toBeCloseTo(1.5, 1);
    expect(cropAt(c, 3).scale).toBeCloseTo(2);
  });
});

describe('retirer des passages', () => {
  it('fusionne, soustrait et décale les temps', () => {
    expect(mergeRanges([{ start: 3, end: 4 }, { start: 1, end: 2 }, { start: 1.5, end: 2.5 }])).toEqual([{ start: 1, end: 2.5 }, { start: 3, end: 4 }]);
    expect(subtractRanges(0, 5, [{ start: 1, end: 2 }])).toEqual([{ start: 0, end: 1 }, { start: 2, end: 5 }]);
    expect(mapTime(5, [{ start: 1, end: 2 }, { start: 3, end: 4 }])).toBe(3);
  });
  it('garde textes, voix et sous-titres calés', () => {
    const p = project([clip('a', 0, 10)]);
    p.voiceClips = [{ id: 'v', mediaId: 'm', track: 'voice', start: 0, in: 0, out: 10, volume: 1 }, { id: 'z', mediaId: 'm', track: 'music', start: 0, in: 0, out: 10, volume: 1 }];
    p.textClips = [{ id: 't', text: 'x', style: 'titre', x: 0.5, y: 0.5, start: 6, end: 8 }];
    p.subtitles.cues = [cue('s1', 'retiré en entier', 2.2, 3.8), cue('s2', 'gardé plus loin', 5, 6)];
    const r = removeRanges(p, [{ start: 2, end: 4 }], { cutVoice: true });
    expect(layoutVideo(r.videoClips).map((x) => [x.start, x.end])).toEqual([[0, 2], [2, 8]]);
    expect(r.voiceClips.filter((c) => c.track === 'voice').map((c) => [c.start, c.in, c.out])).toEqual([[0, 0, 2], [2, 4, 10]]);
    expect(r.voiceClips.filter((c) => c.track === 'music')).toHaveLength(1);
    expect(r.textClips[0]).toMatchObject({ start: 4, end: 6 });
    expect(r.subtitles.cues.map((c) => [c.id, c.start])).toEqual([['s2', 3]]);
  });
  it('resserre une voix et cale les coupes sur le rythme', () => {
    const parts = tightenVoice({ id: 'v', mediaId: 'm', track: 'voice', start: 1, in: 0, out: 6, volume: 1 }, [{ start: 2, end: 3 }]);
    expect(parts).toHaveLength(2);
    expect(parts[1]?.start).toBeCloseTo(3);
    const p = alignCutsToBeats(project([clip('a', 0, 2.1), clip('b', 5, 8)]), [0, 1, 2, 3, 4]);
    expect(layoutVideo(p.videoClips)[1]?.start).toBeCloseTo(2, 1);
  });
});

describe('traitement du son', () => {
  const rate = 16000;
  it('trouve les silences', () => {
    const data = new Float32Array(rate * 4);
    data.set(tone(1, rate), 0);
    data.set(tone(1, rate), rate * 3);
    const s = findSilences(data, rate);
    expect(s).toHaveLength(1);
    expect(s[0]?.start).toBeGreaterThan(0.95);
    expect(s[0]?.end).toBeLessThan(3.05);
    expect((s[0]?.end ?? 0) - (s[0]?.start ?? 0)).toBeGreaterThan(1.5);
  });
  it('remonte une voix faible et baisse une voix forte', () => {
    expect(loudnessGain(tone(3, 48000, 440, 0.03), 48000)).toBeGreaterThan(2);
    expect(loudnessGain(tone(3, 48000, 440, 0.95), 48000)).toBeLessThan(1);
  });
  it('change la vitesse sans changer la hauteur', async () => {
    const [out] = await timeStretch([tone(4, rate, 200)], rate, 2);
    if (!out) throw new Error('vide');
    expect(out.length / rate).toBeCloseTo(2, 1);
    let crossings = 0;
    const from = Math.round(out.length * 0.2);
    const to = Math.round(out.length * 0.8);
    for (let i = from; i < to; i++) if ((out[i - 1] ?? 0) < 0 && (out[i] ?? 0) >= 0) crossings++;
    expect(crossings / ((to - from) / rate)).toBeGreaterThan(190);
    expect(crossings / ((to - from) / rate)).toBeLessThan(210);
  });
  it('la voix studio réduit le souffle sans produire de valeur invalide', async () => {
    const r = 48000;
    let seed = 1;
    const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.03;
    const data = Float32Array.from({ length: r * 4 }, (_, i) => noise() + (i > r * 1.5 && i < r * 3 ? 0.3 * Math.sin((2 * Math.PI * 300 * i) / r) : 0));
    const out = await studioVoice(data, r);
    expect(out.length).toBe(data.length);
    expect(out.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
    const rms = (d: Float32Array, a: number, b: number) => Math.sqrt(d.slice(a * r, b * r).reduce((s, v) => s + v * v, 0) / ((b - a) * r));
    expect(rms(out, 2, 2.8) / rms(out, 0.5, 1.2)).toBeGreaterThan((rms(data, 2, 2.8) / rms(data, 0.5, 1.2)) * 1.5);
  });
  it('trouve 120 battements par minute', () => {
    const r = 22050;
    const data = Float32Array.from({ length: r * 12 }, (_, i) => Math.sin((2 * Math.PI * 90 * i) / r) * Math.exp(-18 * ((i / r) % 0.5)));
    const { bpm, beats } = findBeats(data, r);
    expect(bpm).toBeGreaterThan(117);
    expect(bpm).toBeLessThan(123);
    expect(beats.length).toBeGreaterThan(18);
    for (const b of beats.slice(1, -1)) expect(Math.min(b % 0.5, 0.5 - (b % 0.5))).toBeLessThan(0.06);
  });
  it('fabrique tous les bruitages', () => {
    for (const id of Object.keys(SFX) as SfxId[]) {
      const d = makeSfx(id);
      expect(d.length / 48000).toBeCloseTo(SFX[id].duration, 1);
      const peak = d.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      expect(peak).toBeGreaterThan(0.1);
      expect(peak).toBeLessThanOrEqual(1);
    }
  });
  it('mesure un décalage entre deux images', () => {
    const a = Float32Array.from({ length: 80 }, (_, i) => Math.sin(i / 3) + Math.sin(i / 7));
    const b = Float32Array.from({ length: 80 }, (_, i) => Math.sin((i - 3) / 3) + Math.sin((i - 3) / 7));
    expect(Math.abs(profileShift(a, b, 8))).toBeCloseTo(3, 0);
  });
});

describe('couleurs', () => {
  it('réglages neutres : aucun traitement', () => {
    expect(clipMatrix(undefined, undefined)).toBeNull();
  });
  it('saturation à zéro donne du gris, la chaleur réchauffe', () => {
    const gray = clipMatrix({ brightness: 0, contrast: 0, saturation: -1, warmth: 0 }, undefined);
    if (!gray) throw new Error('matrice');
    const [r, g, b] = applyMatrix(gray, 1, 0.2, 0.1);
    expect(r).toBeCloseTo(g, 2);
    expect(g).toBeCloseTo(b, 2);
    const warm = clipMatrix({ brightness: 0, contrast: 0, saturation: 0, warmth: 1 }, undefined);
    if (!warm) throw new Error('matrice');
    const w = applyMatrix(warm, 0.5, 0.5, 0.5);
    expect(w[0]).toBeGreaterThan(w[2]);
    for (const f of FILTER_IDS) expect(clipMatrix(undefined, f)).not.toBeNull();
  });
});

describe('sous-titres', () => {
  it('lit un SRT et un VTT', () => {
    const cues = [cue('a', 'Que la grâce', 0.5, 1.5), cue('b', 'vous soit donnée', 2, 3)];
    expect(parseSrt(toSrt(cues)).map(cueText)).toEqual(['Que la grâce', 'vous soit donnée']);
    const vtt = parseSrt('WEBVTT\n\n00:01.000 --> 00:02.500 align:start\n<v Anne>Bonjour <b>toi</b>\n');
    expect(vtt.map(cueText)).toEqual(['Bonjour toi']);
    expect(vtt[0]).toMatchObject({ start: 1, end: 2.5 });
    expect(parseSrt('pas un sous-titre')).toEqual([]);
  });
  it('choisit des mots importants, jamais les petits mots', () => {
    const strong = autoEmphasis([cue('a', 'la grâce de Dieu est avec nous', 0, 2)]).flatMap((c) => c.words.filter((w) => w.strong).map((w) => w.text));
    expect(strong.length).toBeGreaterThan(0);
    expect(strong).not.toContain('la');
    expect(strong).not.toContain('de');
  });
  it('répartit une traduction sur les sous-titres de la phrase', () => {
    const cues = [cue('a', 'Que la grâce', 0, 1), cue('b', 'soit avec vous.', 1, 2), cue('c', 'Amen.', 2, 3)];
    const groups = sentenceGroups(cues);
    expect(groups.map((g) => g.text)).toEqual(['Que la grâce soit avec vous.', 'Amen.']);
    const first = groups[0];
    if (!first) throw new Error('groupe');
    const parts = spreadTranslation(cues, first, 'May grace be with you.');
    expect(parts).toHaveLength(2);
    expect(parts.join(' ')).toBe('May grace be with you.');
    expect(parts.every((x) => x.length > 0)).toBe(true);
  });
  it('repère les « euh »', () => {
    expect(fillerRanges([cue('a', 'alors euh on commence', 0, 2)])).toHaveLength(1);
    expect(fillerRanges([cue('a', 'alors on commence', 0, 2)])).toHaveLength(0);
  });
});

describe('modèles et sauvegarde', () => {
  it('garde l’intro et la fin, et insère les nouvelles vidéos entre les deux', () => {
    const p = project([clip('intro', 0, 2), clip('milieu', 2, 8), clip('fin', 8, 10)]);
    p.textClips = [{ id: 't1', text: 'Titre', style: 'titre', x: 0.5, y: 0.5, start: 0, end: 2 }, { id: 't2', text: 'Abonne-toi', style: 'titre', x: 0.5, y: 0.5, start: 8, end: 10 }];
    p.subtitles.cues = [cue('a', 'bonjour', 0, 1)];
    const t: Project = { ...p, ...templateFrom(p, { intro: true, outro: true, texts: true, music: false }) };
    expect(t.videoClips.map((c) => c.id)).toEqual(['intro', 'fin']);
    expect(t.subtitles.cues).toEqual([]);
    expect(t.textClips.map((x) => x.start)).toEqual([0, 2]);
    const next = insertClip(t, clip('neuf', 0, 5));
    expect(next.videoClips.map((c) => c.id)).toEqual(['intro', 'neuf', 'fin']);
    expect(next.textClips.map((x) => x.start)).toEqual([0, 7]);
  });
  it('relit tous les nouveaux réglages à l’identique', () => {
    const p = project([
      clip('a', 0, 4, { speed: 1.5, filter: FILTER_IDS[0], rotate: 90, flip: true, motion: 'zoom-avant', stabilize: true, outro: true, color: { brightness: 0.1, contrast: 0, saturation: 0.2, warmth: -0.3 } }),
      clip('b', 0, 4, { transition: { type: 'fondu', duration: 0.8 }, keys: [{ t: 1, scale: 1.2, x: 0, y: 0 }] }),
    ]);
    p.overlays = [{ ...clip('o', 0, 2), start: 1, opacity: 0.5 }];
    p.markers = [{ t: 1 }, { t: 2, beat: true }];
    p.watermark = { text: '@test', corner: 'bas', opacity: 0.8 };
    p.background = 'flou';
    p.aspect = '4:5';
    p.subtitles = { ...p.subtitles, style: 'karaoke', show: 'both', font: 'lora', anim: 'pop', cues: [{ ...cue('s', 'bonjour toi', 0, 1), translation: 'hello you' }] };
    expect(parseProject(JSON.parse(serializeProject(p)))).toEqual(JSON.parse(JSON.stringify(p)));
  });
});
