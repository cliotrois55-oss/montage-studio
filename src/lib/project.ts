import { newId } from './ids';
import { projectDuration } from './timeline';
import type {
  AspectRatio,
  Crop,
  MediaAsset,
  Project,
  ProjectSummary,
  SubtitleCue,
  SubtitleSettings,
  TextClip,
  TextStyle,
  VideoClip,
  VoiceClip,
  Word,
} from './types';

export const ASPECTS: Record<AspectRatio, { width: number; height: number; label: string }> = {
  '9:16': { width: 1080, height: 1920, label: 'Vertical 9:16 (Reels)' },
  '1:1': { width: 1080, height: 1080, label: 'Carré 1:1' },
  '16:9': { width: 1920, height: 1080, label: 'Horizontal 16:9' },
};

export const DEFAULT_CROP: Crop = { scale: 1, x: 0, y: 0 };

/** Volume de départ de la musique : en fond, sous la voix. */
export const DEFAULT_MUSIC_VOLUME = 0.35;

export function defaultSubtitles(): SubtitleSettings {
  return { cues: [], style: 'surligne', y: 0.72, language: null, source: 'voix', visible: true };
}

export function createProject(name = 'Nouveau projet', now = Date.now()): Project {
  return {
    version: 1,
    id: newId(),
    name,
    createdAt: now,
    updatedAt: now,
    aspect: '9:16',
    media: [],
    videoClips: [],
    voiceClips: [],
    textClips: [],
    subtitles: defaultSubtitles(),
    audio: { originalVolume: 1, voiceVolume: 1, musicVolume: DEFAULT_MUSIC_VOLUME },
  };
}

export function serializeProject(p: Project): string {
  return JSON.stringify(p);
}

export class ProjectFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectFormatError';
  }
}

/* ---------- Validation défensive (données relues depuis le stockage) ---------- */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, d: string): string => (typeof v === 'string' ? v : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const oneOf = <T extends string>(v: unknown, opts: readonly T[], d: T): T =>
  typeof v === 'string' && (opts as readonly string[]).includes(v) ? (v as T) : d;

function parseCrop(v: unknown): Crop {
  if (!isObj(v)) return { ...DEFAULT_CROP };
  return { scale: Math.max(0.2, num(v.scale, 1)), x: num(v.x, 0), y: num(v.y, 0) };
}

function parseMedia(v: unknown): MediaAsset | null {
  if (!isObj(v) || typeof v.id !== 'string') return null;
  return {
    id: v.id,
    name: str(v.name, 'Média'),
    kind: oneOf(v.kind, ['video', 'audio'] as const, 'video'),
    duration: Math.max(0, num(v.duration, 0)),
    width: num(v.width, 0),
    height: num(v.height, 0),
    hasAudio: bool(v.hasAudio, false),
    thumbnails: arr(v.thumbnails).filter((t): t is string => typeof t === 'string'),
    peaks: arr(v.peaks).filter((t): t is number => typeof t === 'number'),
    size: num(v.size, 0),
    mimeType: str(v.mimeType, ''),
    createdAt: num(v.createdAt, 0),
    ...(v.imported === true ? { imported: true } : {}),
  };
}

function parseVideoClip(v: unknown): VideoClip | null {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.mediaId !== 'string') return null;
  const inP = Math.max(0, num(v.in, 0));
  const out = Math.max(inP, num(v.out, inP));
  return {
    id: v.id,
    mediaId: v.mediaId,
    in: inP,
    out,
    muted: bool(v.muted, false),
    volume: num(v.volume, 1),
    crop: parseCrop(v.crop),
  };
}

function parseVoiceClip(v: unknown): VoiceClip | null {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.mediaId !== 'string') return null;
  const inP = Math.max(0, num(v.in, 0));
  return {
    id: v.id,
    mediaId: v.mediaId,
    track: oneOf(v.track, ['voice', 'music'] as const, 'voice'),
    start: Math.max(0, num(v.start, 0)),
    in: inP,
    out: Math.max(inP, num(v.out, inP)),
    volume: num(v.volume, 1),
  };
}

function parseText(v: unknown): TextClip | null {
  if (!isObj(v) || typeof v.id !== 'string') return null;
  const start = Math.max(0, num(v.start, 0));
  return {
    id: v.id,
    text: str(v.text, ''),
    style: oneOf<TextStyle>(v.style, ['titre', 'bandeau', 'verset'], 'titre'),
    x: num(v.x, 0.5),
    y: num(v.y, 0.3),
    start,
    end: Math.max(start + 0.1, num(v.end, start + 3)),
  };
}

function parseWord(v: unknown): Word | null {
  if (!isObj(v)) return null;
  const start = num(v.start, 0);
  return { text: str(v.text, ''), start, end: Math.max(start, num(v.end, start)) };
}

function parseCue(v: unknown): SubtitleCue | null {
  if (!isObj(v) || typeof v.id !== 'string') return null;
  const start = Math.max(0, num(v.start, 0));
  return {
    id: v.id,
    start,
    end: Math.max(start + 0.05, num(v.end, start + 1)),
    words: arr(v.words)
      .map(parseWord)
      .filter((w): w is Word => w !== null),
  };
}

function nonNull<T>(v: T | null): v is T {
  return v !== null;
}

/** Relit un projet sérialisé ; complète les champs manquants. Lève ProjectFormatError si irrécupérable. */
export function parseProject(input: unknown): Project {
  let data: unknown = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input) as unknown;
    } catch {
      throw new ProjectFormatError('Le fichier du projet est illisible.');
    }
  }
  if (!isObj(data) || typeof data.id !== 'string') throw new ProjectFormatError('Ce n’est pas un projet Montage Studio.');
  const subs = isObj(data.subtitles) ? data.subtitles : {};
  const def = defaultSubtitles();
  const audio = isObj(data.audio) ? data.audio : {};
  const media = arr(data.media).map(parseMedia).filter(nonNull);
  const mediaIds = new Set(media.map((m) => m.id));
  return {
    version: 1,
    id: data.id,
    name: str(data.name, 'Projet sans nom'),
    createdAt: num(data.createdAt, Date.now()),
    updatedAt: num(data.updatedAt, Date.now()),
    aspect: oneOf<AspectRatio>(data.aspect, ['9:16', '1:1', '16:9'], '9:16'),
    media,
    videoClips: arr(data.videoClips)
      .map(parseVideoClip)
      .filter(nonNull)
      .filter((c) => mediaIds.has(c.mediaId)),
    voiceClips: arr(data.voiceClips)
      .map(parseVoiceClip)
      .filter(nonNull)
      .filter((c) => mediaIds.has(c.mediaId)),
    textClips: arr(data.textClips).map(parseText).filter(nonNull),
    subtitles: {
      cues: arr(subs.cues).map(parseCue).filter(nonNull),
      style: oneOf(subs.style, ['surligne', 'classique'] as const, def.style),
      y: num(subs.y, def.y),
      language: subs.language === 'fr' || subs.language === 'en' ? subs.language : null,
      source: oneOf(subs.source, ['voix', 'rushs'] as const, def.source),
      visible: bool(subs.visible, true),
    },
    audio: {
      originalVolume: num(audio.originalVolume, 1),
      voiceVolume: num(audio.voiceVolume, 1),
      musicVolume: num(audio.musicVolume, DEFAULT_MUSIC_VOLUME),
    },
  };
}

export function summarize(p: Project): ProjectSummary {
  const first = p.videoClips[0];
  const media = first ? p.media.find((m) => m.id === first.mediaId) : undefined;
  return {
    id: p.id,
    name: p.name,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    aspect: p.aspect,
    duration: projectDuration(p),
    thumbnail: media?.thumbnails[0] ?? null,
  };
}

/** Identifiants des médias encore utilisés par le montage. */
export function usedMediaIds(p: Project): Set<string> {
  return new Set([...p.videoClips.map((c) => c.mediaId), ...p.voiceClips.map((c) => c.mediaId)]);
}
