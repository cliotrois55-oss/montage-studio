import { beforeEach, describe, expect, it } from 'vitest';
import { audioSegments, MUSIC_FADE_IN, MUSIC_FADE_OUT } from '../../src/engine/audioGraph';
import { envelopePoints } from '../../src/lib/audioEnvelope';
import { createProject, DEFAULT_CROP } from '../../src/lib/project';
import type { MediaAsset, Project } from '../../src/lib/types';
import { addAudioToProject, addMusicClip } from '../../src/store/actions';
import { useEditor } from '../../src/store/editor';
import { usePlayback } from '../../src/store/playback';

const asset = (id: string, kind: 'video' | 'audio', duration: number): MediaAsset => ({
  id,
  name: id,
  kind,
  duration,
  width: 0,
  height: 0,
  hasAudio: true,
  thumbnails: [],
  peaks: [],
  size: 1,
  mimeType: '',
  createdAt: 0,
  ...(kind === 'audio' ? { imported: true } : {}),
});

function withVideo(seconds: number): Project {
  const p = createProject('t');
  p.media = [asset('v', 'video', seconds)];
  p.videoClips = [{ id: 'c', mediaId: 'v', in: 0, out: seconds, muted: false, volume: 1, crop: { ...DEFAULT_CROP } }];
  return p;
}

describe('mixage de la musique', () => {
  it('utilise le volume Musique, et pas le volume Voix', () => {
    const p = withVideo(6);
    p.audio = { originalVolume: 1, voiceVolume: 2, musicVolume: 0.3 };
    p.voiceClips = [{ id: 'm', mediaId: 'mp3', track: 'music', start: 0, in: 0, out: 4, volume: 0.5 }];
    const seg = audioSegments(p).find((s) => s.mediaId === 'mp3');
    expect(seg?.gain).toBeCloseTo(0.15);
    expect(seg?.fadeIn).toBe(MUSIC_FADE_IN);
    expect(seg?.fadeOut).toBe(MUSIC_FADE_OUT);
  });

  it('coupe la musique à la fin des vidéos', () => {
    const p = withVideo(6);
    p.voiceClips = [{ id: 'm', mediaId: 'mp3', track: 'music', start: 2, in: 0, out: 30, volume: 1 }];
    const seg = audioSegments(p).find((s) => s.mediaId === 'mp3');
    expect(seg?.end).toBe(6);
  });

  it('n’est pas transcrite par les sous-titres « Voix off »', () => {
    const p = withVideo(6);
    p.voiceClips = [
      { id: 'm', mediaId: 'mp3', track: 'music', start: 0, in: 0, out: 4, volume: 1 },
      { id: 'v1', mediaId: 'take', track: 'voice', start: 0, in: 0, out: 2, volume: 1 },
    ];
    const ids = audioSegments(p, { original: false, voice: true, music: false }).map((s) => s.mediaId);
    expect(ids).toEqual(['take']);
  });

  it('fondus d’entrée et de sortie distincts', () => {
    const env = envelopePoints(0, 10, 1, 0.3, 1.5);
    expect(env.map((e) => e.t)).toEqual([0, 0.3, 8.5, 10]);
    // Segment très court : les fondus sont limités à la moitié
    expect(envelopePoints(0, 1, 1, 0.3, 1.5).map((e) => e.t)).toEqual([0, 0.3, 0.5, 1]);
  });
});

describe('placement d’un son importé', () => {
  beforeEach(() => {
    useEditor.getState().open(withVideo(6));
    usePlayback.getState().setTime(3);
  });
  const present = () => useEditor.getState().history?.present;

  it('le premier son commence au début, raccourci à la fin des vidéos, en une étape annulable', () => {
    addAudioToProject(asset('mp3', 'audio', 10));
    const clip = present()?.voiceClips[0];
    expect(clip).toMatchObject({ track: 'music', start: 0, in: 0, out: 6 });
    expect(useEditor.getState().selection).toEqual({ kind: 'voice', id: clip?.id });
    useEditor.getState().undo();
    expect(present()?.media.some((m) => m.id === 'mp3')).toBe(false);
    expect(present()?.voiceClips).toEqual([]);
  });

  it('les suivants se placent à la tête de lecture', () => {
    addAudioToProject(asset('mp3', 'audio', 10));
    addMusicClip('mp3');
    const second = present()?.voiceClips[1];
    expect(second).toMatchObject({ start: 3, out: 3 });
  });

  it('refuse un média vidéo', () => {
    expect(addMusicClip('v')).toBeNull();
  });
});
