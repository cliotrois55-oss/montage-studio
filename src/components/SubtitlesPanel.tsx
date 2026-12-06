import type { ReactNode } from 'react';
import { create } from 'zustand';
import { CancelledError } from '../engine/ffmpeg';
import { player } from '../engine/player';
import { NoSpeechError, transcribe, type TranscribeStatus } from '../engine/transcribe';
import { cueText, retextCue, retimeCue, toSrt } from '../lib/subtitles';
import type { Language, SubtitleCue, SubtitleSettings, SubtitleStyle } from '../lib/types';
import { useEditor, currentProject, useProject } from '../store/editor';
import { notify } from '../store/notices';
import { usePlayback } from '../store/playback';
import { WHISPER_MODELS, type WhisperModel } from '../workers/whisperProtocol';
import { Icon } from './Icon';
import { TimeInput } from './TimeInput';

interface JobState {
  running: boolean;
  status: TranscribeStatus | null;
  controller: AbortController | null;
  language: Language | null;
  model: WhisperModel;
}

const useJob = create<JobState>(() => ({ running: false, status: null, controller: null, language: null, model: 'precis' }));

const LANG_LABEL: Record<Language, string> = { fr: 'Français', en: 'Anglais' };

function updateSubs(fn: (s: SubtitleSettings) => SubtitleSettings) {
  useEditor.getState().apply((p) => ({ ...p, subtitles: fn(p.subtitles) }));
}

function updateCue(id: string, fn: (c: SubtitleCue) => SubtitleCue) {
  updateSubs((s) => ({ ...s, cues: s.cues.map((c) => (c.id === id ? fn(c) : c)) }));
}

async function generate() {
  const project = currentProject();
  if (!project) return;
  const controller = new AbortController();
  const { language, model } = useJob.getState();
  useJob.setState({ running: true, controller, status: { stage: 'preparation' } });
  try {
    const result = await transcribe(
      project,
      { source: project.subtitles.source, language, model },
      (status) => {
        useJob.setState({ status });
      },
      controller.signal,
    );
    updateSubs((s) => ({ ...s, cues: result.cues, language: result.language, visible: true }));
    notify({
      tone: 'success',
      title: `${result.cues.length} sous-titres créés (${LANG_LABEL[result.language].toLowerCase()}).`,
      help: 'Relis-les : clique sur un sous-titre pour aller au bon moment et corriger le texte.',
    });
  } catch (e) {
    if (e instanceof CancelledError) return;
    if (e instanceof NoSpeechError) {
      notify({ tone: 'error', title: e.message });
    } else if (e instanceof Error && /fetch|network|Failed to load|load model/i.test(e.message)) {
      notify({
        tone: 'error',
        title: 'Le module de sous-titres n’a pas pu être téléchargé.',
        help: 'Vérifie ta connexion internet (nécessaire une seule fois), puis réessaie.',
      });
    } else if (e instanceof RangeError || (e instanceof Error && /memory|allocation|OOM/i.test(e.message))) {
      notify({
        tone: 'error',
        title: 'Mémoire insuffisante pour créer les sous-titres.',
        help: 'Ferme les autres onglets, choisis la précision « Rapide », puis réessaie.',
      });
    } else {
      notify({ tone: 'error', title: 'Les sous-titres n’ont pas pu être créés.', help: 'Réessaie ; si le problème continue, recharge la page.' });
    }
  } finally {
    useJob.setState({ running: false, controller: null, status: null });
  }
}

function downloadSrt(cues: SubtitleCue[], name: string) {
  const blob = new Blob([toSrt(cues)], { type: 'application/x-subrip;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name.replace(/[^\p{L}\p{N}_ -]/gu, '').trim() || 'sous-titres'}.srt`;
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

function Progress({ status }: { status: TranscribeStatus }) {
  let label = 'Préparation du son…';
  let value: number | null = null;
  if (status.stage === 'telechargement') {
    const mb = (n: number) => Math.round(n / 1e6);
    label = `Téléchargement du module de sous-titres (une seule fois) : ${mb(status.loaded)} / ${mb(status.total)} Mo`;
    value = status.progress;
  } else if (status.stage === 'transcription') {
    label = 'Écoute et transcription en cours…';
  }
  return (
    <div className="progress-box" role="status">
      <span>{label}</span>
      <div
        className="bar"
        role="progressbar"
        aria-label="Progression des sous-titres"
        aria-valuemin={0}
        aria-valuemax={100}
        {...(value !== null ? { 'aria-valuenow': Math.round(value * 100) } : {})}
      >
        <span style={{ width: value !== null ? `${Math.round(value * 100)}%` : '35%', opacity: value !== null ? 1 : 0.6 }} />
      </div>
      {status.stage === 'transcription' ? <span className="hint">Compte environ le temps de la vidéo. Garde l’onglet ouvert.</span> : null}
    </div>
  );
}

function CueRow({ cue, active }: { cue: SubtitleCue; active: boolean }) {
  const select = useEditor((s) => s.select);
  const begin = useEditor((s) => s.beginGesture);
  const end = useEditor((s) => s.endGesture);
  return (
    <li className="cue" data-active={active} data-testid="cue">
      <div className="cue-times">
        <button
          type="button"
          className="cue-go"
          onClick={() => {
            select({ kind: 'cue', id: cue.id });
            player.pause();
            player.seek(cue.start);
          }}
        >
          Aller
        </button>
        <TimeInput
          label="Début du sous-titre"
          value={cue.start}
          onChange={(v) => {
            updateCue(cue.id, (c) => retimeCue(c, v, Math.max(c.end, v + 0.1)));
          }}
        />
        <TimeInput
          label="Fin du sous-titre"
          value={cue.end}
          onChange={(v) => {
            updateCue(cue.id, (c) => retimeCue(c, c.start, v));
          }}
        />
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-sm"
          aria-label="Supprimer ce sous-titre"
          style={{ marginLeft: 'auto' }}
          onClick={() => {
            updateSubs((s) => ({ ...s, cues: s.cues.filter((c) => c.id !== cue.id) }));
          }}
        >
          <Icon name="trash" size={16} />
        </button>
      </div>
      <textarea
        className="textarea"
        rows={1}
        aria-label="Texte du sous-titre"
        defaultValue={cueText(cue)}
        key={cueText(cue)}
        onFocus={() => {
          select({ kind: 'cue', id: cue.id });
          begin();
        }}
        onBlur={(e) => {
          const text = e.target.value.trim();
          if (text !== cueText(cue)) {
            if (text) updateCue(cue.id, (c) => retextCue(c, text));
            else updateSubs((s) => ({ ...s, cues: s.cues.filter((c) => c.id !== cue.id) }));
          }
          end();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
    </li>
  );
}

export function SubtitlesPanel() {
  const project = useProject();
  const job = useJob();
  const time = usePlayback((s) => s.time);
  if (!project) return null;
  const subs = project.subtitles;
  const hasCues = subs.cues.length > 0;
  const styles: { id: SubtitleStyle; label: string; swatch: ReactNode }[] = [
    {
      id: 'surligne',
      label: 'Mot surligné',
      swatch: (
        <span className="sw-surligne">
          la <b>Parole</b> de
        </span>
      ),
    },
    {
      id: 'classique',
      label: 'Classique',
      swatch: (
        <span className="sw-classique">
          la <b>Parole</b> de
        </span>
      ),
    },
  ];

  return (
    <div>
      <section className="inspector-section">
        <h3>Sous-titres automatiques</h3>
        <div className="field">
          <span className="field-label">Écouter</span>
          <div className="segmented" role="group" aria-label="Son à transcrire">
            <button
              type="button"
              aria-pressed={subs.source === 'voix'}
              disabled={job.running}
              onClick={() => {
                updateSubs((s) => ({ ...s, source: 'voix' }));
              }}
            >
              Voix off
            </button>
            <button
              type="button"
              aria-pressed={subs.source === 'rushs'}
              disabled={job.running}
              onClick={() => {
                updateSubs((s) => ({ ...s, source: 'rushs' }));
              }}
            >
              Son des vidéos
            </button>
          </div>
        </div>
        <div className="row">
          <label className="field" style={{ flex: 1 }}>
            <span>Langue</span>
            <select
              className="select"
              value={job.language ?? 'auto'}
              disabled={job.running}
              data-testid="subs-language"
              onChange={(e) => {
                const v = e.target.value;
                useJob.setState({ language: v === 'fr' || v === 'en' ? v : null });
              }}
            >
              <option value="auto">Détecter</option>
              <option value="fr">Français</option>
              <option value="en">Anglais</option>
            </select>
          </label>
          <label className="field" style={{ flex: 1 }}>
            <span>Précision</span>
            <select
              className="select"
              value={job.model}
              disabled={job.running}
              onChange={(e) => {
                useJob.setState({ model: e.target.value === 'precis' ? 'precis' : 'rapide' });
              }}
            >
              {(Object.keys(WHISPER_MODELS) as WhisperModel[]).map((m) => (
                <option key={m} value={m}>
                  {WHISPER_MODELS[m].label} ({WHISPER_MODELS[m].size})
                </option>
              ))}
            </select>
          </label>
        </div>
        {job.running && job.status ? (
          <>
            <Progress status={job.status} />
            <button type="button" className="btn" onClick={() => job.controller?.abort()}>
              Annuler
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => void generate()} data-testid="generate-subs">
            <Icon name="captions" />
            {hasCues ? 'Refaire les sous-titres' : 'Créer les sous-titres'}
          </button>
        )}
        {hasCues && subs.language ? (
          <p className="hint">
            Langue : {LANG_LABEL[subs.language].toLowerCase()}. Si ce n’est pas la bonne, choisis-la ci-dessus puis refais les sous-titres.
          </p>
        ) : (
          <p className="hint">Tout se passe sur cet appareil : le son n’est jamais envoyé en ligne.</p>
        )}
      </section>

      {hasCues ? (
        <>
          <section className="inspector-section">
            <h3>Apparence</h3>
            <div className="style-picker two" role="group" aria-label="Style des sous-titres">
              {styles.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="style-swatch"
                  aria-pressed={subs.style === s.id}
                  onClick={() => {
                    updateSubs((x) => ({ ...x, style: s.id }));
                  }}
                >
                  {s.swatch}
                  <span>{s.label}</span>
                </button>
              ))}
            </div>
            <label className="field">
              <span className="row-between">
                <span>Hauteur dans l’image</span>
                <span className="tnum">{Math.round((1 - subs.y) * 100)} %</span>
              </span>
              <input
                className="range"
                type="range"
                min={0.08}
                max={0.94}
                step={0.01}
                value={1 - subs.y}
                onPointerDown={useEditor.getState().beginGesture}
                onPointerUp={useEditor.getState().endGesture}
                onChange={(e) => {
                  const y = 1 - Number(e.target.value);
                  updateSubs((s) => ({ ...s, y: Math.min(0.94, Math.max(0.06, y)) }));
                }}
              />
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={subs.visible}
                onChange={(e) => {
                  const visible = e.target.checked;
                  updateSubs((s) => ({ ...s, visible }));
                }}
              />
              Afficher les sous-titres dans la vidéo
            </label>
            <div className="row">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  downloadSrt(subs.cues, project.name);
                }}
              >
                <Icon name="download" size={16} />
                Télécharger le fichier .srt
              </button>
            </div>
          </section>
          <section className="inspector-section">
            <div className="row-between">
              <h3>Texte ({subs.cues.length})</h3>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  updateSubs((s) => ({ ...s, cues: [] }));
                }}
              >
                Tout effacer
              </button>
            </div>
            <ul className="cue-list">
              {subs.cues.map((c) => (
                <CueRow key={c.id} cue={c} active={time >= c.start && time < c.end} />
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </div>
  );
}
