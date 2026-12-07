import { useRef, useState } from 'react';
import { CancelledError } from '../engine/ffmpeg';
import {
  ACCEPTED_MEDIA,
  importAudio,
  importImage,
  importVideo,
  isAudioFile,
  isImageFile,
  isSubtitleFile,
  isVideoFile,
  UndecodableError,
  UnsupportedFileError,
  type ImportProgress,
} from '../engine/importMedia';
import { isQuotaError } from '../lib/storage';
import { formatDuration } from '../lib/timecode';
import { usedMediaIds } from '../lib/project';
import { addAudioToProject, addMediaToProject, addMusicClip, addOverlay, appendVideoClip, importSubtitles, removeMedia, renameMedia } from '../store/actions';
import { useProject } from '../store/editor';
import { notify } from '../store/notices';
import type { MediaAsset } from '../lib/types';
import { Chips } from './controls';
import { ConfirmDialog } from './Dialog';
import { Icon } from './Icon';
import { MediaPreview } from './MediaPreview';
import { openMenu, type MenuEntry } from './menuStore';

const STAGE_LABEL: Record<ImportProgress['stage'], string> = {
  lecture: 'Lecture',
  conversion: 'Conversion au format compatible',
  analyse: 'Préparation des vignettes et du son',
  enregistrement: 'Enregistrement',
};

export const MEDIA_DRAG_TYPE = 'application/x-montage-media';
/** Présent en plus quand l'élément glissé est un son (lisible pendant le survol, contrairement à l'identifiant). */
export const AUDIO_DRAG_TYPE = 'application/x-montage-audio';

export function MediaLibrary({ onClose }: { onClose: () => void }) {
  const project = useProject();
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [queue, setQueue] = useState<{ name: string; progress: ImportProgress; remaining: number } | null>(null);
  const [toRemove, setToRemove] = useState<string | null>(null);
  const [preview, setPreview] = useState<MediaAsset | null>(null);
  const [kind, setKind] = useState<'tout' | MediaAsset['kind']>('tout');
  const [renaming, setRenaming] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  if (!project) return null;
  const all = project.media.filter((m) => m.kind !== 'audio' || m.imported);
  const kinds = new Set(all.map((m) => m.kind));
  const items = kinds.size > 1 && kind !== 'tout' && kinds.has(kind) ? all.filter((m) => m.kind === kind) : all;
  const toRemoveMedia = toRemove ? project.media.find((m) => m.id === toRemove) : undefined;
  const used = usedMediaIds(project);

  const importFiles = async (files: File[]) => {
    const list = files.filter((f) => {
      if (isSubtitleFile(f)) {
        void importSubtitles(f);
        return false;
      }
      if (isVideoFile(f) || isAudioFile(f) || isImageFile(f)) return true;
      notify({ tone: 'error', title: `« ${f.name} » n’est ni une vidéo, ni une photo, ni un son.`, help: 'Choisis un fichier vidéo (MP4, MOV, MKV, AVI…), une photo (JPG, PNG, HEIC…) ou un son (MP3, WAV, FLAC…).' });
      return false;
    });
    if (!list.length) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    for (let i = 0; i < list.length; i++) {
      const file = list[i];
      if (!file || ctrl.signal.aborted) break;
      try {
        if (isAudioFile(file)) {
          const sound = await importAudio(file, (progress) => {
            setQueue({ name: file.name, progress, remaining: list.length - i - 1 });
          }, ctrl.signal);
          addAudioToProject(sound);
          continue;
        }
        if (isImageFile(file)) {
          const image = await importImage(file, (progress) => {
            setQueue({ name: file.name, progress, remaining: list.length - i - 1 });
          }, ctrl.signal);
          addMediaToProject(image, true);
          continue;
        }
        const asset = await importVideo(
          file,
          (progress) => {
            setQueue({ name: file.name, progress, remaining: list.length - i - 1 });
          },
          ctrl.signal,
        );
        addMediaToProject(asset, true);
      } catch (e) {
        if (e instanceof CancelledError) break;
        if (isQuotaError(e)) {
          notify({ tone: 'error', title: 'Le stockage est plein : la vidéo n’a pas été ajoutée.', help: 'Supprime d’anciens projets ou des rushs inutilisés, puis réessaie.' });
          break;
        }
        if (e instanceof UndecodableError && isAudioFile(file)) {
          notify({ tone: 'error', title: `« ${file.name} » n’a pas pu être lu.`, help: 'Le fichier est peut-être abîmé ou protégé. Exporte-le à nouveau en MP3, puis réimporte-le.' });
        } else if (e instanceof UndecodableError && isImageFile(file)) {
          notify({ tone: 'error', title: `« ${file.name} » n’a pas pu être lue.`, help: 'L’image est peut-être abîmée. Enregistre-la en JPG ou PNG, puis réimporte-la.' });
        } else if (e instanceof UnsupportedFileError || e instanceof UndecodableError) {
          notify({ tone: 'error', title: e.message, help: 'Sur iPhone, choisis Réglages › Appareil photo › Formats › « Le plus compatible », ou exporte la vidéo en MP4.' });
        } else if (e instanceof RangeError || (e instanceof Error && /memory|mémoire|allocation/i.test(e.message))) {
          notify({ tone: 'error', title: `« ${file.name} » est trop lourde pour être convertie dans le navigateur.`, help: 'Coupe-la en plusieurs morceaux sur ton téléphone, ou exporte-la en 1080p, puis réimporte-la.' });
        } else {
          notify({ tone: 'error', title: `« ${file.name} » n’a pas pu être importée.`, help: 'Vérifie que le fichier s’ouvre sur ton ordinateur, puis réessaie.' });
        }
      }
    }
    abortRef.current = null;
    setQueue(null);
  };

  const mediaMenu = (m: MediaAsset): MenuEntry[] => [
    ...(m.kind === 'audio'
      ? [{ label: 'Ajouter à la piste Musique', icon: 'plus' as const, run: () => void addMusicClip(m.id) }]
      : [
          { label: 'Ajouter au montage', icon: 'plus' as const, run: () => {
            appendVideoClip(m.id);
          } },
          { label: 'Poser par-dessus la vidéo', icon: 'layers' as const, run: () => void addOverlay(m.id) },
          { label: m.kind === 'video' ? 'Voir et choisir un passage' : 'Voir en grand', icon: 'play' as const, run: () => {
            setPreview(m);
          } },
        ]),
    { label: 'Renommer', icon: 'edit', run: () => {
      setRenaming(m.id);
    } },
    'sep',
    { label: 'Retirer du projet', icon: 'trash', danger: true, run: () => {
      setToRemove(m.id);
    } },
  ];

  const confirmRemove = () => {
    const id = toRemove;
    setToRemove(null);
    if (!id) return;
    removeMedia(id);
    // Le fichier reste stocké tant qu'on peut annuler ; il est nettoyé au retour à l'accueil.
  };

  return (
    <div
      className={over ? 'drag-over' : undefined}
      style={{ display: 'contents' }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void importFiles([...e.dataTransfer.files]);
      }}
    >
      <div className="panel-head">
        <h2>Médias</h2>
        <div className="row">
          <button type="button" className="btn btn-sm" onClick={() => inputRef.current?.click()} disabled={!!queue}>
            <Icon name="upload" size={16} />
            Importer
          </button>
          <button type="button" className="btn btn-ghost btn-icon sheet-close" aria-label="Fermer le panneau" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
      </div>
      <div
        className="panel-body"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault();
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_MEDIA}
          multiple
          hidden
          data-testid="file-input"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            void importFiles(files);
          }}
        />
        {queue ? (
          <div className="import-progress" role="status">
            <div className="row-between">
              <span>
                {STAGE_LABEL[queue.progress.stage]}
                {queue.remaining > 0 ? ` (encore ${queue.remaining})` : ''}
              </span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => abortRef.current?.abort()}>
                Annuler
              </button>
            </div>
            <div className="media-name">{queue.name}</div>
            <div
              className="bar"
              role="progressbar"
              aria-label="Progression de l’import"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(queue.progress.progress * 100)}
            >
              <span style={{ width: `${Math.round(queue.progress.progress * 100)}%` }} />
            </div>
            {queue.progress.stage === 'conversion' ? (
              <span className="hint">Ce format est converti une seule fois pour être lu partout. Garde l’onglet ouvert.</span>
            ) : null}
          </div>
        ) : null}
        {items.length === 0 && !queue ? (
          <div className="dropzone">
            <Icon name="film" size={28} />
            <strong>Glisse tes vidéos ici pour commencer</strong>
            <span>Vidéos, photos et musiques de tous les formats courants. Tout reste sur cet appareil.</span>
            <button type="button" className="btn btn-primary" onClick={() => inputRef.current?.click()}>
              Choisir des fichiers
            </button>
          </div>
        ) : (
          <>
          {kinds.size > 1 ? (
            <Chips
              label="Type de média"
              value={kind}
              options={[['tout', 'Tout'] as const, ...([['video', 'Vidéos'], ['image', 'Photos'], ['audio', 'Sons']] as const).filter(([k]) => kinds.has(k))]}
              onChange={setKind}
            />
          ) : null}
          <ul className="media-list" aria-label="Médias importés">
            {items.map((m) => (
              <li
                key={m.id}
                className="media-item"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(MEDIA_DRAG_TYPE, m.id);
                  if (m.kind === 'audio') e.dataTransfer.setData(AUDIO_DRAG_TYPE, m.id);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openMenu(e.clientX, e.clientY, mediaMenu(m));
                }}
              >
                {m.kind === 'audio' ? (
                  <div className="media-thumb media-thumb-audio">
                    <Icon name="music" size={22} />
                    <span className="dur tnum">{formatDuration(m.duration)}</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="media-thumb"
                    aria-label={`Voir « ${m.name} » en grand`}
                    style={m.thumbnails[0] ? { backgroundImage: `url(${m.thumbnails[0]})` } : undefined}
                    onClick={() => {
                      setPreview(m);
                    }}
                  >
                    {m.kind === 'video' ? <span className="dur tnum">{formatDuration(m.duration)}</span> : null}
                  </button>
                )}
                <div style={{ minWidth: 0 }}>
                  {renaming === m.id ? (
                    <input
                      className="input"
                      defaultValue={m.name}
                      aria-label="Nouveau nom"
                      maxLength={80}
                      autoFocus
                      onFocus={(e) => {
                        e.target.select();
                      }}
                      onBlur={(e) => {
                        renameMedia(m.id, e.target.value);
                        setRenaming(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                        if (e.key === 'Escape') setRenaming(null);
                      }}
                    />
                  ) : (
                    <div className="media-name" title={`${m.name} (double-clique pour renommer)`} onDoubleClick={() => {
                      setRenaming(m.id);
                    }}>
                      {m.name}
                    </div>
                  )}
                  <div className="media-meta">
                    {m.kind === 'audio' ? (used.has(m.id) ? 'Son' : 'Son, non utilisé') : null}
                    {m.kind === 'image' ? `Photo ${m.width}×${m.height}${used.has(m.id) ? '' : ', non utilisée'}` : null}
                    {m.kind === 'video' ? `${m.width}×${m.height}${m.hasAudio ? '' : ', sans son'}${used.has(m.id) ? '' : ', non utilisée'}` : null}
                  </div>
                </div>
                <div className="row" style={{ gap: 2 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    aria-label={m.kind === 'audio' ? `Ajouter « ${m.name} » à la piste Musique` : `Ajouter « ${m.name} » à la fin du montage`}
                    title={m.kind === 'audio' ? 'Ajouter à la piste Musique' : 'Ajouter au montage'}
                    onClick={() => {
                      if (m.kind === 'audio') addMusicClip(m.id);
                      else appendVideoClip(m.id);
                    }}
                  >
                    <Icon name="plus" size={16} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    aria-label={`Plus d’actions pour « ${m.name} »`}
                    title="Plus d’actions"
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      openMenu(r.left, r.bottom, mediaMenu(m));
                    }}
                  >
                    <Icon name="more" size={16} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
          </>
        )}
      </div>
      {preview ? <MediaPreview media={preview} onClose={() => {
        setPreview(null);
      }} /> : null}
      {toRemove ? (
        <ConfirmDialog
          title={toRemoveMedia?.kind === 'audio' ? 'Retirer ce son ?' : toRemoveMedia?.kind === 'image' ? 'Retirer cette photo ?' : 'Retirer cette vidéo ?'}
          message={
            toRemoveMedia?.kind === 'audio'
              ? 'Il sera retiré de la médiathèque et tous ses clips seront enlevés du montage. Tu pourras annuler avec Ctrl+Z.'
              : 'Elle sera retirée de la médiathèque et tous ses clips seront enlevés du montage. Tu pourras annuler avec Ctrl+Z.'
          }
          confirmLabel={toRemoveMedia?.kind === 'audio' ? 'Retirer le son' : toRemoveMedia?.kind === 'image' ? 'Retirer la photo' : 'Retirer la vidéo'}
          danger
          onConfirm={confirmRemove}
          onCancel={() => {
            setToRemove(null);
          }}
        />
      ) : null}
    </div>
  );
}
