import { useRef, useState } from 'react';
import { CancelledError } from '../engine/ffmpeg';
import {
  ACCEPTED_MEDIA,
  importAudio,
  importVideo,
  isAudioFile,
  isVideoFile,
  UndecodableError,
  UnsupportedFileError,
  type ImportProgress,
} from '../engine/importMedia';
import { isQuotaError } from '../lib/storage';
import { formatDuration } from '../lib/timecode';
import { usedMediaIds } from '../lib/project';
import { addAudioToProject, addMediaToProject, addMusicClip, appendVideoClip, removeMedia } from '../store/actions';
import { useProject } from '../store/editor';
import { notify } from '../store/notices';
import { ConfirmDialog } from './Dialog';
import { Icon } from './Icon';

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
  const abortRef = useRef<AbortController | null>(null);

  if (!project) return null;
  const items = project.media.filter((m) => m.kind === 'video' || m.imported);
  const toRemoveMedia = toRemove ? project.media.find((m) => m.id === toRemove) : undefined;
  const used = usedMediaIds(project);

  const importFiles = async (files: File[]) => {
    const list = files.filter((f) => {
      if (isVideoFile(f) || isAudioFile(f)) return true;
      notify({ tone: 'error', title: `« ${f.name} » n’est ni une vidéo ni un son.`, help: 'Choisis une vidéo MP4, MOV ou WebM, ou un son MP3, M4A ou WAV.' });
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
          });
          addAudioToProject(sound);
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
              <span className="hint">Cette vidéo (souvent HEVC d’iPhone) est convertie une seule fois. Garde l’onglet ouvert.</span>
            ) : null}
          </div>
        ) : null}
        {items.length === 0 && !queue ? (
          <div className="dropzone">
            <Icon name="film" size={28} />
            <strong>Glisse tes vidéos ici pour commencer</strong>
            <span>Vidéos MP4, MOV ou WebM, musique MP3. Tout reste sur cet appareil.</span>
            <button type="button" className="btn btn-primary" onClick={() => inputRef.current?.click()}>
              Choisir des fichiers
            </button>
          </div>
        ) : (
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
              >
                {m.kind === 'audio' ? (
                  <div className="media-thumb media-thumb-audio">
                    <Icon name="music" size={22} />
                    <span className="dur tnum">{formatDuration(m.duration)}</span>
                  </div>
                ) : (
                  <div className="media-thumb" style={m.thumbnails[0] ? { backgroundImage: `url(${m.thumbnails[0]})` } : undefined}>
                    <span className="dur tnum">{formatDuration(m.duration)}</span>
                  </div>
                )}
                <div style={{ minWidth: 0 }}>
                  <div className="media-name" title={m.name}>
                    {m.name}
                  </div>
                  <div className="media-meta">
                    {m.kind === 'audio' ? (used.has(m.id) ? 'Son' : 'Son, non utilisé') : null}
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
                    aria-label={`Retirer « ${m.name} » du projet`}
                    title="Retirer du projet"
                    onClick={() => {
                      setToRemove(m.id);
                    }}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {toRemove ? (
        <ConfirmDialog
          title={toRemoveMedia?.kind === 'audio' ? 'Retirer ce son ?' : 'Retirer cette vidéo ?'}
          message={
            toRemoveMedia?.kind === 'audio'
              ? 'Il sera retiré de la médiathèque et tous ses clips seront enlevés du montage. Tu pourras annuler avec Ctrl+Z.'
              : 'Elle sera retirée de la médiathèque et tous ses clips seront enlevés du montage. Tu pourras annuler avec Ctrl+Z.'
          }
          confirmLabel={toRemoveMedia?.kind === 'audio' ? 'Retirer le son' : 'Retirer la vidéo'}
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
