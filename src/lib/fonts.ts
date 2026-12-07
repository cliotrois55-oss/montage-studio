import type { FontId, Project } from './types';

export const FONTS: Record<FontId, { label: string; family: string; weight: number }> = {
  instrument: { label: 'Instrument Sans', family: '"Instrument Sans Variable", "Instrument Sans", system-ui, sans-serif', weight: 700 },
  montserrat: { label: 'Montserrat', family: '"Montserrat Variable", system-ui, sans-serif', weight: 800 },
  playfair: { label: 'Playfair', family: '"Playfair Display Variable", Georgia, serif', weight: 700 },
  lora: { label: 'Lora', family: '"Lora Variable", Georgia, serif', weight: 600 },
  bebas: { label: 'Bebas Neue', family: '"Bebas Neue", Impact, sans-serif', weight: 400 },
  caveat: { label: 'Manuscrite', family: '"Caveat Variable", cursive', weight: 700 },
};

/** Police CSS d'un texte : les polices à graisse unique gardent la leur. */
export function fontCss(id: FontId | undefined, weight: number, size: number): string {
  const f = FONTS[id ?? 'instrument'];
  return `${id === 'bebas' ? f.weight : weight} ${size}px ${f.family}`;
}

export function usedFonts(p: Project | null): FontId[] {
  const ids = new Set<FontId>(['instrument']);
  if (p) {
    if (p.subtitles.font) ids.add(p.subtitles.font);
    for (const t of p.textClips) if (t.font) ids.add(t.font);
  }
  return [...ids];
}
