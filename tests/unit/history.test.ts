import { describe, expect, it } from 'vitest';
import { canRedo, canUndo, commitGesture, createHistory, pushState, redo, replaceState, undo } from '../../src/lib/history';

describe('historique', () => {
  it('annule et rétablit', () => {
    let h = createHistory({ n: 0 });
    h = pushState(h, { n: 1 });
    h = pushState(h, { n: 2 });
    expect(canUndo(h)).toBe(true);
    h = undo(h);
    expect(h.present.n).toBe(1);
    h = undo(h);
    expect(h.present.n).toBe(0);
    expect(canUndo(h)).toBe(false);
    expect(undo(h)).toBe(h);
    h = redo(h);
    h = redo(h);
    expect(h.present.n).toBe(2);
    expect(canRedo(h)).toBe(false);
    expect(redo(h)).toBe(h);
  });
  it('vide le futur après une nouvelle action', () => {
    let h = createHistory(0);
    h = pushState(h, 1);
    h = undo(h);
    h = pushState(h, 5);
    expect(canRedo(h)).toBe(false);
    expect(h.past).toEqual([0]);
  });
  it('ignore un état identique', () => {
    const s = { n: 0 };
    const h = createHistory(s);
    expect(pushState(h, s)).toBe(h);
  });
  it('limite la taille', () => {
    let h = createHistory(0);
    for (let i = 1; i <= 10; i++) h = pushState(h, i, 3);
    expect(h.past).toEqual([7, 8, 9]);
  });
  it('regroupe un geste en une seule étape', () => {
    let h = createHistory({ x: 0 });
    const before = h.present;
    h = replaceState(h, { x: 1 });
    h = replaceState(h, { x: 2 });
    h = replaceState(h, { x: 3 });
    h = commitGesture(h, before);
    expect(h.past).toHaveLength(1);
    expect(undo(h).present).toBe(before);
  });
  it('un geste sans changement ne crée pas d’étape', () => {
    const h = createHistory(1);
    expect(commitGesture(h, h.present)).toBe(h);
  });
});
