export type AspectRatio = '9:16' | '1:1' | '16:9';

export interface MediaAsset {
  id: string;
  name: string;
  kind: 'video' | 'audio';
  /** Durée en secondes */
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  /** Petites vignettes JPEG (data URL), réparties sur la durée */
  thumbnails: string[];
  /** Pics de forme d'onde normalisés 0..1, PEAKS_PER_SECOND valeurs par seconde */
  peaks: number[];
  size: number;
  mimeType: string;
  createdAt: number;
  /** Son importé depuis un fichier (MP3…), affiché dans la médiathèque. Absent pour les prises de voix. */
  imported?: boolean;
}

export interface Crop {
  /** 1 = remplit le cadre (« cover ») */
  scale: number;
  /** Décalage du centre, en fraction de la largeur/hauteur du cadre */
  x: number;
  y: number;
}

/** Clip vidéo. La piste vidéo est magnétique : les clips s'enchaînent sans trou. */
export interface VideoClip {
  id: string;
  mediaId: string;
  /** Point d'entrée dans le rush (s) */
  in: number;
  /** Point de sortie dans le rush (s) */
  out: number;
  muted: boolean;
  /** Volume propre au clip, 0..2 */
  volume: number;
  crop: Crop;
}

export type AudioTrack = 'voice' | 'music';

/** Clip son à position libre : voix off ou musique */
export interface VoiceClip {
  id: string;
  mediaId: string;
  /** Piste : voix off (sert aux sous-titres) ou musique */
  track: AudioTrack;
  start: number;
  in: number;
  out: number;
  volume: number;
}

export type TextStyle = 'titre' | 'bandeau' | 'verset';

export interface TextClip {
  id: string;
  text: string;
  style: TextStyle;
  /** Position du centre, 0..1 dans le cadre */
  x: number;
  y: number;
  start: number;
  end: number;
}

export interface Word {
  text: string;
  start: number;
  end: number;
}

export interface SubtitleCue {
  id: string;
  start: number;
  end: number;
  words: Word[];
}

export type SubtitleStyle = 'surligne' | 'classique';
export type Language = 'fr' | 'en';
export type SubtitleSource = 'voix' | 'rushs';

export interface SubtitleSettings {
  cues: SubtitleCue[];
  style: SubtitleStyle;
  /** Position verticale du centre, 0..1 */
  y: number;
  language: Language | null;
  source: SubtitleSource;
  visible: boolean;
}

export interface Project {
  version: 1;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  aspect: AspectRatio;
  media: MediaAsset[];
  videoClips: VideoClip[];
  voiceClips: VoiceClip[];
  textClips: TextClip[];
  subtitles: SubtitleSettings;
  audio: { originalVolume: number; voiceVolume: number; musicVolume: number };
}

export type Selection =
  | { kind: 'video'; id: string }
  | { kind: 'voice'; id: string }
  | { kind: 'text'; id: string }
  | { kind: 'cue'; id: string }
  | null;

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: number;
  createdAt: number;
  aspect: AspectRatio;
  duration: number;
  thumbnail: string | null;
}
