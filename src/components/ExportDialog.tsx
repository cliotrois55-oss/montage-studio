import { useEffect, useRef, useState } from 'react';
import { CancelledError } from '../engine/ffmpeg';
import { ExportError, exportFileName, exportProject, type ExportProgress, type ExportResult } from '../engine/exporter';
import type { Compat } from '../lib/compat';
import { ASPECTS } from '../lib/project';
import { formatDuration } from '../lib/timecode';
import { projectDuration } from '../lib/timeline';
import { currentProject } from '../store/editor';
import { Dialog } from './Dialog';
import { Icon } from './Icon';

type Phase = { kind: 'ready' } | { kind: 'running'; progress: ExportProgress; startedAt: number } | { kind: 'done'; result: ExportResult; url: string } | { kind: 'error'; title: string; help: string };

const STAGE: Record<ExportProgress['stage'], string> = {
  preparation: 'Préparation du son',
  images: 'Création des images',
  son: 'Encodage du son',
  finalisation: 'Finalisation du fichier',
};

function remaining(p: ExportProgress, startedAt: number, now: number): string {
  const elapsed = (now - startedAt) / 1000;
  if (p.progress < 0.03 || elapsed < 2) return 'Calcul du temps restant…';
  const left = (elapsed / p.progress) * (1 - p.progress);
  if (left < 5) return 'Presque fini';
  if (left < 60) return `Environ ${Math.ceil(left / 5) * 5} s restantes`;
  return `Environ ${Math.ceil(left / 60)} min restantes`;
}

export function ExportDialog({ onClose, compat }: { onClose: () => void; compat: Compat }) {
  const project = currentProject();
  const [phase, setPhase] = useState<Phase>({ kind: 'ready' });
  const ctrl = useRef<AbortController | null>(null);
  const [now, setNow] = useState(0);

  // Avertit avant de fermer l'onglet pendant l'export
  useEffect(() => {
    if (phase.kind !== 'running') return;
    const onBefore = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onBefore);
    const tick = setInterval(() => {
      setNow(performance.now());
    }, 1000);
    return () => {
      window.removeEventListener('beforeunload', onBefore);
      clearInterval(tick);
    };
  }, [phase.kind]);

  useEffect(
    () => () => {
      ctrl.current?.abort();
    },
    [],
  );

  useEffect(() => {
    if (phase.kind !== 'done') return;
    const url = phase.url;
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [phase]);

  if (!project) return null;
  const { width, height } = ASPECTS[project.aspect];
  const duration = projectDuration(project);

  const start = async (startedAt: number) => {
    const c = new AbortController();
    ctrl.current = c;
    setNow(startedAt);
    setPhase({ kind: 'running', startedAt, progress: { stage: 'preparation', progress: 0, frame: 0, totalFrames: 1 } });
    try {
      const result = await exportProject(
        project,
        (progress) => {
          setPhase({ kind: 'running', startedAt, progress });
        },
        c.signal,
      );
      setPhase({ kind: 'done', result, url: URL.createObjectURL(result.blob) });
    } catch (e) {
      if (e instanceof CancelledError || c.signal.aborted) {
        setPhase({ kind: 'ready' });
        return;
      }
      if (e instanceof ExportError) setPhase({ kind: 'error', title: e.message, help: e.help });
      else if (e instanceof RangeError || (e instanceof Error && /memory|allocation|quota/i.test(e.message)))
        setPhase({ kind: 'error', title: 'Mémoire insuffisante pour exporter cette vidéo.', help: 'Ferme les autres onglets et applications, puis relance l’export. Si ça ne suffit pas, raccourcis le montage.' });
      else
        setPhase({
          kind: 'error',
          title: 'L’export a échoué.',
          help: `Relance l’export. Si le problème continue, utilise Google Chrome à jour. (${e instanceof Error ? e.message : String(e)})`,
        });
    } finally {
      ctrl.current = null;
    }
  };

  const cancel = () => {
    ctrl.current?.abort();
  };

  const download = () => {
    if (phase.kind !== 'done') return;
    const a = document.createElement('a');
    a.href = phase.url;
    a.download = exportFileName(project.name);
    a.click();
  };

  const busy = phase.kind === 'running';
  const pct = busy ? Math.round(phase.progress.progress * 100) : 0;

  return (
    <Dialog
      title={phase.kind === 'done' ? 'Ta vidéo est prête' : 'Exporter la vidéo'}
      onClose={busy ? undefined : onClose}
      actions={
        <>
          {phase.kind === 'ready' || phase.kind === 'error' ? (
            <>
              <button type="button" className="btn" onClick={onClose}>
                Fermer
              </button>
              <button type="button" className="btn btn-primary" onClick={(e) => void start(e.timeStamp)} data-testid="start-export" data-autofocus>
                <Icon name="download" />
                {phase.kind === 'error' ? 'Réessayer' : 'Exporter la vidéo'}
              </button>
            </>
          ) : null}
          {busy ? (
            <button type="button" className="btn" onClick={cancel} data-testid="cancel-export">
              Annuler l’export
            </button>
          ) : null}
          {phase.kind === 'done' ? (
            <>
              <button type="button" className="btn" onClick={onClose}>
                Fermer
              </button>
              <button type="button" className="btn btn-primary" onClick={download} data-testid="download-export" data-autofocus>
                <Icon name="download" />
                Télécharger la vidéo
              </button>
            </>
          ) : null}
        </>
      }
    >
      {phase.kind === 'ready' ? (
        <>
          <p>
            MP4 {width}×{height}, 30 images par seconde, {formatDuration(duration)}. Textes et sous-titres sont incrustés dans l’image.
          </p>
          {!compat.fastExport ? (
            <p className="hint" style={{ marginTop: 10 }}>
              Ce navigateur n’a pas l’encodeur rapide : l’export sera plus lent. Chrome ou Edge sont plus rapides.
            </p>
          ) : null}
          {compat.isMobile ? (
            <p className="hint" style={{ marginTop: 10 }}>
              Sur téléphone, l’export est plus lent : garde l’écran allumé et l’application ouverte.
            </p>
          ) : null}
        </>
      ) : null}
      {busy ? (
        <div role="status" aria-live="polite">
          <p style={{ marginBottom: 12 }}>{STAGE[phase.progress.stage]}. Garde cet onglet ouvert.</p>
          <div className="bar" role="progressbar" aria-label="Progression de l’export" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <span style={{ width: `${pct}%` }} />
          </div>
          <div className="export-stats">
            <span className="tnum">{pct} %</span>
            <span>{remaining(phase.progress, phase.startedAt, now)}</span>
          </div>
        </div>
      ) : null}
      {phase.kind === 'done' ? (
        <div className="export-done">
          <video src={phase.url} controls playsInline data-testid="export-video" />
          <p>
            {phase.result.width}×{phase.result.height}, {formatDuration(phase.result.duration)}, {(phase.result.blob.size / 1e6).toFixed(1)} Mo.
            Télécharge-la, puis publie-la sur Instagram depuis ton téléphone.
          </p>
        </div>
      ) : null}
      {phase.kind === 'error' ? (
        <div role="alert">
          <p style={{ color: 'var(--text)', fontWeight: 600 }}>{phase.title}</p>
          <p style={{ marginTop: 6 }}>{phase.help}</p>
        </div>
      ) : null}
    </Dialog>
  );
}
