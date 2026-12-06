import { describe, expect, it } from 'vitest';
import {
  activeWordIndex,
  buildCues,
  cleanWords,
  cueText,
  detectLanguage,
  mergeWordPieces,
  groupWords,
  retextCue,
  retimeCue,
  toSrt,
} from '../../src/lib/subtitles';
import type { Word } from '../../src/lib/types';

const words = (text: string, start = 0, step = 0.3, pauseAt: Record<number, number> = {}): Word[] => {
  let t = start;
  return text.split(' ').map((w, i) => {
    t += pauseAt[i] ?? 0;
    const word = { text: w, start: t, end: t + step * 0.9 };
    t += step;
    return word;
  });
};

describe('découpage des sous-titres', () => {
  it('fait des groupes de 2 à 6 mots', () => {
    const g = groupWords(words('un deux trois quatre cinq six sept huit neuf dix onze douze treize'));
    for (const group of g) {
      expect(group.length).toBeGreaterThanOrEqual(2);
      expect(group.length).toBeLessThanOrEqual(6);
    }
    expect(g.flat()).toHaveLength(13);
  });
  it('coupe en fin de phrase', () => {
    const g = groupWords(words('Dieu est amour. Il nous aime tous'));
    expect(g[0]?.map((w) => w.text)).toEqual(['Dieu', 'est', 'amour.']);
  });
  it('coupe sur une pause', () => {
    const g = groupWords(words('lis la Bible chaque matin', 0, 0.3, { 2: 1.2 }));
    expect(g.map((x) => x.length)).toEqual([2, 3]);
  });
  it('limite la longueur en caractères', () => {
    const g = groupWords(words('extraordinairement merveilleusement incompréhensiblement magnifiquement'));
    expect(g.length).toBeGreaterThan(1);
  });
  it('rattache un mot isolé au groupe précédent', () => {
    const g = groupWords(words('un deux trois quatre cinq six sept'), { minWords: 2, maxWords: 6, maxChars: 80, pauseGap: 0.6 });
    expect(g.map((x) => x.length)).toEqual([5, 2]);
  });
  it('gère une liste vide et un seul mot', () => {
    expect(groupWords([])).toEqual([]);
    expect(buildCues([{ text: 'Amen', start: 1, end: 1.2 }])).toHaveLength(1);
  });
  it('nettoie les mots', () => {
    const c = cleanWords([
      { text: ' Bonjour', start: 0, end: 0.4 },
      { text: ',', start: 0.4, end: 0.45 },
      { text: '  ', start: 0.5, end: 0.6 },
      { text: 'toi', start: Number.NaN, end: Number.NaN },
    ]);
    expect(c.map((w) => w.text)).toEqual(['Bonjour,', 'toi']);
    expect(c[1]?.start).toBeGreaterThanOrEqual(0);
  });
  it('construit des sous-titres sans chevauchement', () => {
    const cues = buildCues(words('Au commencement était la Parole, et la Parole était avec Dieu.'));
    expect(cues.length).toBeGreaterThan(1);
    for (let i = 1; i < cues.length; i++) {
      expect(cues[i]?.start).toBeGreaterThanOrEqual(cues[i - 1]?.end ?? 0);
    }
    expect(cues.map(cueText).join(' ')).toBe('Au commencement était la Parole, et la Parole était avec Dieu.');
  });
  it('trouve le mot prononcé', () => {
    const [cue] = buildCues(words('grâce et paix'));
    expect(cue && activeWordIndex(cue, 0)).toBe(0);
    expect(cue && activeWordIndex(cue, 0.35)).toBe(1);
    expect(cue && activeWordIndex(cue, -1)).toBe(-1);
  });
});

describe('édition des sous-titres', () => {
  const [cue] = buildCues(words('grâce et paix'));
  it('garde les horaires si seuls les accents changent', () => {
    if (!cue) throw new Error('cue');
    const r = retextCue(cue, 'Grâce et paix');
    expect(r.words[0]?.start).toBe(cue.words[0]?.start);
    expect(cueText(r)).toBe('Grâce et paix');
  });
  it('répartit les horaires sur un nouveau texte', () => {
    if (!cue) throw new Error('cue');
    const r = retextCue(cue, 'que la grâce soit avec vous');
    expect(r.words).toHaveLength(6);
    expect(r.words[0]?.start).toBeCloseTo(cue.start);
    expect(r.words.at(-1)?.end).toBeCloseTo(cue.end);
    expect(retextCue(cue, '   ').words).toEqual([]);
  });
  it('remet les mots à l’échelle quand on change les horaires', () => {
    if (!cue) throw new Error('cue');
    const r = retimeCue(cue, 10, 12);
    expect(r.start).toBe(10);
    expect(r.words[0]?.start).toBeCloseTo(10);
    expect(r.words.at(-1)?.end).toBeLessThanOrEqual(12 + 1e-9);
    expect(retimeCue(cue, 5, 4).end).toBeCloseTo(5.1);
  });
});

describe('SRT et langue', () => {
  it('produit un SRT valide', () => {
    const cues = buildCues(words('Bonjour à tous. Bienvenue ici'));
    const srt = toSrt(cues);
    expect(srt).toMatch(/^1\n00:00:00,000 --> 00:00:\d\d,\d{3}\nBonjour à tous\.\n/);
    expect(srt).toContain('\n2\n');
  });
  it('détecte le français et l’anglais', () => {
    expect(detectLanguage('Que la grâce de notre Seigneur Jésus soit avec vous')).toBe('fr');
    expect(detectLanguage('The grace of the Lord Jesus be with you all')).toBe('en');
    expect(detectLanguage('')).toBe('fr');
  });
});

describe('morceaux de mots Whisper', () => {
  it('recolle les apostrophes et les suffixes', () => {
    const merged = mergeWordPieces([
      { text: ' Aujourd', start: 0, end: 0.3 },
      { text: "'hui,", start: 0.3, end: 0.5 },
      { text: ' l', start: 0.6, end: 0.7 },
      { text: "'Éternel", start: 0.7, end: 1.1 },
      { text: ' est', start: 1.2, end: 1.3 },
    ]);
    expect(merged.map((w) => w.text)).toEqual(["Aujourd'hui,", "l'Éternel", 'est']);
    expect(merged[0]).toMatchObject({ start: 0, end: 0.5 });
  });
  it('garde un premier morceau sans espace', () => {
    expect(mergeWordPieces([{ text: 'Amen', start: 0, end: 1 }]).map((w) => w.text)).toEqual(['Amen']);
  });
});
