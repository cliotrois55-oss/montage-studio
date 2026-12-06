import { beforeEach, describe, expect, it } from 'vitest';
import { createProject } from '../../src/lib/project';
import { useEditor } from '../../src/store/editor';

const state = () => useEditor.getState();
const present = () => state().history?.present;

describe('store de l’éditeur', () => {
  beforeEach(() => {
    state().open(createProject('Test'));
  });

  it('chaque action crée une étape annulable', () => {
    state().apply((p) => ({ ...p, name: 'Un' }));
    state().apply((p) => ({ ...p, name: 'Deux' }));
    state().undo();
    expect(present()?.name).toBe('Un');
    state().undo();
    expect(present()?.name).toBe('Test');
    state().redo();
    expect(present()?.name).toBe('Un');
  });

  it('un geste (glisser) ne crée qu’une étape', () => {
    state().beginGesture();
    for (let i = 1; i <= 20; i++) state().apply((p) => ({ ...p, audio: { ...p.audio, voiceVolume: i / 10 } }));
    state().endGesture();
    expect(present()?.audio.voiceVolume).toBe(2);
    state().undo();
    expect(present()?.audio.voiceVolume).toBe(1);
  });

  it('annuler pendant un geste est ignoré, et un geste annulé restaure l’état', () => {
    state().beginGesture();
    state().apply((p) => ({ ...p, name: 'En cours' }));
    state().undo();
    expect(present()?.name).toBe('En cours');
    state().cancelGesture();
    expect(present()?.name).toBe('Test');
    expect(state().history?.past).toHaveLength(0);
  });

  it('oublie la sélection d’un élément qui n’existe plus après annulation', () => {
    state().apply((p) => ({ ...p, textClips: [{ id: 't', text: 'x', style: 'titre', x: 0.5, y: 0.5, start: 0, end: 1 }] }));
    state().select({ kind: 'text', id: 't' });
    state().undo();
    expect(state().selection).toBeNull();
  });

  it('borne le zoom', () => {
    state().setZoom(1e9);
    expect(state().zoom).toBe(400);
    state().setZoom(0);
    expect(state().zoom).toBe(8);
  });
});
