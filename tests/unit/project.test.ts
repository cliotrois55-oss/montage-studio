import { describe, expect, it } from 'vitest';
import { DEFAULT_MUSIC_VOLUME, ProjectFormatError, createProject, parseProject, serializeProject, summarize, usedMediaIds } from '../../src/lib/project';
import type { MediaAsset, Project } from '../../src/lib/types';

const media = (id: string): MediaAsset => ({
  id, name: `${id}.mp4`, kind: 'video', duration: 5, width: 1920, height: 1080, hasAudio: true,
  thumbnails: ['data:image/jpeg;base64,xx'], peaks: [0.1, 0.5], size: 100, mimeType: 'video/mp4', createdAt: 1,
});

function sample(): Project {
  const p = createProject('Psaume 23', 1000);
  p.media = [media('m1'), { ...media('v1'), kind: 'audio' }];
  p.videoClips = [{ id: 'c1', mediaId: 'm1', in: 0, out: 3, muted: true, volume: 0.5, crop: { scale: 1.2, x: 0.1, y: -0.1 } }];
  p.voiceClips = [{ id: 'vc', mediaId: 'v1', track: 'voice', start: 1, in: 0, out: 2, volume: 1 }];
  p.textClips = [{ id: 't', text: 'Psaume 23', style: 'verset', x: 0.5, y: 0.2, start: 0, end: 2 }];
  p.subtitles.cues = [{ id: 'q', start: 0, end: 1, words: [{ text: 'Le', start: 0, end: 0.3 }] }];
  p.subtitles.language = 'fr';
  p.aspect = '1:1';
  return p;
}

describe('sérialisation du projet', () => {
  it('fait un aller-retour sans perte', () => {
    const p = sample();
    expect(parseProject(serializeProject(p))).toEqual(p);
  });
  it('complète un projet partiel', () => {
    const p = parseProject({ id: 'x' });
    expect(p.aspect).toBe('9:16');
    expect(p.videoClips).toEqual([]);
    expect(p.subtitles.style).toBe('surligne');
    expect(p.audio).toEqual({ originalVolume: 1, voiceVolume: 1, musicVolume: DEFAULT_MUSIC_VOLUME });
  });
  it('un ancien projet garde ses voix sur la piste Voix', () => {
    const raw = JSON.parse(serializeProject(sample())) as Record<string, unknown>;
    raw.voiceClips = [{ id: 'vc', mediaId: 'v1', start: 1, in: 0, out: 2, volume: 1 }];
    expect(parseProject(raw).voiceClips[0]?.track).toBe('voice');
  });
  it('écarte les clips dont le média a disparu et les valeurs invalides', () => {
    const raw = JSON.parse(serializeProject(sample())) as Record<string, unknown>;
    raw.media = [media('m1')];
    raw.aspect = '7:2';
    raw.textClips = [{ id: 't', style: 'néon', start: 2, end: 1 }, 'n’importe quoi'];
    const p = parseProject(raw);
    expect(p.voiceClips).toEqual([]);
    expect(p.videoClips).toHaveLength(1);
    expect(p.aspect).toBe('9:16');
    expect(p.textClips[0]?.style).toBe('titre');
    expect(p.textClips[0]?.end).toBeGreaterThan(2);
  });
  it('refuse les données illisibles', () => {
    expect(() => parseProject('{pas du json')).toThrow(ProjectFormatError);
    expect(() => parseProject([])).toThrow(ProjectFormatError);
    expect(() => parseProject({ name: 'sans id' })).toThrow(ProjectFormatError);
  });
  it('résume le projet', () => {
    const s = summarize(sample());
    expect(s).toMatchObject({ name: 'Psaume 23', duration: 3, aspect: '1:1', thumbnail: 'data:image/jpeg;base64,xx' });
    expect(summarize(createProject()).thumbnail).toBeNull();
  });
  it('liste les médias utilisés', () => {
    expect([...usedMediaIds(sample())].sort()).toEqual(['m1', 'v1']);
  });
});
