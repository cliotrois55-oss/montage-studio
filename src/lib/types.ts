export type AspectRatio = '9:16' | '4:5' | '3:4' | '1:1' | '4:3' | '16:9' | '21:9';

export interface MediaAsset {
  id: string;
  name: string;
  /** Les photos ont une durée fictive très longue, pour être étirées librement. */
  kind: 'video' | 'audio' | 'image';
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
  /** Tremblement mesuré (stabilisation) : décalages cumulés, en fraction de l'image */
  shake?: ShakeTrack;
}

export interface ShakeTrack {
  fps: number;
  x: number[];
  y: number[];
}

export type TransitionType = 'fondu' | 'noir' | 'blanc' | 'glisse' | 'glisse-haut' | 'zoom' | 'volet';

export interface Transition {
  type: TransitionType;
  /** Durée totale, centrée sur la coupe (s) */
  duration: number;
}

/** Réglages de couleur, de -1 à 1 (0 = inchangé) */
export interface ColorAdjust {
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
}

export type FilterId = 'chaud' | 'froid' | 'dore' | 'cinema' | 'retro' | 'pastel' | 'noirblanc' | 'sepia';
export type Motion = 'zoom-avant' | 'zoom-arriere' | 'gauche' | 'droite';

/** Étape d'animation, à un instant du rush (elle suit donc les coupes). */
export interface Keyframe {
  t: number;
  scale: number;
  x: number;
  y: number;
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
  /** Vitesse de lecture (1 = normale) */
  speed?: number;
  /** Transition depuis le clip précédent */
  transition?: Transition;
  color?: ColorAdjust;
  filter?: FilterId;
  rotate?: 90 | 180 | 270;
  flip?: boolean;
  motion?: Motion;
  keys?: Keyframe[];
  stabilize?: boolean;
  /** 0..1 (incrustations) */
  opacity?: number;
  /** Clip de fin d'un modèle : les nouvelles vidéos se placent avant lui */
  outro?: boolean;
}

/** Vidéo ou photo posée par-dessus. crop.scale = largeur en fraction de celle du cadre. */
export interface OverlayClip extends VideoClip {
  start: number;
}

export type AudioTrack = 'voice' | 'music' | 'sfx';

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
  speed?: number;
}

export type TextStyle = 'titre' | 'bandeau' | 'verset' | 'simple' | 'contour' | 'emoji';
export type FontId = 'instrument' | 'montserrat' | 'playfair' | 'lora' | 'bebas' | 'caveat';
export type TextAnim = 'fondu' | 'monter' | 'pop' | 'glisse' | 'machine' | 'mots';

/** Habillage commun aux textes et aux sous-titres */
export interface TextLook {
  font?: FontId;
  color?: string;
  accent?: string;
  /** Multiplicateur de taille */
  size?: number;
  anim?: TextAnim;
}

export interface TextClip extends TextLook {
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
  /** Mot important, mis en valeur */
  strong?: boolean;
}

export interface SubtitleCue {
  id: string;
  start: number;
  end: number;
  words: Word[];
  translation?: string;
}

export type SubtitleStyle = 'surligne' | 'classique' | 'karaoke' | 'impact' | 'minimal' | 'bulle';
export type SubtitleShow = 'original' | 'both' | 'translation';
export type Language = 'fr' | 'en';
export type SubtitleSource = 'voix' | 'rushs';

export interface SubtitleSettings extends TextLook {
  cues: SubtitleCue[];
  style: SubtitleStyle;
  /** Position verticale du centre, 0..1 */
  y: number;
  language: Language | null;
  source: SubtitleSource;
  visible: boolean;
  show?: SubtitleShow;
}

export type Corner = 'haut-gauche' | 'haut-droite' | 'bas-gauche' | 'bas-droite' | 'bas';

/** Signature affichée sur toute la vidéo : texte et/ou logo */
export interface Watermark {
  text: string;
  mediaId?: string;
  corner: Corner;
  opacity: number;
}

export interface Marker {
  t: number;
  /** Posé par la détection du rythme */
  beat?: boolean;
}

export interface AudioSettings {
  originalVolume: number;
  voiceVolume: number;
  musicVolume: number;
  /** Baisse la musique quand quelqu'un parle */
  ducking?: boolean;
  /** Voix studio sur la piste Voix / sur le son des vidéos */
  studioVoice?: boolean;
  studioOriginal?: boolean;
  /** Ramène toutes les voix et vidéos au même niveau */
  normalize?: boolean;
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
  audio: AudioSettings;
  overlays?: OverlayClip[];
  markers?: Marker[];
  watermark?: Watermark;
  /** Fond visible quand l'image ne remplit pas le cadre */
  background?: 'flou' | 'blanc';
  /** Modèle réutilisable, pas un montage */
  template?: boolean;
}

export type ItemKind = 'video' | 'overlay' | 'voice' | 'text' | 'cue';
export interface ItemRef {
  kind: ItemKind;
  id: string;
}
export type Selection = ItemRef | null;

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: number;
  createdAt: number;
  aspect: AspectRatio;
  duration: number;
  thumbnail: string | null;
  template?: boolean;
}
