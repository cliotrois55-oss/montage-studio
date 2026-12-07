import { player } from '../engine/player';
import { startVoiceFlow } from '../engine/voiceFlow';
import type { ItemRef, Project } from '../lib/types';
import {
  addText,
  canPaste,
  copySelection,
  deleteSelection,
  detachAudio,
  duplicateSelection,
  freezeFrame,
  markBeats,
  markRange,
  pasteClipboard,
  removeMarkedRange,
  removeSilencesWithNotice,
  selectAll,
  splitAtPlayhead,
  toggleMarker,
  updateClip,
  updateVoice,
} from '../store/actions';
import { useEditor } from '../store/editor';
import type { MenuEntry } from './menuStore';

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = mac ? '⌘' : 'Ctrl+';

const common = (): MenuEntry[] => [
  { label: 'Copier', icon: 'copy', shortcut: `${mod}C`, run: () => void copySelection() },
  { label: 'Coller à la tête de lecture', icon: 'paste', shortcut: `${mod}V`, disabled: !canPaste(), run: pasteClipboard },
];
const remove: MenuEntry = { label: 'Supprimer', icon: 'trash', shortcut: 'Suppr', danger: true, run: deleteSelection };
const duplicate: MenuEntry = { label: 'Dupliquer', icon: 'copy', shortcut: `${mod}D`, run: duplicateSelection };

/** Menu d'un clip de la timeline. `t` est l'instant cliqué. */
export function clipMenu(p: Project, ref: ItemRef, t: number): MenuEntry[] {
  if (useEditor.getState().extra.length) return [...common(), duplicate, 'sep', remove];
  const cut: MenuEntry = {
    label: 'Couper ici',
    icon: 'scissors',
    shortcut: 'S',
    run: () => {
      player.seek(t);
      splitAtPlayhead();
    },
  };
  if (ref.kind === 'video' || ref.kind === 'overlay') {
    const clip = (ref.kind === 'video' ? p.videoClips : (p.overlays ?? [])).find((c) => c.id === ref.id);
    const media = p.media.find((m) => m.id === clip?.mediaId);
    const sound: MenuEntry[] = media?.hasAudio
      ? [
          { label: clip?.muted ? 'Remettre le son' : 'Couper le son', icon: clip?.muted ? 'volume' : 'mute', run: () => {
            updateClip(ref, (c) => ({ ...c, muted: !c.muted }));
          } },
          { label: 'Détacher le son', icon: 'wave', disabled: clip?.muted, run: () => {
            detachAudio(ref);
          } },
          ...(ref.kind === 'video' ? [{ label: 'Retirer les silences', icon: 'wave' as const, disabled: clip?.muted, run: () => void removeSilencesWithNotice(ref) }] : []),
        ]
      : [];
    const freeze: MenuEntry[] =
      ref.kind === 'video' && media?.kind === 'video'
        ? [{ label: 'Figer l’image ici', icon: 'snow', run: () => {
            player.seek(t);
            void freezeFrame();
          } }]
        : [];
    return [cut, ...freeze, duplicate, ...common(), ...(sound.length ? (['sep'] as const) : []), ...sound, 'sep', remove];
  }
  if (ref.kind === 'voice') {
    const clip = p.voiceClips.find((c) => c.id === ref.id);
    const other = clip?.track === 'voice' ? 'music' : 'voice';
    return [
      cut,
      duplicate,
      ...common(),
      'sep',
      { label: other === 'music' ? 'Passer sur la piste Musique' : 'Passer sur la piste Voix', icon: 'swap', run: () => {
        updateVoice(ref.id, (c) => ({ ...c, track: other }));
      } },
      clip?.track === 'voice'
        ? { label: 'Retirer les silences', icon: 'wave', run: () => void removeSilencesWithNotice(ref) }
        : { label: 'Repérer le rythme', icon: 'flag', run: () => void markBeats(ref.id) },
      'sep',
      remove,
    ];
  }
  return [...(ref.kind === 'text' ? [cut, duplicate] : []), ...common(), 'sep', remove];
}

/** Menu d'un endroit vide de la timeline. */
export function emptyMenu(t: number): MenuEntry[] {
  const at = (fn: () => void) => () => {
    player.seek(t);
    fn();
  };
  const { range } = useEditor.getState();
  return [
    { label: 'Ajouter un texte ici', icon: 'text', run: at(() => void addText('titre')) },
    { label: 'Enregistrer la voix ici', icon: 'mic', run: at(() => void startVoiceFlow()) },
    { label: 'Coller ici', icon: 'paste', shortcut: `${mod}V`, disabled: !canPaste(), run: at(pasteClipboard) },
    { label: 'Poser ou retirer un repère', icon: 'flag', shortcut: 'M', run: at(() => {
      toggleMarker();
    }) },
    'sep',
    { label: 'Début du passage à retirer', shortcut: 'I', run: at(() => {
      markRange('start');
    }) },
    { label: 'Fin du passage à retirer', shortcut: 'O', run: at(() => {
      markRange('end');
    }) },
    { label: 'Retirer le passage', icon: 'scissors', shortcut: 'Maj+Suppr', disabled: range?.start == null || range.end == null, run: () => void removeMarkedRange() },
    'sep',
    { label: 'Tout sélectionner', shortcut: `${mod}A`, run: selectAll },
  ];
}
