import { useEffect, useMemo, useRef, useState } from 'react';
import { CancelledError } from '../engine/ffmpeg';
import {
  canvasBlob,
  DEFAULT_EXPORT,
  ExportError,
  exportAudio,
  exportFileName,
  exportFormat,
  exportProject,
  renderStillCanvas,
  type ExportProgress,
  type ExportResult,
  type ExportSettings,
} from '../engine/exporter';
import type { Compat } from '../lib/compat';
import { formatDuration } from '../lib/timecode';
import { projectDuration } from '../lib/timeline';
import type { Project } from '../lib/types';
import { currentProject } from '../store/editor';
import { usePlayback } from '../store/playback';
import { Chips } from './controls';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { saveBlob, shareable, shareFile } from './saveBlob';

type What = 'video' | 'image' | 'son';
type Done = { what: What; blob: Blob; url: string; name: string; result: ExportResult | null };

type Phase = { kind: 'ready' } | { kind: 'running'; progress: ExportProgress; startedAt: number } | ({ kind: 'done' } & Done) | { kind: 'error'; title: string; help: string };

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

const SETTINGS_KEY = 'montage-export';

function savedSettings(): ExportSettings {
  try {
    const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<ExportSettings>;
    return {
      size: (['720', '1080', '2160'] as const).find((x) => x === v.size) ?? DEFAULT_EXPORT.size,
      fps: ([24, 25, 30, 60] as const).find((x) => x === v.fps) ?? DEFAULT_EXPORT.fps,
      quality: (['legere', 'standard', 'haute'] as const).find((x) => x === v.quality) ?? DEFAULT_EXPORT.quality,
    };
  } catch {
    return DEFAULT_EXPORT;
  }
}

const COVER_STYLES = [
  ['titre', 'Titre'],
  ['contour', 'Contour'],
  ['bandeau', 'Bandeau'],
] as const;
type CoverStyle = (typeof COVER_STYLES)[number][0];

/** Projet réduit à une image : le moment choisi, sans sous-titre, avec un titre facultatif. */
function coverProject(p: Project, time: number, title: string, style: CoverStyle): Project {
  return {
    ...p,
    subtitles: { ...p.subtitles, visible: false },
    textClips: title.trim() ? [{ id: 'couverture', text: title.trim(), style, x: 0.5, y: 0.5, start: Math.max(0, time - 1), end: time + 1, size: 1.2 }] : p.textClips,
  };
}

function CoverPreview({ project, time }: { project: Project; time: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      renderStillCanvas(project, time)
        .then((c) => {
          if (live) ref.current?.replaceChildren(c);
        })
        .catch(() => undefined);
    }, 150);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [project, time]);
  return <div ref={ref} className="cover-preview" data-testid="cover-preview" aria-label="Aperçu de l’image" />;
}

export function ExportDialog({ onClose, compat }: { onClose: () => void; compat: Compat }) {
  const project = currentProject();
  const [phase, setPhase] = useState<Phase>({ kind: 'ready' });
  const [what, setWhat] = useState<What>('video');
  const [settings, setSettings] = useState(savedSettings);
  const [coverTime, setCoverTime] = useState(() => usePlayback.getState().time);
  const [title, setTitle] = useState('');
  const [coverStyle, setCoverStyle] = useState<CoverStyle>('titre');
  const cover = useMemo(() => (project ? coverProject(project, coverTime, title, coverStyle) : null), [project, coverTime, title, coverStyle]);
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

  if (!project || !cover) return null;
  const { width, height } = exportFormat(project, settings);
  const duration = projectDuration(project);

  const choose = (patch: Partial<ExportSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // réglage non mémorisé
    }
  };
  const finish = (w: What, blob: Blob, ext: string, result: ExportResult | null = null) => {
    setPhase({ kind: 'done', what: w, blob, url: URL.createObjectURL(blob), name: exportFileName(project.name, ext), result });
  };

  const start = async (startedAt: number) => {
    const c = new AbortController();
    ctrl.current = c;
    setNow(startedAt);
    setPhase({ kind: 'running', startedAt, progress: { stage: 'preparation', progress: 0, frame: 0, totalFrames: 1 } });
    try {
      const report = (progress: ExportProgress) => {
        setPhase({ kind: 'running', startedAt, progress });
      };
      if (what === 'image') {
        finish('image', await canvasBlob(await renderStillCanvas(cover, coverTime)), 'jpg');
      } else if (what === 'son') {
        const blob = await exportAudio(project, c.signal, (progress) => {
          report({ stage: 'son', progress, frame: 0, totalFrames: 1 });
        });
        finish('son', blob, 'mp3');
      } else {
        const result = await exportProject(project, report, c.signal, settings);
        finish('video', result.blob, 'mp4', result);
      }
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

  const share = phase.kind === 'done' ? shareable(phase.blob, phase.name) : null;
  const busy = phase.kind === 'running';
  const pct = busy ? Math.round(phase.progress.progress * 100) : 0;

  return (
    <Dialog
      title={phase.kind === 'done' ? { video: 'Ta vidéo est prête', image: 'Ton image est prête', son: 'Ton fichier son est prêt' }[phase.what] : 'Exporter'}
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
                {phase.kind === 'error' ? 'Réessayer' : { video: 'Exporter la vidéo', image: 'Créer l’image', son: 'Exporter le son' }[what]}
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
              {share ? (
                <button type="button" className="btn" onClick={() => void shareFile(share)}>
                  <Icon name="share" />
                  Partager
                </button>
              ) : null}
              <button type="button" className="btn btn-primary" onClick={() => {
                saveBlob(phase.blob, phase.name);
              }} data-testid="download-export" data-autofocus>
                <Icon name="download" />
                {{ video: 'Télécharger la vidéo', image: 'Télécharger l’image', son: 'Télécharger le son' }[phase.what]}
              </button>
            </>
          ) : null}
        </>
      }
    >
      {phase.kind === 'ready' ? (
        <>
          <div className="stack">
            <Chips<What>
              label="Que veux-tu exporter ?"
              value={what}
              options={[
                ['video', 'Vidéo'],
                ['image', 'Couverture ou image'],
                ['son', 'Son seul'],
              ]}
              onChange={setWhat}
            />
            {what === 'video' ? (
              <>
                <div className="field">
                  <span className="field-label">Définition</span>
                  <Chips label="Définition" value={settings.size} options={[['720', '720p'], ['1080', '1080p'], ['2160', '4K']]} onChange={(size) => {
                    choose({ size });
                  }} />
                </div>
                <div className="field">
                  <span className="field-label">Images par seconde</span>
                  <Chips label="Images par seconde" value={String(settings.fps)} options={[['24', '24'], ['25', '25'], ['30', '30'], ['60', '60']]} onChange={(v) => {
                    choose({ fps: ([24, 25, 30, 60] as const).find((f) => String(f) === v) ?? 30 });
                  }} />
                </div>
                <div className="field">
                  <span className="field-label">Qualité</span>
                  <Chips label="Qualité" value={settings.quality} options={[['legere', 'Fichier léger'], ['standard', 'Standard'], ['haute', 'Haute']]} onChange={(quality) => {
                    choose({ quality });
                  }} />
                </div>
                <p>
                  MP4 {width}×{height}, {settings.fps} images par seconde, {formatDuration(duration)}. Pour Instagram, garde 1080p, 30 et Standard.
                </p>
              </>
            ) : null}
            {what === 'son' ? <p>Un fichier MP3 de {formatDuration(duration)} avec la voix, la musique et le son des vidéos, tel que tu l’entends.</p> : null}
            {what === 'image' ? (
              <>
                <CoverPreview project={cover} time={coverTime} />
                <label className="field">
                  <span>Moment de la vidéo</span>
                  <input className="range" type="range" min={0} max={Math.max(0.1, duration - 0.04)} step={0.04} value={coverTime} data-testid="cover-time" onChange={(e) => {
                    setCoverTime(Number(e.target.value));
                  }} />
                </label>
                <label className="field">
                  <span>Titre de la couverture (facultatif)</span>
                  <input className="input" value={title} maxLength={120} data-testid="cover-title" onChange={(e) => {
                    setTitle(e.target.value);
                  }} />
                </label>
                {title.trim() ? <Chips<CoverStyle> label="Style du titre" value={coverStyle} options={COVER_STYLES} onChange={setCoverStyle} /> : null}
              </>
            ) : null}
          </div>
          {what === 'video' && !compat.fastExport ? (
            <p className="hint" style={{ marginTop: 10 }}>
              Ce navigateur n’a pas l’encodeur rapide : l’export sera plus lent. Chrome ou Edge sont plus rapides.
            </p>
          ) : null}
          {what === 'video' && compat.isMobile ? (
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
          {phase.what === 'video' ? <video src={phase.url} controls playsInline data-testid="export-video" /> : null}
          {phase.what === 'image' ? <img src={phase.url} alt="Image exportée" data-testid="export-image" /> : null}
          {phase.what === 'son' ? <audio src={phase.url} controls data-testid="export-audio" /> : null}
          <p>
            {phase.result ? `${phase.result.width}×${phase.result.height}, ${formatDuration(phase.result.duration)}, ` : ''}
            {(phase.blob.size / 1e6).toFixed(1).replace('.', ',')} Mo.
            {phase.what === 'video' ? (share ? ' « Partager » l’envoie directement vers Instagram ou tes photos.' : ' Télécharge-la, puis publie-la sur Instagram depuis ton téléphone.') : ''}
            {phase.what === 'image' ? ' Sur Instagram, choisis-la comme couverture au moment de publier.' : ''}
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
