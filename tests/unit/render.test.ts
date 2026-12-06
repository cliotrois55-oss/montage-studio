import { describe, expect, it } from 'vitest';
import { balancedBreaks, cropRect, frenchSpacing } from '../../src/engine/render';

describe('composition', () => {
  it('applique les espaces insécables françaises', () => {
    expect(frenchSpacing('« Amen » ! Vraiment ?')).toBe('« Amen » ! Vraiment ?');
  });
  it('remplit le cadre vertical avec une vidéo horizontale', () => {
    const r = cropRect(1920, 1080, 1080, 1920, { scale: 1, x: 0, y: 0 });
    expect(r.h).toBeCloseTo(1920);
    expect(r.w).toBeCloseTo(3413.33, 1);
    expect(r.x + r.w / 2).toBeCloseTo(540);
  });
  it('déplace et zoome le cadrage', () => {
    const r = cropRect(1080, 1920, 1080, 1920, { scale: 2, x: 0.1, y: -0.1 });
    expect(r.w).toBe(2160);
    expect(r.x + r.w / 2).toBeCloseTo(540 + 108);
    expect(r.y + r.h / 2).toBeCloseTo(960 - 192);
  });
});

describe('lignes de sous-titres', () => {
  it('garde une seule ligne si tout tient', () => {
    expect(balancedBreaks([10, 10, 10], 2, 100)).toEqual([]);
  });
  it('équilibre deux lignes', () => {
    // 6 mots de 30 px : une ligne fait 205 px > 120, on coupe au milieu
    expect(balancedBreaks([30, 30, 30, 30, 30, 30], 5, 120)).toEqual([3]);
  });
  it('se replie sur plusieurs lignes si nécessaire', () => {
    expect(balancedBreaks([90, 90, 90], 5, 100)).toEqual([1, 2]);
  });
});
