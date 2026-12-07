import type { ReactNode } from 'react';
import { ANIM_IDS, FONT_IDS } from '../lib/project';
import { FONTS } from '../lib/fonts';
import type { TextAnim, TextLook } from '../lib/types';
import { useEditor } from '../store/editor';

const pct = (v: number) => `${Math.round(v * 100)} %`;

export function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format = pct,
  testId,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  testId?: string;
}) {
  const begin = useEditor((s) => s.beginGesture);
  const end = useEditor((s) => s.endGesture);
  return (
    <label className="field">
      <span className="row-between">
        <span>{label}</span>
        <span className="tnum">{format(value)}</span>
      </span>
      <input
        className="range"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        data-testid={testId}
        onPointerDown={begin}
        onPointerUp={end}
        onPointerCancel={end}
        onKeyUp={end}
        onKeyDown={begin}
        onBlur={end}
        onChange={(e) => {
          onChange(Number(e.target.value));
        }}
      />
    </label>
  );
}

/** Section repliable : seules les options courantes sont ouvertes au départ. */
export function Fold({ title, open = false, badge, children }: { title: string; open?: boolean; badge?: string | null; children: ReactNode }) {
  return (
    <details className="fold" open={open}>
      <summary>
        <span>{title}</span>
        {badge ? <span className="fold-badge">{badge}</span> : null}
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}

export function Check({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={checked}
        data-testid={testId}
        onChange={(e) => {
          onChange(e.target.checked);
        }}
      />
      {label}
    </label>
  );
}

/** Choix parmi des pastilles, avec une option « aucune » facultative. */
export function Chips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          className="chip"
          aria-pressed={value === id}
          onClick={() => {
            onChange(id);
          }}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Color({ label, value, fallback, onChange }: { label: string; value: string | undefined; fallback: string; onChange: (v: string | undefined) => void }) {
  const begin = useEditor((s) => s.beginGesture);
  const end = useEditor((s) => s.endGesture);
  return (
    <label className="field" style={{ flex: 1 }}>
      <span>{label}</span>
      <input
        type="color"
        className="color"
        value={value ?? fallback}
        onFocus={begin}
        onBlur={end}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    </label>
  );
}

const ANIM_LABEL: Record<TextAnim, string> = {
  fondu: 'Fondu',
  monter: 'Monte',
  pop: 'Pop',
  glisse: 'Glisse',
  machine: 'Machine à écrire',
  mots: 'Mot par mot',
};

/** Police, couleurs, taille et animation : communs aux textes et aux sous-titres. */
export function LookFields({ look, onChange, colorFallback, subtitles = false }: { look: TextLook; onChange: (patch: TextLook) => void; colorFallback: string; subtitles?: boolean }) {
  return (
    <>
      <label className="field">
        <span>Police</span>
        <select
          className="select"
          value={look.font ?? 'instrument'}
          style={{ fontFamily: FONTS[look.font ?? 'instrument'].family }}
          onChange={(e) => {
            const font = FONT_IDS.find((f) => f === e.target.value);
            onChange({ font: font === 'instrument' ? undefined : font });
          }}
        >
          {FONT_IDS.map((f) => (
            <option key={f} value={f} style={{ fontFamily: FONTS[f].family }}>
              {FONTS[f].label}
            </option>
          ))}
        </select>
      </label>
      <div className="row">
        <Color label="Texte" value={look.color} fallback={colorFallback} onChange={(color) => {
          onChange({ color });
        }} />
        <Color label="Mise en valeur" value={look.accent} fallback="#e2b45e" onChange={(accent) => {
          onChange({ accent });
        }} />
      </div>
      {look.color || look.accent ? (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            onChange({ color: undefined, accent: undefined });
          }}
        >
          Remettre les couleurs d’origine
        </button>
      ) : null}
      <Slider label="Taille" value={look.size ?? 1} min={0.5} max={2} step={0.05} onChange={(size) => {
        onChange({ size });
      }} />
      <div className="field">
        <span className="field-label">Animation</span>
        <Chips
          label="Animation"
          value={look.anim ?? 'aucune'}
          options={[['aucune', 'Aucune'] as const, ...ANIM_IDS.filter((a) => !subtitles || a !== 'machine').map((a) => [a, ANIM_LABEL[a]] as const)]}
          onChange={(v) => {
            onChange({ anim: v === 'aucune' ? undefined : v });
          }}
        />
      </div>
    </>
  );
}
