import { useEffect, useState } from 'react';
import { exportFileName } from '../engine/exporter';
import { packProject, unpackProject } from '../engine/projectFile';
import { ProjectFormatError } from '../lib/project';
import { copyProject, deleteProject, isQuotaError, listProjects, loadProject, saveProject, sweepOrphanMedia } from '../lib/storage';
import { templateFrom, type TemplateParts } from '../lib/template';
import { formatDuration } from '../lib/timecode';
import type { AspectRatio, ProjectSummary } from '../lib/types';
import { saveBlob } from './saveBlob';
import { openMenu } from './menuStore';
import { notify } from '../store/notices';
import { Check } from './controls';
import { ConfirmDialog, Dialog } from './Dialog';
import { Icon } from './Icon';

const ASPECT_NAMES: Record<AspectRatio, string> = {
  '9:16': 'Vertical',
  '4:5': 'Portrait 4:5',
  '3:4': 'Portrait 3:4',
  '1:1': 'Carré',
  '4:3': 'Classique 4:3',
  '16:9': 'Horizontal',
  '21:9': 'Cinéma',
};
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

  const [toTemplate, setToTemplate] = useState<ProjectSummary | null>(null);
  const [parts, setParts] = useState<TemplateParts>({ intro: false, outro: false, texts: true, music: true });
  const [busy, setBusy] = useState<string | null>(null);

  const withProject = async (s: ProjectSummary, fn: (p: NonNullable<Awaited<ReturnType<typeof loadProject>>>) => Promise<void>, fail: string) => {
    try {
      const p = await loadProject(s.id);
      if (p) await fn(p);
    } catch {
      notify({ tone: 'error', title: fail, help: 'Vérifie l’espace libre sur l’appareil, puis réessaie.' });
    }
    setBusy(null);
    refresh();
  };
  const duplicate = (s: ProjectSummary) => withProject(s, async (p) => {
    await copyProject(p, { name: `${p.name} (copie)` });
  }, 'Le projet n’a pas pu être dupliqué.');
  const startFrom = (s: ProjectSummary) =>
    withProject(s, async (p) => {
      const copy = await copyProject(p, { name: 'Nouveau projet', template: undefined });
      onOpen(copy.id);
    }, 'Le modèle n’a pas pu être ouvert.');
  const makeTemplate = (s: ProjectSummary) => {
    setToTemplate(null);
    return withProject(s, async (p) => {
      const clean = name.trim() || p.name;
      await copyProject(p, { ...templateFrom(p, parts), name: clean, template: true });
      notify({ tone: 'success', title: `Modèle « ${clean} » enregistré.`, help: 'Il est en haut de la liste de tes projets.' });
    }, 'Le modèle n’a pas pu être enregistré.');
  };
  const backup = (s: ProjectSummary) => {
    setBusy('Préparation de la sauvegarde…');
    return withProject(s, async (p) => {
      saveBlob(await packProject(p), exportFileName(p.name, 'montage'));
    }, 'La sauvegarde a échoué.');
  };
  const restore = async (file: File) => {
    setBusy('Ouverture de la sauvegarde…');
    try {
      const p = await unpackProject(file);
      notify({ tone: 'success', title: `« ${p.name} » est ajouté à tes projets.` });
    } catch (e) {
      if (e instanceof ProjectFormatError) notify({ tone: 'error', title: e.message, help: 'Choisis un fichier qui se termine par .montage.' });
      else if (isQuotaError(e)) notify({ tone: 'error', title: 'Pas assez de place pour ouvrir cette sauvegarde.', help: 'Supprime d’anciens projets, puis réessaie.' });
      else notify({ tone: 'error', title: 'La sauvegarde n’a pas pu être ouverte.', help: 'Copie à nouveau le fichier, puis réessaie.' });
    }
    setBusy(null);
    refresh();
  };
  const templates = projects?.filter((p) => p.template) ?? [];
  const montages = projects?.filter((p) => !p.template) ?? [];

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
          <div className="row wrap">
            <label className="btn">
              <Icon name="upload" />
              Ouvrir une sauvegarde
              <input type="file" accept=".montage,application/octet-stream" className="sr-only" data-testid="restore-input" onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void restore(f);
              }} />
            </label>
            <button type="button" className="btn btn-primary" onClick={onCreate}>
              <Icon name="plus" />
              Créer un projet
            </button>
          </div>
        </header>
        {busy ? <p className="hint" role="status">{busy}</p> : null}

        {templates.length ? (
          <section className="templates" aria-label="Modèles">
            <h2>Partir d’un modèle</h2>
            <ul>
              {templates.map((t) => (
                <li key={t.id}>
                  <button type="button" className="btn" onClick={() => void startFrom(t)}>
                    <Icon name="star" size={16} />
                    {t.name}
                  </button>
                  <button type="button" className="btn btn-ghost btn-icon" aria-label={`Actions du modèle « ${t.name} »`} onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    openMenu(r.left, r.bottom, [
                      { label: 'Modifier le modèle', icon: 'edit', run: () => {
                        onOpen(t.id);
                      } },
                      { label: 'Supprimer le modèle', icon: 'trash', danger: true, run: () => {
                        setToDelete(t);
                      } },
                    ]);
                  }}>
                    <Icon name="more" size={16} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {projects === null ? <p className="hint">Chargement…</p> : null}
        {projects && montages.length === 0 ? (
          <div className="empty-home">
            <p>Aucun projet pour l’instant.</p>
            <p>Crée un projet, glisse tes vidéos dedans, enregistre ta voix : tout reste sur cet ordinateur, rien n’est envoyé en ligne.</p>
          </div>
        ) : null}
        {montages.length > 0 ? (
          <ul className="project-list">
            {montages.map((p) => (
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
                  <button type="button" className="btn btn-ghost btn-icon" aria-label={`Plus d’actions pour « ${p.name} »`} onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    openMenu(r.left, r.bottom, [
                      { label: 'Dupliquer', icon: 'copy', run: () => void duplicate(p) },
                      { label: 'Enregistrer comme modèle', icon: 'star', run: () => {
                        setName(p.name);
                        setToTemplate(p);
                      } },
                      { label: 'Sauvegarder dans un fichier', icon: 'download', run: () => void backup(p) },
                    ]);
                  }}>
                    <Icon name="more" />
                  </button>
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

      {toTemplate ? (
        <Dialog
          title="Enregistrer comme modèle"
          onClose={() => {
            setToTemplate(null);
          }}
          actions={
            <>
              <button type="button" className="btn" onClick={() => {
                setToTemplate(null);
              }}>
                Annuler
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void makeTemplate(toTemplate)}>
                Enregistrer le modèle
              </button>
            </>
          }
        >
          <p>Le format, le style des sous-titres, le logo et les réglages du son sont toujours gardés. Choisis le reste.</p>
          <div className="stack">
            <label className="field">
              <span>Nom du modèle</span>
              <input className="input" value={name} maxLength={80} onChange={(e) => {
                setName(e.target.value);
              }} />
            </label>
            <Check label="Textes" checked={parts.texts} onChange={(texts) => {
              setParts({ ...parts, texts });
            }} />
            <Check label="Musique" checked={parts.music} onChange={(music) => {
              setParts({ ...parts, music });
            }} />
            <Check label="Premier clip, comme intro" checked={parts.intro} onChange={(intro) => {
              setParts({ ...parts, intro });
            }} />
            <Check label="Dernier clip, comme fin" checked={parts.outro} onChange={(outro) => {
              setParts({ ...parts, outro });
            }} />
          </div>
        </Dialog>
      ) : null}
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
