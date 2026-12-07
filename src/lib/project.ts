import { newId } from './ids';
import { projectDuration } from './timeline';
import type {
  AspectRatio,
  ColorAdjust,
  Corner,
  Crop,
  FilterId,
  FontId,
  Keyframe,
  Marker,
  MediaAsset,
  Motion,
  OverlayClip,
  Project,
  ProjectSummary,
  SubtitleCue,
  SubtitleSettings,
  SubtitleShow,
  SubtitleStyle,
  TextAnim,
  TextClip,
  TextLook,
  TextStyle,
  TransitionType,
  VideoClip,
  VoiceClip,
  Watermark,
  Word,
} from './types';

export const ASPECTS: Record<AspectRatio, { width: number; height: number; label: string }> = {
  '9:16': { width: 1080, height: 1920, label: 'Vertical 9:16 (Reels, TikTok, Shorts)' },
  '4:5': { width: 1080, height: 1350, label: 'Portrait 4:5 (publication Instagram)' },
  '3:4': { width: 1080, height: 1440, label: 'Portrait 3:4' },
  '1:1': { width: 1080, height: 1080, label: 'Carré 1:1' },
  '4:3': { width: 1440, height: 1080, label: 'Classique 4:3' },
  '16:9': { width: 1920, height: 1080, label: 'Horizontal 16:9 (YouTube)' },
  '21:9': { width: 1920, height: 824, label: 'Cinéma 21:9' },
};

export const TEXT_STYLE_IDS: readonly TextStyle[] = ['titre', 'bandeau', 'verset', 'simple', 'contour', 'emoji'];
export const SUBTITLE_STYLE_IDS: readonly SubtitleStyle[] = ['surligne', 'classique', 'karaoke', 'impact', 'minimal', 'bulle'];
export const TRANSITION_IDS: readonly TransitionType[] = ['fondu', 'noir', 'blanc', 'glisse', 'glisse-haut', 'zoom', 'volet'];
export const FILTER_IDS: readonly FilterId[] = ['chaud', 'froid', 'dore', 'cinema', 'retro', 'pastel', 'noirblanc', 'sepia'];
export const MOTION_IDS: readonly Motion[] = ['zoom-avant', 'zoom-arriere', 'gauche', 'droite'];
export const FONT_IDS: readonly FontId[] = ['instrument', 'montserrat', 'playfair', 'lora', 'bebas', 'caveat'];
export const ANIM_IDS: readonly TextAnim[] = ['fondu', 'monter', 'pop', 'glisse', 'machine', 'mots'];
export const CORNER_IDS: readonly Corner[] = ['haut-gauche', 'haut-droite', 'bas-gauche', 'bas-droite', 'bas'];
export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;
export const NEUTRAL_COLOR: ColorAdjust = { brightness: 0, contrast: 0, saturation: 0, warmth: 0 };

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
    audio: { originalVolume: 1, voiceVolume: 1, musicVolume: DEFAULT_MUSIC_VOLUME, ducking: true },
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

const within = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Valeur facultative : absente si elle n'est pas dans la liste. */
const maybe = <T extends string>(v: unknown, opts: readonly T[]): T | undefined =>
  typeof v === 'string' && (opts as readonly string[]).includes(v) ? (v as T) : undefined;
const hex = (v: unknown): string | undefined => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined);
/** Retire les champs absents, pour garder des projets compacts. */
function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

function parseLook(v: Obj): TextLook {
  return compact<TextLook>({
    font: maybe(v.font, FONT_IDS),
    color: hex(v.color),
    accent: hex(v.accent),
    size: typeof v.size === 'number' ? within(num(v.size, 1), 0.4, 3) : undefined,
    anim: maybe(v.anim, ANIM_IDS),
  });
}

function parseColor(v: unknown): ColorAdjust | undefined {
  if (!isObj(v)) return undefined;
  const c = (k: keyof ColorAdjust) => within(num(v[k], 0), -1, 1);
  return { brightness: c('brightness'), contrast: c('contrast'), saturation: c('saturation'), warmth: c('warmth') };
}

const parseSpeed = (v: unknown): number | undefined => {
  const s = within(num(v, 1), MIN_SPEED, MAX_SPEED);
  return s === 1 ? undefined : s;
};

function parseKey(v: unknown): Keyframe | null {
  if (!isObj(v) || typeof v.t !== 'number') return null;
  return { t: num(v.t, 0), scale: Math.max(0.05, num(v.scale, 1)), x: num(v.x, 0), y: num(v.y, 0) };
}

function parseCrop(v: unknown): Crop {
  if (!isObj(v)) return { ...DEFAULT_CROP };
  return { scale: Math.max(0.2, num(v.scale, 1)), x: num(v.x, 0), y: num(v.y, 0) };
}

function parseMedia(v: unknown): MediaAsset | null {
  if (!isObj(v) || typeof v.id !== 'string') return null;
  return {
    id: v.id,
    name: str(v.name, 'Média'),
    kind: oneOf(v.kind, ['video', 'audio', 'image'] as const, 'video'),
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
    ...(isObj(v.shake) ? { shake: { fps: Math.max(1, num(v.shake.fps, 15)), x: arr(v.shake.x).map((n) => num(n, 0)), y: arr(v.shake.y).map((n) => num(n, 0)) } } : {}),
  };
}

function parseVideoClip(v: unknown): VideoClip | null {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.mediaId !== 'string') return null;
  const inP = Math.max(0, num(v.in, 0));
  const out = Math.max(inP, num(v.out, inP));
  const tr = isObj(v.transition) ? v.transition : null;
  const trType = tr ? maybe(tr.type, TRANSITION_IDS) : undefined;
  const keys = arr(v.keys).map(parseKey).filter(nonNull);
  return compact<VideoClip>({
    id: v.id,
    mediaId: v.mediaId,
    in: inP,
    out,
    muted: bool(v.muted, false),
    volume: num(v.volume, 1),
    crop: parseCrop(v.crop),
    speed: parseSpeed(v.speed),
    transition: tr && trType ? { type: trType, duration: within(num(tr.duration, 0.6), 0.1, 3) } : undefined,
    color: parseColor(v.color),
    filter: maybe(v.filter, FILTER_IDS),
    rotate: v.rotate === 90 || v.rotate === 180 || v.rotate === 270 ? v.rotate : undefined,
    flip: v.flip === true ? true : undefined,
    motion: maybe(v.motion, MOTION_IDS),
    keys: keys.length ? keys : undefined,
    stabilize: v.stabilize === true ? true : undefined,
    outro: v.outro === true ? true : undefined,
    opacity: typeof v.opacity === 'number' ? within(num(v.opacity, 1), 0, 1) : undefined,
  });
}

function parseOverlay(v: unknown): OverlayClip | null {
  const clip = parseVideoClip(v);
  if (!clip || !isObj(v)) return null;
  return { ...clip, crop: isObj(v.crop) ? { scale: Math.max(0.03, num(v.crop.scale, 0.4)), x: num(v.crop.x, 0), y: num(v.crop.y, 0) } : { scale: 0.4, x: 0, y: 0 }, start: Math.max(0, num(v.start, 0)) };
}

function parseWatermark(v: unknown, mediaIds: ReadonlySet<string>): Watermark | undefined {
  if (!isObj(v)) return undefined;
  return compact<Watermark>({
    text: str(v.text, ''),
    mediaId: typeof v.mediaId === 'string' && mediaIds.has(v.mediaId) ? v.mediaId : undefined,
    corner: oneOf(v.corner, CORNER_IDS, 'bas'),
    opacity: within(num(v.opacity, 0.8), 0.1, 1),
  });
}

function parseMarker(v: unknown): Marker | null {
  if (!isObj(v) || typeof v.t !== 'number') return null;
  return { t: Math.max(0, num(v.t, 0)), ...(v.beat === true ? { beat: true } : {}) };
}

function parseVoiceClip(v: unknown): VoiceClip | null {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.mediaId !== 'string') return null;
  const inP = Math.max(0, num(v.in, 0));
  return compact<VoiceClip>({
    id: v.id,
    mediaId: v.mediaId,
    track: oneOf(v.track, ['voice', 'music', 'sfx'] as const, 'voice'),
    start: Math.max(0, num(v.start, 0)),
    in: inP,
    out: Math.max(inP, num(v.out, inP)),
    volume: num(v.volume, 1),
    speed: parseSpeed(v.speed),
  });
}

function parseText(v: unknown): TextClip | null {
  if (!isObj(v) || typeof v.id !== 'string') return null;
  const start = Math.max(0, num(v.start, 0));
  return {
    id: v.id,
    text: str(v.text, ''),
    style: oneOf<TextStyle>(v.style, TEXT_STYLE_IDS, 'titre'),
    x: num(v.x, 0.5),
    y: num(v.y, 0.3),
    start,
    end: Math.max(start + 0.1, num(v.end, start + 3)),
    ...parseLook(v),
  };
}

function parseWord(v: unknown): Word | null {
  if (!isObj(v)) return null;
  const start = num(v.start, 0);
  return { text: str(v.text, ''), start, end: Math.max(start, num(v.end, start)), ...(v.strong === true ? { strong: true } : {}) };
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
    ...(typeof v.translation === 'string' && v.translation ? { translation: v.translation } : {}),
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
  const overlays = arr(data.overlays).map(parseOverlay).filter(nonNull).filter((c) => mediaIds.has(c.mediaId));
  const markers = arr(data.markers).map(parseMarker).filter(nonNull);
  const flag = (k: string) => (audio[k] === true ? { [k]: true } : {});
  return compact<Project>({
    version: 1,
    id: data.id,
    name: str(data.name, 'Projet sans nom'),
    createdAt: num(data.createdAt, Date.now()),
    updatedAt: num(data.updatedAt, Date.now()),
    aspect: oneOf<AspectRatio>(data.aspect, Object.keys(ASPECTS) as AspectRatio[], '9:16'),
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
      style: oneOf(subs.style, SUBTITLE_STYLE_IDS, def.style),
      y: num(subs.y, def.y),
      language: subs.language === 'fr' || subs.language === 'en' ? subs.language : null,
      source: oneOf(subs.source, ['voix', 'rushs'] as const, def.source),
      visible: bool(subs.visible, true),
      ...parseLook(subs),
      ...compact({ show: maybe<SubtitleShow>(subs.show, ['original', 'both', 'translation']) }),
    },
    audio: {
      originalVolume: num(audio.originalVolume, 1),
      voiceVolume: num(audio.voiceVolume, 1),
      musicVolume: num(audio.musicVolume, DEFAULT_MUSIC_VOLUME),
      ...flag('ducking'),
      ...flag('studioVoice'),
      ...flag('studioOriginal'),
      ...flag('normalize'),
    },
    overlays: overlays.length ? overlays : undefined,
    markers: markers.length ? markers : undefined,
    watermark: parseWatermark(data.watermark, mediaIds),
    background: maybe(data.background, ['flou', 'blanc'] as const),
    template: data.template === true ? true : undefined,
  });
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
    ...(p.template ? { template: true } : {}),
  };
}

/** Identifiants des médias encore utilisés par le montage. */
export function usedMediaIds(p: Project): Set<string> {
  return new Set([...p.videoClips.map((c) => c.mediaId), ...p.voiceClips.map((c) => c.mediaId), ...(p.overlays ?? []).map((c) => c.mediaId), ...(p.watermark?.mediaId ? [p.watermark.mediaId] : [])]);
}
