import { useState } from 'react';
import { projectDuration } from '../lib/timeline';
import { useSaveStatus } from '../store/autosave';
import { useCanRedo, useCanUndo, useEditor, useProject } from '../store/editor';
import { Icon } from './Icon';

const SAVE_LABEL = {
  saved: 'Enregistré sur cet appareil',
  pending: 'Modifications en cours…',
  saving: 'Enregistrement…',
  error: 'Non enregistré',
} as const;

export function TopBar({ onHome, onExport }: { onHome: () => void; onExport: () => void }) {
  const project = useProject();
  const apply = useEditor((s) => s.apply);
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const canUndo = useCanUndo();
  const canRedo = useCanRedo();
  const status = useSaveStatus((s) => s.status);
  // Brouillon pendant la saisie ; sinon on affiche le nom du projet
  const [draft, setDraft] = useState<string | null>(null);

  if (!project) return null;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? '⌘' : 'Ctrl+';
  const commit = () => {
    const clean = (draft ?? '').trim();
    if (clean && clean !== project.name) apply((p) => ({ ...p, name: clean }));
    setDraft(null);
  };
  return (
    <header className="topbar">
      <button type="button" className="btn btn-ghost btn-icon" aria-label="Revenir à la liste des projets" title="Projets" onClick={onHome}>
        <Icon name="back" />
      </button>
      <input
        className="project-name"
        aria-label="Nom du projet"
        value={draft ?? project.name}
        maxLength={80}
        onFocus={() => {
          setDraft(project.name);
        }}
        onChange={(e) => {
          setDraft(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            setDraft(project.name);
            e.currentTarget.blur();
          }
        }}
      />
      <span className="save-state hide-mobile" role="status" data-status={status}>
        {SAVE_LABEL[status]}
      </span>
      <div className="topbar-spacer" />
      <button
        type="button"
        className="btn btn-ghost btn-icon"
        aria-label="Annuler la dernière action"
        title={`Annuler (${mod}Z)`}
        disabled={!canUndo}
        onClick={undo}
      >
        <Icon name="undo" />
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-icon"
        aria-label="Rétablir l’action annulée"
        title={`Rétablir (${mod}Maj+Z)`}
        disabled={!canRedo}
        onClick={redo}
      >
        <Icon name="redo" />
      </button>
      <button type="button" className="btn btn-primary" onClick={onExport} disabled={projectDuration(project) <= 0}>
        <Icon name="download" />
        <span>
          Exporter<span className="hide-mobile"> la vidéo</span>
        </span>
      </button>
    </header>
  );
}
