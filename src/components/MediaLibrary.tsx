import { useRef, useState } from 'react';
import { CancelledError } from '../engine/ffmpeg';
import { ACCEPTED_VIDEO, importVideo, isVideoFile, UndecodableError, UnsupportedFileError, type ImportProgress } from '../engine/importMedia';
import { isQuotaError } from '../lib/storage';
import { formatDuration } from '../lib/timecode';
import { usedMediaIds } from '../lib/project';
import { addMediaToProject, appendVideoClip, removeMedia } from '../store/actions';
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

export function MediaLibrary({ onClose }: { onClose: () => void }) {
  const project = useProject();
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [queue, setQueue] = useState<{ name: string; progress: ImportProgress; remaining: number } | null>(null);
  const [toRemove, setToRemove] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  if (!project) return null;
  const videos = project.media.filter((m) => m.kind === 'video');
  const used = usedMediaIds(project);

  const importFiles = async (files: File[]) => {
    const list = files.filter((f) => {
      if (isVideoFile(f)) return true;
      notify({ tone: 'error', title: `« ${f.name} » n’est pas une vidéo.`, help: 'Choisis un fichier MP4, MOV ou WebM.' });
      return false;
    });
    if (!list.length) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    for (let i = 0; i < list.length; i++) {
      const file = list[i];
      if (!file || ctrl.signal.aborted) break;
      try {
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
        if (e instanceof UnsupportedFileError || e instanceof UndecodableError) {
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
        <h2>Vidéos</h2>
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
          accept={ACCEPTED_VIDEO}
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
        {videos.length === 0 && !queue ? (
          <div className="dropzone">
            <Icon name="film" size={28} />
            <strong>Glisse tes vidéos ici pour commencer</strong>
            <span>MP4, MOV ou WebM. Elles restent sur cet appareil.</span>
            <button type="button" className="btn btn-primary" onClick={() => inputRef.current?.click()}>
              Choisir des vidéos
            </button>
          </div>
        ) : (
          <ul className="media-list" aria-label="Vidéos importées">
            {videos.map((m) => (
              <li
                key={m.id}
                className="media-item"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(MEDIA_DRAG_TYPE, m.id);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
              >
                <div className="media-thumb" style={m.thumbnails[0] ? { backgroundImage: `url(${m.thumbnails[0]})` } : undefined}>
                  <span className="dur tnum">{formatDuration(m.duration)}</span>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className="media-name" title={m.name}>
                    {m.name}
                  </div>
                  <div className="media-meta">
                    {m.width}×{m.height}
                    {m.hasAudio ? '' : ', sans son'}
                    {used.has(m.id) ? '' : ', non utilisée'}
                  </div>
                </div>
                <div className="row" style={{ gap: 2 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    aria-label={`Ajouter « ${m.name} » à la fin du montage`}
                    title="Ajouter au montage"
                    onClick={() => {
                      appendVideoClip(m.id);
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
          title="Retirer cette vidéo ?"
          message="Elle sera retirée de la médiathèque et tous ses clips seront enlevés du montage. Tu pourras annuler avec Ctrl+Z."
          confirmLabel="Retirer la vidéo"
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
