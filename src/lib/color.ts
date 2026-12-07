import type { ColorAdjust, FilterId } from './types';

/** Matrice couleur 3×4 (lignes R, V, B ; colonnes R, V, B, constante), valeurs 0..1. */
export type ColorMatrix = number[];

const IDENTITY: ColorMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** Applique `b` après `a`. */
export function multiply(a: ColorMatrix, b: ColorMatrix): ColorMatrix {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      let v = c === 3 ? (b[r * 4 + 3] ?? 0) : 0;
      for (let k = 0; k < 3; k++) v += (b[r * 4 + k] ?? 0) * (a[k * 4 + c] ?? 0);
      out.push(v);
    }
  }
  return out;
}

const saturate = (s: number): ColorMatrix =>
  [0, 1, 2].flatMap((r) => [...LUMA.map((l, c) => l * (1 - s) + (r === c ? s : 0)), 0]);
const contrast = (c: number): ColorMatrix => [0, 1, 2].flatMap((r) => [0, 1, 2].map((k) => (k === r ? c : 0)).concat(0.5 * (1 - c)));
const gains = (r: number, g: number, b: number, lift = 0): ColorMatrix => [r, 0, 0, lift, 0, g, 0, lift, 0, 0, b, lift];

export function adjustMatrix(a: ColorAdjust): ColorMatrix {
  const bright = 1 + a.brightness * 0.6;
  let m = gains(bright * (1 + a.warmth * 0.18), bright * (1 + a.warmth * 0.02), bright * (1 - a.warmth * 0.2), a.brightness * 0.06);
  m = multiply(m, contrast(1 + a.contrast * (a.contrast > 0 ? 0.8 : 0.6)));
  return multiply(m, saturate(1 + a.saturation));
}

const FILTERS: Record<FilterId, { label: string; matrix: ColorMatrix }> = {
  chaud: { label: 'Chaleureux', matrix: multiply(gains(1.08, 1.01, 0.88), saturate(1.08)) },
  froid: { label: 'Matin', matrix: multiply(gains(0.94, 1.0, 1.1, 0.01), saturate(0.95)) },
  dore: { label: 'Doré', matrix: multiply(multiply(gains(1.12, 1.02, 0.8, 0.015), contrast(0.97)), saturate(1.15)) },
  cinema: { label: 'Cinéma', matrix: multiply(multiply(gains(1.05, 0.99, 0.96), contrast(1.15)), saturate(0.85)) },
  retro: { label: 'Rétro', matrix: multiply(multiply(gains(1.02, 0.97, 0.86, 0.05), contrast(0.88)), saturate(0.8)) },
  pastel: { label: 'Pastel', matrix: multiply(multiply(gains(1.03, 1.0, 1.02, 0.07), contrast(0.82)), saturate(0.85)) },
  noirblanc: { label: 'Noir et blanc', matrix: multiply(saturate(0), contrast(1.12)) },
  sepia: { label: 'Sépia', matrix: multiply(saturate(0), gains(1.08, 0.95, 0.76, 0.02)) },
};

export const filterLabel = (f: FilterId): string => FILTERS[f].label;

/** Matrice complète d'un clip, ou null s'il n'y a rien à changer. */
export function clipMatrix(color: ColorAdjust | undefined, filter: FilterId | undefined): ColorMatrix | null {
  const neutral = !color || Object.values(color).every((v) => v === 0);
  if (neutral && !filter) return null;
  const base = neutral ? IDENTITY : adjustMatrix(color);
  return filter ? multiply(base, FILTERS[filter].matrix) : base;
}

export function applyMatrix(m: ColorMatrix, r: number, g: number, b: number): [number, number, number] {
  const row = (i: number) => Math.min(1, Math.max(0, (m[i] ?? 0) * r + (m[i + 1] ?? 0) * g + (m[i + 2] ?? 0) * b + (m[i + 3] ?? 0)));
  return [row(0), row(4), row(8)];
}
