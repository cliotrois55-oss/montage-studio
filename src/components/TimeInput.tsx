import { useState } from 'react';
import { formatTimecode, parseTime } from '../lib/timecode';

/** Champ de saisie d'un horaire (« 12 », « 1:05 », « 00:01:15 »). */
export function TimeInput({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  // Brouillon pendant la saisie ; sinon on affiche la valeur du projet
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const commit = () => {
    if (draft === null) return;
    const v = parseTime(draft);
    if (v === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setDraft(null);
    if (Math.abs(v - value) > 1e-6) onChange(v);
  };
  return (
    <input
      className="input tnum"
      aria-label={label}
      aria-invalid={invalid}
      title="Minutes:secondes:images, ou secondes"
      value={draft ?? formatTimecode(value)}
      inputMode="decimal"
      style={invalid ? { borderColor: 'var(--rec)' } : undefined}
      onFocus={() => {
        setDraft(formatTimecode(value));
      }}
      onChange={(e) => {
        setDraft(e.target.value);
      }}
      onBlur={() => {
        commit();
        if (invalid) {
          setDraft(null);
          setInvalid(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
        if (e.key === 'Escape') {
          setDraft(null);
          setInvalid(false);
          e.currentTarget.blur();
        }
      }}
    />
  );
}
