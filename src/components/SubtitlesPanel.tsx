import { create } from 'zustand';
import { CancelledError } from '../engine/ffmpeg';
import { player } from '../engine/player';
import { NoSpeechError, transcribe, type TranscribeStatus } from '../engine/transcribe';
import { translateCues, type TranslateStatus } from '../engine/translate';
import { SUBTITLE_STYLE_IDS } from '../lib/project';
import { autoEmphasis, cueText, detectLanguage, retextCue, retimeCue, toSrt } from '../lib/subtitles';
import type { Language, SubtitleCue, SubtitleSettings, SubtitleShow, SubtitleStyle } from '../lib/types';
import { importSubtitles } from '../store/actions';
import { useEditor, currentProject, useProject } from '../store/editor';
import { notify } from '../store/notices';
import { usePlayback } from '../store/playback';
import { WHISPER_MODELS, type WhisperModel } from '../workers/whisperProtocol';
import { Chips, Fold, LookFields } from './controls';
import { Icon } from './Icon';
import { TimeInput } from './TimeInput';

interface JobState {
  running: boolean;
  status: TranscribeStatus | null;
  controller: AbortController | null;
  language: Language | null;
  model: WhisperModel;
  translating: TranslateStatus | null;
}

const useJob = create<JobState>(() => ({ running: false, status: null, controller: null, language: null, model: 'precis', translating: null }));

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

async function translate() {
  const subs = currentProject()?.subtitles;
  if (!subs?.cues.length) return;
  const from = subs.language ?? detectLanguage(subs.cues.map(cueText).join(' '));
  const controller = new AbortController();
  useJob.setState({ controller, translating: { stage: 'telechargement', progress: 0, loaded: 0, total: 0 } });
  try {
    const result = await translateCues(subs.cues, from, (translating) => {
      useJob.setState({ translating });
    }, controller.signal);
    updateSubs((s) => ({ ...s, language: from, show: s.show && s.show !== 'original' ? s.show : 'both', cues: s.cues.map((c) => ({ ...c, translation: result.get(c.id) ?? c.translation })) }));
    notify({ tone: 'success', title: `Sous-titres traduits en ${from === 'fr' ? 'anglais' : 'français'}.`, help: 'Relis la traduction, surtout les versets : elle se corrige sous chaque sous-titre.' });
  } catch (e) {
    if (!(e instanceof CancelledError)) notify({ tone: 'error', title: 'La traduction a échoué.', help: 'Vérifie ta connexion internet (le traducteur est téléchargé une seule fois), puis réessaie.' });
  } finally {
    useJob.setState({ controller: null, translating: null });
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

function CueRow({ cue, active, showTranslation }: { cue: SubtitleCue; active: boolean; showTranslation: boolean }) {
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
      <div className="word-chips" role="group" aria-label="Mots importants">
        {cue.words.map((w, i) => (
          <button
            key={i}
            type="button"
            aria-pressed={w.strong === true}
            onClick={() => {
              updateCue(cue.id, (c) => ({ ...c, words: c.words.map((x, k) => (k === i ? { ...x, strong: x.strong ? undefined : true } : x)) }));
            }}
          >
            {w.text}
          </button>
        ))}
      </div>
      {showTranslation || cue.translation ? (
        <textarea
          className="textarea cue-translation"
          rows={1}
          aria-label="Traduction du sous-titre"
          placeholder="Traduction"
          defaultValue={cue.translation ?? ''}
          key={`t${cue.translation ?? ''}`}
          onBlur={(e) => {
            const translation = e.target.value.trim() || undefined;
            if (translation !== cue.translation) updateCue(cue.id, (c) => ({ ...c, translation }));
          }}
        />
      ) : null}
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
  const labels: Record<SubtitleStyle, string> = {
    surligne: 'Mot surligné',
    classique: 'Classique',
    karaoke: 'Karaoké',
    impact: 'Impact',
    minimal: 'Discret',
    bulle: 'Bulles',
  };
  const busy = job.running || job.translating !== null;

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
          <button type="button" className="btn btn-primary" onClick={() => void generate()} disabled={busy} data-testid="generate-subs">
            <Icon name="captions" />
            {hasCues ? 'Refaire les sous-titres' : 'Créer les sous-titres'}
          </button>
        )}
        <label className="btn btn-sm">
          <Icon name="upload" size={16} />
          Importer un fichier .srt ou .vtt
          <input type="file" accept=".srt,.vtt" className="sr-only" data-testid="srt-input" onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void importSubtitles(f);
          }} />
        </label>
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
            <h3>Mots importants</h3>
            <p className="hint">Ils ressortent en couleur. Clique sur un mot dans la liste plus bas pour le choisir toi-même.</p>
            <div className="row wrap">
              <button type="button" className="btn btn-sm" data-testid="auto-emphasis" onClick={() => {
                updateSubs((s) => ({ ...s, cues: autoEmphasis(s.cues) }));
              }}>
                <Icon name="star" size={16} />
                Choisir automatiquement
              </button>
              {subs.cues.some((c) => c.words.some((w) => w.strong)) ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
                  updateSubs((s) => ({ ...s, cues: s.cues.map((c) => ({ ...c, words: c.words.map((w) => ({ ...w, strong: undefined })) })) }));
                }}>
                  Tout enlever
                </button>
              ) : null}
            </div>
          </section>
          <section className="inspector-section">
            <h3>Français et anglais</h3>
            {job.translating ? (
              <>
                <div className="progress-box" role="status">
                  {job.translating.stage === 'telechargement'
                    ? `Téléchargement du traducteur (une seule fois) : ${Math.round(job.translating.loaded / 1e6)} / ${Math.round(job.translating.total / 1e6)} Mo`
                    : `Traduction : ${Math.round(job.translating.progress * 100)} %`}
                </div>
                <button type="button" className="btn btn-sm" onClick={() => job.controller?.abort()}>
                  Annuler
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-sm" disabled={busy} data-testid="translate-subs" onClick={() => void translate()}>
                <Icon name="globe" size={16} />
                Traduire les sous-titres
              </button>
            )}
            <Chips<SubtitleShow>
              label="Langues affichées"
              value={subs.show ?? 'original'}
              options={[
                ['original', 'Langue parlée'],
                ['both', 'Les deux'],
                ['translation', 'Traduction'],
              ]}
              onChange={(show) => {
                updateSubs((s) => ({ ...s, show }));
              }}
            />
          </section>
          <section className="inspector-section">
            <h3>Apparence</h3>
            <div className="style-picker two" role="group" aria-label="Style des sous-titres">
              {SUBTITLE_STYLE_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  className="style-swatch"
                  aria-pressed={subs.style === id}
                  onClick={() => {
                    updateSubs((x) => ({ ...x, style: id }));
                  }}
                >
                  <span className={`sw-${id}`}>
                    la <b>Parole</b> <i>de</i>
                  </span>
                  <span>{labels[id]}</span>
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
            <Fold title="Police, couleurs et animation">
              <LookFields look={subs} subtitles colorFallback="#ffffff" onChange={(patch) => {
                updateSubs((s) => ({ ...s, ...patch }));
              }} />
            </Fold>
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
                <CueRow key={c.id} cue={c} active={time >= c.start && time < c.end} showTranslation={(subs.show ?? 'original') !== 'original'} />
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </div>
  );
}
