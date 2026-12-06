import { useEffect, useState } from 'react';
import { deleteProject, listProjects, loadProject, saveProject, sweepOrphanMedia } from '../lib/storage';
import { formatDuration } from '../lib/timecode';
import type { ProjectSummary } from '../lib/types';
import { notify } from '../store/notices';
import { ConfirmDialog, Dialog } from './Dialog';
import { Icon } from './Icon';

const ASPECT_NAMES = { '9:16': 'Vertical', '1:1': 'Carré', '16:9': 'Horizontal' } as const;
const dateFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

export function Home({ onOpen, onCreate }: { onOpen: (id: string) => void; onCreate: () => void }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [toDelete, setToDelete] = useState<ProjectSummary | null>(null);
  const [toRename, setToRename] = useState<ProjectSummary | null>(null);
  const [name, setName] = useState('');

  const refresh = () => {
    listProjects()
      .then(setProjects)
      .catch(() => {
        setProjects([]);
        notify({ tone: 'error', title: 'Les projets n’ont pas pu être lus.', help: 'Vérifie que le site n’est pas ouvert en navigation privée, puis recharge la page.' });
      });
  };
  useEffect(() => {
    refresh();
    void sweepOrphanMedia().catch(() => undefined);
  }, []);

  const confirmDelete = async () => {
    const s = toDelete;
    setToDelete(null);
    if (!s) return;
    try {
      const p = await loadProject(s.id);
      if (p) await deleteProject(p);
      notify({ tone: 'success', title: `« ${s.name} » est supprimé.` });
    } catch {
      notify({ tone: 'error', title: 'La suppression a échoué.', help: 'Recharge la page et réessaie.' });
    }
    refresh();
  };

  const confirmRename = async () => {
    const s = toRename;
    const clean = name.trim();
    setToRename(null);
    if (!s || !clean) return;
    try {
      const p = await loadProject(s.id);
      if (p) await saveProject({ ...p, name: clean, updatedAt: Date.now() });
    } catch {
      notify({ tone: 'error', title: 'Le renommage a échoué.', help: 'Recharge la page et réessaie.' });
    }
    refresh();
  };

  return (
    <main className="home">
      <div className="home-inner">
        <header className="home-head">
          <div>
            <div className="brand">
              <span className="brand-mark" aria-hidden="true" />
              Montage Studio
            </div>
            <h1>Tes projets</h1>
          </div>
          <button type="button" className="btn btn-primary" onClick={onCreate}>
            <Icon name="plus" />
            Créer un projet
          </button>
        </header>

        {projects === null ? <p className="hint">Chargement…</p> : null}
        {projects?.length === 0 ? (
          <div className="empty-home">
            <p>Aucun projet pour l’instant.</p>
            <p>Crée un projet, glisse tes vidéos dedans, enregistre ta voix : tout reste sur cet ordinateur, rien n’est envoyé en ligne.</p>
          </div>
        ) : null}
        {projects && projects.length > 0 ? (
          <ul className="project-list">
            {projects.map((p) => (
              <li key={p.id} className="project-row">
                <div className="project-thumb" style={p.thumbnail ? { backgroundImage: `url(${p.thumbnail})` } : undefined}>
                  {p.thumbnail ? null : <Icon name="film" />}
                </div>
                <button
                  type="button"
                  className="project-open"
                  onClick={() => {
                    onOpen(p.id);
                  }}
                >
                  <strong>{p.name}</strong>
                  <span>
                    {ASPECT_NAMES[p.aspect]}, {formatDuration(p.duration)}. Modifié le {dateFmt.format(p.updatedAt)}
                  </span>
                </button>
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    aria-label={`Renommer « ${p.name} »`}
                    onClick={() => {
                      setName(p.name);
                      setToRename(p);
                    }}
                  >
                    <Icon name="edit" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    aria-label={`Supprimer « ${p.name} »`}
                    onClick={() => {
                      setToDelete(p);
                    }}
                  >
                    <Icon name="trash" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {toDelete ? (
        <ConfirmDialog
          title="Supprimer ce projet ?"
          message={`« ${toDelete.name} » et ses rushs importés seront effacés de cet ordinateur. Cette action est définitive.`}
          confirmLabel="Supprimer le projet"
          danger
          onConfirm={() => void confirmDelete()}
          onCancel={() => {
            setToDelete(null);
          }}
        />
      ) : null}
      {toRename ? (
        <Dialog
          title="Renommer le projet"
          onClose={() => {
            setToRename(null);
          }}
          actions={
            <>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setToRename(null);
                }}
              >
                Annuler
              </button>
              <button type="submit" form="rename-form" className="btn btn-primary" disabled={!name.trim()}>
                Renommer
              </button>
            </>
          }
        >
          <form
            id="rename-form"
            onSubmit={(e) => {
              e.preventDefault();
              void confirmRename();
            }}
          >
            <label className="field">
              <span>Nom du projet</span>
              <input
                className="input"
                value={name}
                maxLength={80}
                data-autofocus
                onChange={(e) => {
                  setName(e.target.value);
                }}
              />
            </label>
          </form>
        </Dialog>
      ) : null}
    </main>
  );
}
