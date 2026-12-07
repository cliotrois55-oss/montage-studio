import { useEffect, useState } from 'react';
import { ContextMenu } from './components/ContextMenu';
import { Editor } from './components/Editor';
import { Home } from './components/Home';
import { Notices } from './components/Notices';
import { forgetPrepared } from './engine/audioPrep';
import { forgetImages } from './engine/imageCache';
import { forgetAllMedia, mediaBlob } from './engine/mediaCache';
import { player } from './engine/player';
import { BROWSER_HELP, checkCompat } from './lib/compat';
import { createProject } from './lib/project';
import { lastProjectId, loadProject, rememberLastProject, requestPersistence, saveProject } from './lib/storage';
import type { Project } from './lib/types';
import { flushSave, startAutosave } from './store/autosave';
import { useEditor } from './store/editor';
import { notify } from './store/notices';
import { usePlayback } from './store/playback';

const compat = checkCompat();

function openInEditor(p: Project) {
  player.reset();
  usePlayback.getState().setTime(0);
  useEditor.getState().open(p);
  rememberLastProject(p.id);
  void checkMedia(p);
}

/** Prévient si des rushs du projet ont disparu du stockage (données du site effacées). */
async function checkMedia(p: Project) {
  const missing: string[] = [];
  for (const m of p.media) {
    const blob = await mediaBlob(m.id).catch(() => null);
    if (!blob) missing.push(m.name);
  }
  if (missing.length) {
    notify({
      tone: 'error',
      title: `${missing.length === 1 ? 'Un fichier est introuvable' : `${missing.length} fichiers sont introuvables`} : ${missing.join(', ')}.`,
      help: 'Les données du site ont peut-être été effacées. Réimporte ces fichiers, puis remplace les clips noirs.',
    });
  }
}

export function App() {
  const [view, setView] = useState<'loading' | 'home' | 'editor'>('loading');

  useEffect(() => {
    if (!compat.ok) return;
    void requestPersistence();
    let cancelled = false;
    void (async () => {
      const id = lastProjectId();
      if (id) {
        try {
          const p = await loadProject(id);
          if (p && !cancelled) {
            openInEditor(p);
            setView('editor');
            return;
          }
        } catch {
          notify({ tone: 'error', title: 'Le dernier projet n’a pas pu être rouvert.', help: 'Choisis-le dans la liste des projets.' });
        }
      }
      if (!cancelled) setView('home');
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (view !== 'editor') return;
    return startAutosave();
  }, [view]);

  if (!compat.ok) {
    return (
      <main className="home">
        <div className="home-inner empty-home">
          <h1>Ce navigateur ne peut pas faire tourner Montage Studio</h1>
          <p>Il lui manque : {compat.missing.join(', ')}.</p>
          <p>{BROWSER_HELP}</p>
        </div>
      </main>
    );
  }

  const open = async (id: string) => {
    try {
      const p = await loadProject(id);
      if (!p) {
        notify({ tone: 'error', title: 'Ce projet est introuvable.', help: 'Il a peut-être été supprimé dans un autre onglet.' });
        return;
      }
      openInEditor(p);
      setView('editor');
    } catch {
      notify({ tone: 'error', title: 'Ce projet n’a pas pu être ouvert.', help: 'Recharge la page et réessaie.' });
    }
  };

  const create = async () => {
    const p = createProject();
    try {
      await saveProject(p);
    } catch {
      notify({ tone: 'error', title: 'Le projet n’a pas pu être créé : stockage plein ou indisponible.', help: 'Supprime d’anciens projets puis réessaie.' });
      return;
    }
    openInEditor(p);
    setView('editor');
  };

  const goHome = async () => {
    await flushSave();
    player.reset();
    forgetAllMedia();
    forgetPrepared();
    forgetImages();
    useEditor.getState().close();
    rememberLastProject(null);
    setView('home');
  };

  return (
    <>
      {view === 'home' ? <Home onOpen={(id) => void open(id)} onCreate={() => void create()} /> : null}
      {view === 'editor' ? <Editor onHome={() => void goHome()} compat={compat} /> : null}
      <ContextMenu />
      <Notices />
    </>
  );
}
