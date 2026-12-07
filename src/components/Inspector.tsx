import { useState } from 'react';
import { measureShake } from '../engine/analyze';
import { CancelledError } from '../engine/ffmpeg';
import { importImage, isImageFile } from '../engine/importMedia';
import { containScale, orientedSize } from '../engine/render';
import { setRawMic, useMics } from '../engine/voiceFlow';
import { filterLabel } from '../lib/color';
import { ASPECTS, CORNER_IDS, FILTER_IDS, MAX_SPEED, MIN_SPEED, NEUTRAL_COLOR, TRANSITION_IDS } from '../lib/project';
import { cropAt } from '../lib/scene';
import { SFX, type SfxId } from '../lib/sfx';
import { clipLength, layoutVideo } from '../lib/timeline';
import { formatDuration, formatTimecode } from '../lib/timecode';
import type { AspectRatio, AudioSettings, AudioTrack, ColorAdjust, Corner, ItemRef, Motion, Project, TransitionType, VideoClip, VoiceClip, Watermark } from '../lib/types';
import {
  addSfx,
  alignToBeats,
  applyColorToAll,
  applyTransitionToAll,
  clearMarkers,
  deleteSelection,
  detachAudio,
  duplicateSelection,
  editCrop,
  freezeFrame,
  hasKeyAt,
  markBeats,
  removeSilencesWithNotice,
  sourceTimeAt,
  toggleKeyframe,
  updateClip,
  updateVoice,
} from '../store/actions';
import { useEditor, useProject } from '../store/editor';
import { notify } from '../store/notices';
import { usePlayback } from '../store/playback';
import { Check, Chips, Fold, Slider } from './controls';
import { Icon } from './Icon';
import { TextEditor } from './TextPanel';

const signed = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`;
const times = (v: number) => `×${String(Math.round(v * 100) / 100).replace('.', ',')}`;
const secs = (v: number) => `${v.toFixed(1).replace('.', ',')} s`;

const TRANSITION_LABEL: Record<TransitionType, string> = {
  fondu: 'Fondu',
  noir: 'Par le noir',
  blanc: 'Par le blanc',
  glisse: 'Glissé',
  'glisse-haut': 'Vers le haut',
  zoom: 'Zoom',
  volet: 'Volet',
};

function ClipActions() {
  return (
    <div className="row">
      <button type="button" className="btn btn-sm" onClick={duplicateSelection}>
        <Icon name="copy" size={16} />
        Dupliquer
      </button>
      <button type="button" className="btn btn-sm" onClick={deleteSelection}>
        <Icon name="trash" size={16} />
        Supprimer
      </button>
    </div>
  );
}

function SpeedField({ value, onChange }: { value: number; onChange: (v: number | undefined) => void }) {
  return (
    <>
      <Slider label="Vitesse" value={value} min={MIN_SPEED} max={MAX_SPEED} step={0.05} format={times} testId="speed" onChange={(v) => {
        onChange(v === 1 ? undefined : v);
      }} />
      <Chips
        label="Vitesses courantes"
        value={String(value)}
        options={[
          ['0.5', 'Ralenti'],
          ['1', 'Normale'],
          ['1.25', '×1,25'],
          ['1.5', '×1,5'],
          ['2', '×2'],
        ]}
        onChange={(v) => {
          onChange(v === '1' ? undefined : Number(v));
        }}
      />
    </>
  );
}

function Stabilize({ clipRef, clip, project }: { clipRef: ItemRef; clip: VideoClip; project: Project }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [ctrl, setCtrl] = useState<AbortController | null>(null);
  const media = project.media.find((m) => m.id === clip.mediaId);
  if (media?.kind !== 'video') return null;
  const enable = async () => {
    if (!media.shake) {
      const c = new AbortController();
      setCtrl(c);
      setProgress(0);
      try {
        const shake = await measureShake(media, setProgress, c.signal);
        useEditor.getState().apply((p) => ({
          ...p,
          media: p.media.map((m) => (m.id === media.id ? { ...m, shake } : m)),
          videoClips: p.videoClips.map((x) => (x.id === clip.id ? { ...x, stabilize: true } : x)),
          overlays: p.overlays?.map((x) => (x.id === clip.id ? { ...x, stabilize: true } : x)),
        }));
      } catch (e) {
        if (!(e instanceof CancelledError)) notify({ tone: 'error', title: 'La vidéo n’a pas pu être stabilisée.', help: 'Réessaie après avoir rechargé la page.' });
      } finally {
        setProgress(null);
        setCtrl(null);
      }
      return;
    }
    updateClip(clipRef, (c) => ({ ...c, stabilize: true }));
  };
  if (progress !== null) {
    return (
      <div className="progress-box" role="status">
        <span>Mesure du tremblement : {Math.round(progress * 100)} %</span>
        <button type="button" className="btn btn-sm" onClick={() => ctrl?.abort()}>
          Annuler
        </button>
      </div>
    );
  }
  return (
    <Check
      label="Stabiliser (moins de tremblement)"
      checked={clip.stabilize === true}
      onChange={(v) => {
        if (v) void enable();
        else updateClip(clipRef, (c) => ({ ...c, stabilize: undefined }));
      }}
    />
  );
}

function VideoSection({ project, clip, clipRef }: { project: Project; clip: VideoClip; clipRef: ItemRef }) {
  const time = usePlayback((s) => s.time);
  const overlay = clipRef.kind === 'overlay';
  const media = project.media.find((m) => m.id === clip.mediaId);
  const placed = layoutVideo(project.videoClips).find((v) => v.clip.id === clip.id);
  const start = overlay ? (project.overlays?.find((o) => o.id === clip.id)?.start ?? 0) : (placed?.start ?? 0);
  const src = sourceTimeAt(project, clipRef, time);
  const set = (patch: Partial<VideoClip>) => {
    updateClip(clipRef, (c) => ({ ...c, ...patch }));
  };
  const color = clip.color ?? NEUTRAL_COLOR;
  const tune = (k: keyof ColorAdjust, label: string) => (
    <Slider label={label} value={color[k]} min={-1} max={1} step={0.02} format={signed} testId={`color-${k}`} onChange={(v) => {
      set({ color: { ...color, [k]: v } });
    }} />
  );
  const crop = clip.keys?.length && src !== null ? cropAt({ ...clip, motion: undefined }, src) : clip.crop;
  const showAll = () => {
    if (!media) return;
    const { w, h } = orientedSize(media, clip);
    const f = ASPECTS[project.aspect];
    editCrop(clipRef, () => ({ scale: containScale(w, h, f.width, f.height), x: 0, y: 0 }));
  };
  return (
    <>
      <section className="inspector-section">
        <h3>{overlay ? 'Par-dessus la vidéo' : media?.kind === 'image' ? 'Photo' : 'Clip vidéo'}</h3>
        <p className="hint">
          {media?.name ?? 'Vidéo'}, de {formatTimecode(start)} à {formatTimecode(start + clipLength(clip))} ({formatDuration(clipLength(clip))})
        </p>
        <ClipActions />
      </section>

      {!overlay && placed && placed.index > 0 ? (
        <Fold title="Transition avec le clip précédent" badge={clip.transition ? TRANSITION_LABEL[clip.transition.type] : null} open={!!clip.transition}>
          <Chips
            label="Transition"
            value={clip.transition?.type ?? 'aucune'}
            options={[['aucune', 'Aucune'] as const, ...TRANSITION_IDS.map((t) => [t, TRANSITION_LABEL[t]] as const)]}
            onChange={(v) => {
              set({ transition: v === 'aucune' ? undefined : { type: v, duration: clip.transition?.duration ?? 0.6 } });
            }}
          />
          {clip.transition ? (
            <Slider label="Durée" value={clip.transition.duration} min={0.2} max={2} step={0.1} format={secs} onChange={(duration) => {
              if (clip.transition) set({ transition: { ...clip.transition, duration } });
            }} />
          ) : null}
          {project.videoClips.length > 2 ? (
            <button type="button" className="btn btn-sm" onClick={() => {
              applyTransitionToAll(clip);
            }}>
              Mettre partout
            </button>
          ) : null}
        </Fold>
      ) : null}

      <Fold title={overlay ? 'Place et taille' : 'Cadrage'} open>
        <p className="hint">Place la tête de lecture sur le clip, puis glisse l’image dans l’aperçu{overlay ? '' : ' pour la cadrer'}.</p>
        <Slider
          label={overlay ? 'Largeur' : 'Zoom'}
          value={crop.scale}
          min={overlay ? 0.05 : 0.2}
          max={overlay ? 1.5 : 4}
          step={0.01}
          onChange={(v) => {
            editCrop(clipRef, (c) => ({ ...c, scale: v }));
          }}
        />
        {overlay ? (
          <Slider label="Opacité" value={clip.opacity ?? 1} min={0.05} max={1} step={0.05} onChange={(opacity) => {
            set({ opacity: opacity === 1 ? undefined : opacity });
          }} />
        ) : null}
        <div className="row wrap">
          {overlay ? null : (
            <>
              <button type="button" className="btn btn-sm" disabled={crop.scale === 1 && crop.x === 0 && crop.y === 0} onClick={() => {
                editCrop(clipRef, () => ({ scale: 1, x: 0, y: 0 }));
              }}>
                <Icon name="reset" size={16} />
                Remplir le cadre
              </button>
              <button type="button" className="btn btn-sm" onClick={showAll}>
                Image entière
              </button>
            </>
          )}
          <button type="button" className="btn btn-sm" onClick={() => {
            const next = (((clip.rotate ?? 0) + 90) % 360) as 0 | 90 | 180 | 270;
            set({ rotate: next === 0 ? undefined : next });
          }}>
            Pivoter
          </button>
          <button type="button" className="btn btn-sm" aria-pressed={clip.flip === true} onClick={() => {
            set({ flip: clip.flip ? undefined : true });
          }}>
            Miroir
          </button>
        </div>
        <Stabilize clipRef={clipRef} clip={clip} project={project} />
      </Fold>

      <Fold title="Couleurs" badge={clip.filter ? filterLabel(clip.filter) : clip.color ? 'Réglées' : null}>
        <Chips
          label="Filtre"
          value={clip.filter ?? 'aucun'}
          options={[['aucun', 'Sans filtre'] as const, ...FILTER_IDS.map((f) => [f, filterLabel(f)] as const)]}
          onChange={(v) => {
            set({ filter: v === 'aucun' ? undefined : v });
          }}
        />
        {tune('brightness', 'Luminosité')}
        {tune('contrast', 'Contraste')}
        {tune('saturation', 'Saturation')}
        {tune('warmth', 'Chaleur')}
        <div className="row wrap">
          <button type="button" className="btn btn-sm" disabled={!clip.color && !clip.filter} onClick={() => {
            set({ color: undefined, filter: undefined });
          }}>
            <Icon name="reset" size={16} />
            Couleurs d’origine
          </button>
          {!overlay && project.videoClips.length > 1 ? (
            <button type="button" className="btn btn-sm" onClick={() => {
              applyColorToAll(clip);
            }}>
              Appliquer à tous les clips
            </button>
          ) : null}
        </div>
      </Fold>

      <Fold title={media?.kind === 'image' ? 'Mouvement' : 'Vitesse et mouvement'} badge={clip.speed ? times(clip.speed) : null}>
        {media?.kind === 'video' ? (
          <>
            <SpeedField value={clip.speed ?? 1} onChange={(speed) => {
              set({ speed });
            }} />
            {overlay ? null : (
              <button type="button" className="btn btn-sm" disabled={src === null} onClick={() => void freezeFrame()}>
                <Icon name="snow" size={16} />
                Figer l’image à la tête de lecture
              </button>
            )}
          </>
        ) : null}
        <div className="field">
          <span className="field-label">Mouvement automatique</span>
          <Chips<Motion | 'aucun'>
            label="Mouvement automatique"
            value={clip.motion ?? 'aucun'}
            options={[
              ['aucun', 'Aucun'],
              ['zoom-avant', 'Zoom avant'],
              ['zoom-arriere', 'Zoom arrière'],
              ['gauche', 'Vers la gauche'],
              ['droite', 'Vers la droite'],
            ]}
            onChange={(v) => {
              set({ motion: v === 'aucun' ? undefined : v });
            }}
          />
        </div>
        <div className="field">
          <span className="field-label">Animation sur mesure{clip.keys?.length ? ` (${clip.keys.length} étapes)` : ''}</span>
          <p className="hint">Pose une étape, avance la tête de lecture, puis change le cadrage : l’image glisse de l’une à l’autre.</p>
          <div className="row wrap">
            <button type="button" className="btn btn-sm" disabled={src === null} onClick={() => {
              toggleKeyframe(clipRef);
            }}>
              <Icon name="star" size={16} />
              {hasKeyAt(clip, src) ? 'Retirer l’étape' : 'Poser une étape'}
            </button>
            {clip.keys?.length ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
                set({ keys: undefined });
              }}>
                Tout effacer
              </button>
            ) : null}
          </div>
        </div>
      </Fold>

      {media?.hasAudio ? (
        <Fold title="Son d’origine du clip" badge={clip.muted ? 'Coupé' : null} open={!overlay}>
          <Check label="Couper le son de ce clip" checked={clip.muted} onChange={(muted) => {
            set({ muted });
          }} />
          {!clip.muted ? (
            <>
              <Slider label="Volume du clip" value={clip.volume} min={0} max={2} step={0.05} onChange={(volume) => {
                set({ volume });
              }} />
              <div className="row wrap">
                <button type="button" className="btn btn-sm" onClick={() => {
                  detachAudio(clipRef);
                }}>
                  Détacher le son
                </button>
                {overlay ? null : (
                  <button type="button" className="btn btn-sm" onClick={() => void removeSilencesWithNotice(clipRef)}>
                    Retirer les silences
                  </button>
                )}
              </div>
            </>
          ) : null}
        </Fold>
      ) : null}
    </>
  );
}

const TRACK_LABEL: Record<AudioTrack, string> = { voice: 'Voix off', music: 'Musique', sfx: 'Bruitage' };

function VoiceSection({ clip, project }: { clip: VoiceClip; project: Project }) {
  const isVoice = clip.track === 'voice';
  const markers = project.markers?.length ?? 0;
  return (
    <section className="inspector-section">
      <h3>{TRACK_LABEL[clip.track]}</h3>
      <p className="hint">
        Commence à {formatTimecode(clip.start)}, dure {formatDuration(clipLength(clip))}. Glisse le clip sur la timeline pour le déplacer.
        {clip.track === 'music' ? ' Le son baisse en fondu à la fin de la vidéo.' : ''}
      </p>
      <div className="segmented" role="group" aria-label="Piste du son">
        {(['voice', 'music', 'sfx'] as const).map((track) => (
          <button
            key={track}
            type="button"
            aria-pressed={clip.track === track}
            onClick={() => {
              updateVoice(clip.id, (c) => ({ ...c, track }));
            }}
          >
            {TRACK_LABEL[track]}
          </button>
        ))}
      </div>
      <p className="hint">Les sous-titres « Voix off » n’écoutent que la piste Voix.</p>
      <Slider label={isVoice ? 'Volume de la prise' : 'Volume du morceau'} value={clip.volume} min={0} max={2} step={0.05} onChange={(volume) => {
        updateVoice(clip.id, (c) => ({ ...c, volume }));
      }} />
      <SpeedField value={clip.speed ?? 1} onChange={(speed) => {
        updateVoice(clip.id, (c) => ({ ...c, speed }));
      }} />
      {isVoice ? (
        <button type="button" className="btn btn-sm" onClick={() => void removeSilencesWithNotice({ kind: 'voice', id: clip.id })}>
          Retirer les silences
        </button>
      ) : null}
      {clip.track === 'music' ? (
        <div className="row wrap">
          <button type="button" className="btn btn-sm" onClick={() => void markBeats(clip.id)}>
            <Icon name="flag" size={16} />
            Repérer le rythme
          </button>
          <button type="button" className="btn btn-sm" disabled={!markers || project.videoClips.length < 2} onClick={alignToBeats}>
            Caler les coupes dessus
          </button>
          {markers ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={clearMarkers}>
              Effacer les repères
            </button>
          ) : null}
        </div>
      ) : null}
      <ClipActions />
    </section>
  );
}

const CORNER_LABEL: Record<Corner, string> = {
  'haut-gauche': 'Haut gauche',
  'haut-droite': 'Haut droite',
  'bas-gauche': 'Bas gauche',
  'bas-droite': 'Bas droite',
  bas: 'Bas centre',
};

function WatermarkFields({ project }: { project: Project }) {
  const apply = useEditor((s) => s.apply);
  const wm: Watermark = project.watermark ?? { text: '', corner: 'bas', opacity: 0.8 };
  const set = (patch: Partial<Watermark>) => {
    apply((p) => {
      const next = { ...(p.watermark ?? wm), ...patch };
      return { ...p, watermark: next.text || next.mediaId ? next : undefined };
    });
  };
  const images = project.media.filter((m) => m.kind === 'image');
  const addLogo = async (file: File) => {
    try {
      if (!isImageFile(file)) throw new Error('pas une image');
      const media = await importImage(file, () => undefined);
      if (media.kind !== 'image') throw new Error('image animée');
      apply((p) => ({ ...p, media: [...p.media, media], watermark: { ...(p.watermark ?? wm), mediaId: media.id } }));
    } catch {
      notify({ tone: 'error', title: `« ${file.name} » n’a pas pu servir de logo.`, help: 'Choisis une image PNG ou JPG.' });
    }
  };
  return (
    <>
      <label className="field">
        <span>Texte</span>
        <input
          className="input"
          value={wm.text}
          maxLength={60}
          placeholder="@toncompte"
          data-testid="watermark-text"
          onFocus={useEditor.getState().beginGesture}
          onBlur={useEditor.getState().endGesture}
          onChange={(e) => {
            set({ text: e.target.value });
          }}
        />
      </label>
      <label className="field">
        <span>Logo</span>
        <select className="select" value={wm.mediaId ?? ''} onChange={(e) => {
          set({ mediaId: e.target.value || undefined });
        }}>
          <option value="">Sans logo</option>
          {images.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      <label className="btn btn-sm">
        <Icon name="upload" size={16} />
        Importer un logo
        <input type="file" accept="image/*" className="sr-only" onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void addLogo(f);
        }} />
      </label>
      <Chips label="Place de la signature" value={wm.corner} options={CORNER_IDS.map((c) => [c, CORNER_LABEL[c]] as const)} onChange={(corner) => {
        set({ corner });
      }} />
      <Slider label="Opacité" value={wm.opacity} min={0.1} max={1} step={0.05} onChange={(opacity) => {
        set({ opacity });
      }} />
    </>
  );
}

export function ProjectSettings({ project }: { project: Project }) {
  const apply = useEditor((s) => s.apply);
  const raw = useMics((s) => s.raw);
  const audio = (patch: Partial<AudioSettings>) => {
    apply((p) => ({ ...p, audio: { ...p.audio, ...patch } }));
  };
  const flag = (key: 'ducking' | 'studioVoice' | 'studioOriginal' | 'normalize', label: string) => (
    <Check label={label} checked={project.audio[key] === true} testId={`audio-${key}`} onChange={(v) => {
      audio({ [key]: v ? true : undefined });
    }} />
  );
  const hasSound = project.videoClips.some((c) => !c.muted && project.media.find((m) => m.id === c.mediaId)?.hasAudio);
  return (
    <>
      <section className="inspector-section">
        <h3>Format</h3>
        <Chips label="Format de la vidéo" value={project.aspect} options={(Object.keys(ASPECTS) as AspectRatio[]).map((a) => [a, a] as const)} onChange={(aspect) => {
          apply((p) => ({ ...p, aspect }));
        }} />
        <p className="hint">
          {ASPECTS[project.aspect].label}, {ASPECTS[project.aspect].width}×{ASPECTS[project.aspect].height}.
        </p>
        <div className="field">
          <span className="field-label">Fond quand l’image ne remplit pas le cadre</span>
          <Chips<'noir' | 'flou' | 'blanc'>
            label="Fond"
            value={project.background ?? 'noir'}
            options={[
              ['noir', 'Noir'],
              ['flou', 'Image floue'],
              ['blanc', 'Blanc'],
            ]}
            onChange={(v) => {
              apply((p) => ({ ...p, background: v === 'noir' ? undefined : v }));
            }}
          />
        </div>
      </section>
      <section className="inspector-section">
        <h3>Volumes</h3>
        <Slider label="Son des vidéos" value={project.audio.originalVolume} min={0} max={2} step={0.05} testId="volume-original" onChange={(v) => {
          audio({ originalVolume: v });
        }} />
        <Slider label="Voix off" value={project.audio.voiceVolume} min={0} max={2} step={0.05} testId="volume-voice" onChange={(v) => {
          audio({ voiceVolume: v });
        }} />
        <Slider label="Musique" value={project.audio.musicVolume} min={0} max={2} step={0.05} testId="volume-music" onChange={(v) => {
          audio({ musicVolume: v });
        }} />
      </section>
      <Fold title="Améliorer le son" open>
        {flag('studioVoice', 'Voix studio sur la voix off')}
        {flag('studioOriginal', 'Voix studio sur le son des vidéos')}
        <p className="hint">Moins de bruit de fond, voix plus présente et plus régulière. Écoute avec et sans pour comparer.</p>
        {flag('ducking', 'Baisser la musique quand quelqu’un parle')}
        {flag('normalize', 'Mettre toutes les voix au même volume')}
        <Check label="Micro naturel (DJI, Yeti…)" checked={raw} onChange={setRawMic} />
        <p className="hint">Décoche si tu enregistres avec le micro de l’ordinateur dans une pièce bruyante.</p>
        <button type="button" className="btn btn-sm" disabled={!hasSound} data-testid="remove-silences" onClick={() => void removeSilencesWithNotice(null)}>
          Retirer les silences de toutes les vidéos
        </button>
      </Fold>
      <Fold title="Bruitages">
        <p className="hint">Ajouté à la tête de lecture.</p>
        <div className="chips">
          {(Object.keys(SFX) as SfxId[]).map((id) => (
            <button
              key={id}
              type="button"
              className="chip"
              onClick={() => {
                addSfx(id).catch(() => {
                  notify({ tone: 'error', title: 'Le bruitage n’a pas pu être ajouté.', help: 'Vérifie que le stockage n’est pas plein, puis réessaie.' });
                });
              }}
            >
              {SFX[id].label}
            </button>
          ))}
        </div>
      </Fold>
      <Fold title="Signature et logo" badge={project.watermark ? 'Affichée' : null}>
        <WatermarkFields project={project} />
      </Fold>
    </>
  );
}

export function Inspector() {
  const project = useProject();
  const selection = useEditor((s) => s.selection);
  const extra = useEditor((s) => s.extra);
  if (!project) return null;
  let section = null;
  if (selection && extra.length) {
    section = (
      <section className="inspector-section">
        <h3>{extra.length + 1} éléments sélectionnés</h3>
        <p className="hint">Glisse l’un d’eux pour les déplacer ensemble. Les vidéos restent à leur place.</p>
        <ClipActions />
      </section>
    );
  } else if (selection?.kind === 'video' || selection?.kind === 'overlay') {
    const list: VideoClip[] = selection.kind === 'video' ? project.videoClips : (project.overlays ?? []);
    const clip = list.find((c) => c.id === selection.id);
    if (clip) section = <VideoSection key={clip.id} project={project} clip={clip} clipRef={selection} />;
  } else if (selection?.kind === 'voice') {
    const clip = project.voiceClips.find((c) => c.id === selection.id);
    if (clip) section = <VoiceSection clip={clip} project={project} />;
  } else if (selection?.kind === 'text') {
    const clip = project.textClips.find((c) => c.id === selection.id);
    if (clip)
      section = (
        <section className="inspector-section">
          <TextEditor clip={clip} />
        </section>
      );
  }
  return (
    <div>
      {section ?? (
        <section className="inspector-section">
          <p className="hint">Clique sur un clip de la timeline pour régler son image, son son ou son texte.</p>
        </section>
      )}
      <ProjectSettings project={project} />
    </div>
  );
}
