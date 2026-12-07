import { player } from '../engine/player';
import { TEXT_STYLE_IDS } from '../lib/project';
import { MIN_CLIP } from '../lib/timeline';
import type { TextClip, TextStyle } from '../lib/types';
import { addText, deleteSelection, duplicateSelection, TEXT_DEFAULTS } from '../store/actions';
import { useEditor, useProject } from '../store/editor';
import { LookFields } from './controls';
import { Icon } from './Icon';
import { TimeInput } from './TimeInput';

const STYLES = TEXT_STYLE_IDS.filter((s) => s !== 'emoji');
const EMOJIS = ['🙏', '❤️', '✨', '🔥', '📖', '☕', '✝️', '🕊️', '🙌', '👇', '👉', '💡', '⭐', '🌿', '😊', '😭', '🎉', '✅'];

function Swatch({ style }: { style: TextStyle }) {
  if (style === 'titre') return <span className="sw-titre">Titre</span>;
  if (style === 'bandeau') return <span className="sw-bandeau">Bandeau</span>;
  if (style === 'simple') return <span className="sw-simple">Simple</span>;
  if (style === 'contour') return <span className="sw-contour">CONTOUR</span>;
  return <span className="sw-verset">Verset</span>;
}

function update(id: string, fn: (c: TextClip) => TextClip) {
  useEditor.getState().apply((p) => ({ ...p, textClips: p.textClips.map((c) => (c.id === id ? fn(c) : c)) }));
}

export function TextEditor({ clip }: { clip: TextClip }) {
  const begin = useEditor((s) => s.beginGesture);
  const end = useEditor((s) => s.endGesture);
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <h3>Texte à l’écran</h3>
      <label className="field">
        <span>Texte</span>
        <textarea
          className="textarea"
          value={clip.text}
          rows={3}
          maxLength={240}
          data-testid="text-input"
          onFocus={begin}
          onBlur={end}
          onChange={(e) => {
            const text = e.target.value;
            update(clip.id, (c) => ({ ...c, text }));
          }}
        />
      </label>
      {clip.style === 'emoji' ? null : (
      <div className="field">
        <span className="field-label">Style</span>
        <div className="style-picker" role="group" aria-label="Style du texte">
          {STYLES.map((s) => (
            <button
              key={s}
              type="button"
              className="style-swatch"
              aria-pressed={clip.style === s}
              aria-label={`Style ${TEXT_DEFAULTS[s].label}`}
              onClick={() => {
                update(clip.id, (c) => ({ ...c, style: s }));
              }}
            >
              <Swatch style={s} />
            </button>
          ))}
        </div>
      </div>
      )}
      <LookFields look={clip} colorFallback={clip.style === 'bandeau' ? '#1d2230' : '#f7f3ea'} onChange={(patch) => {
        update(clip.id, (c) => ({ ...c, ...patch }));
      }} />
      <div className="row">
        <label className="field" style={{ flex: 1 }}>
          <span>Début</span>
          <TimeInput
            label="Début du texte"
            value={clip.start}
            onChange={(v) => {
              update(clip.id, (c) => ({ ...c, start: Math.min(v, c.end - MIN_CLIP) }));
            }}
          />
        </label>
        <label className="field" style={{ flex: 1 }}>
          <span>Fin</span>
          <TimeInput
            label="Fin du texte"
            value={clip.end}
            onChange={(v) => {
              update(clip.id, (c) => ({ ...c, end: Math.max(v, c.start + MIN_CLIP) }));
            }}
          />
        </label>
      </div>
      {clip.style === 'verset' ? <p className="hint">Mets la référence (Psaume 23:1) seule sur la dernière ligne : elle s’affiche en doré.</p> : null}
      <p className="hint">Glisse le texte dans l’aperçu pour le placer, et ses bords sur la timeline pour changer sa durée.</p>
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
    </div>
  );
}

export function TextPanel() {
  const project = useProject();
  const selection = useEditor((s) => s.selection);
  const select = useEditor((s) => s.select);
  if (!project) return null;
  const selected = selection?.kind === 'text' ? project.textClips.find((t) => t.id === selection.id) : undefined;
  const sorted = [...project.textClips].sort((a, b) => a.start - b.start);
  return (
    <div>
      <section className="inspector-section">
        <h3>Ajouter un texte</h3>
        <p className="hint">Il apparaît à la tête de lecture, pendant 3 secondes.</p>
        <div className="style-picker" role="group" aria-label="Ajouter un texte">
          {STYLES.map((s) => (
            <button
              key={s}
              type="button"
              className="style-swatch"
              data-testid={`add-text-${s}`}
              onClick={() => {
                addText(s);
              }}
            >
              <Swatch style={s} />
              <span>Ajouter</span>
            </button>
          ))}
        </div>
        <div className="field">
          <span className="field-label">Emojis et autocollants</span>
          <div className="emoji-grid">
            {EMOJIS.map((e) => (
              <button key={e} type="button" aria-label={`Ajouter ${e}`} onClick={() => {
                addText('emoji', e);
              }}>
                {e}
              </button>
            ))}
          </div>
          <p className="hint">Pour un autocollant en image, importe-le dans «&nbsp;Médias&nbsp;» puis pose-le par-dessus la vidéo.</p>
        </div>
      </section>
      {selected ? (
        <section className="inspector-section">
          <TextEditor clip={selected} />
        </section>
      ) : null}
      {sorted.length > 0 ? (
        <section className="inspector-section">
          <h3>Textes du montage</h3>
          <ul className="cue-list">
            {sorted.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  className="btn btn-ghost btn-block"
                  style={{ justifyContent: 'flex-start', textAlign: 'left' }}
                  aria-pressed={selected?.id === t.id}
                  onClick={() => {
                    select({ kind: 'text', id: t.id });
                    player.seek(t.start);
                  }}
                >
                  <span className="media-name">{t.text || 'Texte vide'}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
