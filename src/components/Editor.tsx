import { useEffect, useState, type CSSProperties } from 'react';
import { player } from '../engine/player';
import type { Compat } from '../lib/compat';
import { useEditor } from '../store/editor';
import { copySelection, deleteSelection, duplicateSelection, markRange, pasteClipboard, removeMarkedRange, selectAll, splitAtPlayhead, toggleMarker } from '../store/actions';
import { usePlayback } from '../store/playback';
import { useRecording } from '../store/recording';
import { ExportDialog } from './ExportDialog';
import { Icon, type IconName } from './Icon';
import { Inspector } from './Inspector';
import { MediaLibrary } from './MediaLibrary';
import { Preview } from './Preview';
import { Splitter } from './Splitter';
import { SubtitlesPanel } from './SubtitlesPanel';
import { TextPanel } from './TextPanel';
import { Timeline } from './Timeline';
import { TopBar } from './TopBar';

export type MobileTab = 'medias' | 'textes' | 'soustitres' | 'reglages' | null;

const TABS: { id: Exclude<MobileTab, null>; label: string; icon: IconName }[] = [
  { id: 'medias', label: 'Médias', icon: 'film' },
  { id: 'textes', label: 'Textes', icon: 'text' },
  { id: 'soustitres', label: 'Sous-titres', icon: 'captions' },
  { id: 'reglages', label: 'Réglages', icon: 'sliders' },
];

function isTyping(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

export function Editor({ onHome, compat }: { onHome: () => void; compat: Compat }) {
  const [leftW, setLeftW] = useState(260);
  const [rightW, setRightW] = useState(320);
  const [timelineH, setTimelineH] = useState(270);
  const [exporting, setExporting] = useState(false);
  const [tab, setTab] = useState<MobileTab>(null);
  const [rightTab, setRightTab] = useState<'reglages' | 'textes' | 'soustitres'>('reglages');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || exporting) return;
      if (useRecording.getState().phase !== 'idle') return;
      const mod = e.metaKey || e.ctrlKey;
      const ed = useEditor.getState();
      const pb = usePlayback.getState();
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) ed.redo();
        else ed.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        ed.redo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelection();
        return;
      }
      if (mod && !e.shiftKey && !e.altKey) {
        // Un texte surligné à la souris garde le copier du navigateur
        const textSelected = (window.getSelection()?.toString() ?? '') !== '';
        const key = e.key.toLowerCase();
        if ((key === 'c' || key === 'x') && !textSelected && copySelection()) {
          e.preventDefault();
          if (key === 'x') deleteSelection();
        } else if (key === 'v') {
          e.preventDefault();
          pasteClipboard();
        } else if (key === 'a') {
          e.preventDefault();
          selectAll();
        }
        return;
      }
      if (mod || e.altKey) return;
      // Les boutons gardent leur comportement clavier natif pour Espace et Entrée
      const onButton = e.target instanceof HTMLButtonElement || (e.target instanceof HTMLElement && e.target.getAttribute('role') === 'separator');
      switch (e.key) {
        case ' ':
          if (onButton) return;
          e.preventDefault();
          player.toggle();
          break;
        case 'k':
        case 'K':
          player.pause();
          break;
        case 'l':
        case 'L': {
          const rate = pb.playing && pb.rate > 0 ? Math.min(4, pb.rate * 2) : 1;
          player.pause();
          void player.play({ rate });
          break;
        }
        case 'j':
        case 'J': {
          const rate = pb.playing && pb.rate < 0 ? Math.max(-4, pb.rate * 2) : -1;
          player.pause();
          void player.play({ rate });
          break;
        }
        case 'ArrowLeft':
          if (onButton && e.target instanceof HTMLElement && e.target.getAttribute('role') === 'separator') return;
          e.preventDefault();
          player.step(e.shiftKey ? -30 : -1);
          break;
        case 'ArrowRight':
          if (onButton && e.target instanceof HTMLElement && e.target.getAttribute('role') === 'separator') return;
          e.preventDefault();
          player.step(e.shiftKey ? 30 : 1);
          break;
        case 'Home':
          e.preventDefault();
          player.seek(0);
          break;
        case 'End':
          e.preventDefault();
          player.seek(Number.MAX_SAFE_INTEGER);
          break;
        case 's':
        case 'S':
          e.preventDefault();
          splitAtPlayhead();
          break;
        case 'm':
        case 'M':
          toggleMarker();
          break;
        case 'i':
        case 'I':
          markRange('start');
          break;
        case 'o':
        case 'O':
          markRange('end');
          break;
        case 'Delete':
        case 'Backspace':
          if (e.shiftKey && removeMarkedRange()) {
            e.preventDefault();
          } else if (ed.selection) {
            e.preventDefault();
            deleteSelection();
          }
          break;
        case 'Escape':
          ed.select(null);
          ed.setRange(null);
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [exporting]);

  useEffect(() => {
    return () => {
      player.pause();
    };
  }, []);

  const style = {
    '--left-w': `${leftW}px`,
    '--right-w': `${rightW}px`,
    '--timeline-h': `${timelineH}px`,
  } as CSSProperties;

  const closeSheet = () => {
    setTab(null);
  };

  return (
    <div className="editor" style={style}>
      <TopBar
        onHome={onHome}
        onExport={() => {
          player.pause();
          setExporting(true);
        }}
      />
      <div className="workspace">
        <aside className={`panel${tab === 'medias' ? ' sheet-open' : ''}`} aria-label="Médiathèque">
          <MediaLibrary onClose={closeSheet} />
        </aside>
        <Splitter orientation="vertical" label="Largeur de la médiathèque" value={leftW} min={200} max={420} onChange={setLeftW} />
        <Preview />
        <Splitter orientation="vertical" label="Largeur du panneau de droite" value={rightW} min={260} max={460} invert onChange={setRightW} />
        <aside
          className={`panel${tab === 'textes' || tab === 'soustitres' || tab === 'reglages' ? ' sheet-open' : ''}`}
          aria-label="Propriétés"
        >
          <div className="panel-head">
            <div className="segmented" role="group" aria-label="Panneau" style={{ flex: 1 }}>
              {(
                [
                  ['reglages', 'Réglages'],
                  ['textes', 'Textes'],
                  ['soustitres', 'Sous-titres'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={(tab && tab !== 'medias' ? tab : rightTab) === id}
                  onClick={() => {
                    setRightTab(id);
                    if (tab) setTab(id);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <button type="button" className="btn btn-ghost btn-icon sheet-close" aria-label="Fermer le panneau" onClick={closeSheet}>
              <Icon name="close" />
            </button>
          </div>
          <div className="panel-body">
            {(() => {
              const current = tab && tab !== 'medias' ? tab : rightTab;
              if (current === 'textes') return <TextPanel />;
              if (current === 'soustitres') return <SubtitlesPanel />;
              return <Inspector />;
            })()}
          </div>
        </aside>
      </div>
      <Splitter orientation="horizontal" label="Hauteur de la timeline" value={timelineH} min={170} max={520} invert onChange={setTimelineH} />
      <Timeline />
      <nav className="mobile-tabs" aria-label="Outils">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={tab === t.id}
            onClick={() => {
              setTab(tab === t.id ? null : t.id);
              if (t.id !== 'medias') setRightTab(t.id);
            }}
          >
            <Icon name={t.icon} size={20} />
            {t.label}
          </button>
        ))}
      </nav>
      {exporting ? (
        <ExportDialog
          compat={compat}
          onClose={() => {
            setExporting(false);
          }}
        />
      ) : null}
    </div>
  );
}
