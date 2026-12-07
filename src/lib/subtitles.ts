import { newId } from './ids';
import { formatSrtTime } from './timecode';
import type { Language, SubtitleCue, Word } from './types';

export interface GroupOptions {
  minWords: number;
  maxWords: number;
  maxChars: number;
  /** Un silence plus long force un nouveau groupe (s) */
  pauseGap: number;
}

export const DEFAULT_GROUP: GroupOptions = { minWords: 2, maxWords: 6, maxChars: 30, pauseGap: 0.6 };

const SENTENCE_END = /[.!?;:…]["»”)]?$/;
const COMMA_END = /[,،]$/;

/**
 * Recolle les morceaux de mots renvoyés par Whisper : un morceau qui ne commence pas
 * par une espace (« 'hui » après « aujourd ») continue le mot précédent.
 */
export function mergeWordPieces(pieces: readonly Word[]): Word[] {
  const out: Word[] = [];
  for (const p of pieces) {
    const prev = out[out.length - 1];
    const continues = prev && p.text.length > 0 && !/^\s/.test(p.text) && !/^[«“(]/.test(p.text);
    if (prev && continues) {
      prev.text += p.text;
      prev.end = Math.max(prev.end, p.end);
    } else {
      out.push({ ...p });
    }
  }
  return out.map((w) => ({ ...w, text: w.text.trim() })).filter((w) => w.text.length > 0);
}

/** Nettoie les mots renvoyés par la reconnaissance (espaces, mots vides, horaires incohérents). */
export function cleanWords(words: readonly Word[]): Word[] {
  const out: Word[] = [];
  let last = 0;
  for (const w of words) {
    const text = w.text.trim();
    if (!text) continue;
    const start = Number.isFinite(w.start) ? Math.max(w.start, last) : last;
    const end = Number.isFinite(w.end) ? Math.max(w.end, start + 0.05) : start + 0.3;
    // La ponctuation isolée est collée au mot précédent
    const prev = out[out.length - 1];
    if (/^[.,!?;:…»”)]+$/.test(text) && prev) {
      prev.text += text;
      prev.end = Math.max(prev.end, end);
      continue;
    }
    out.push({ text, start, end });
    last = start;
  }
  return out;
}

/** Découpe une suite de mots en groupes courts lisibles. */
export function groupWords(words: readonly Word[], opts: GroupOptions = DEFAULT_GROUP): Word[][] {
  const groups: Word[][] = [];
  let cur: Word[] = [];
  const chars = (g: Word[]) => g.reduce((n, w) => n + w.text.length, 0) + Math.max(0, g.length - 1);

  for (const w of words) {
    const prev = cur[cur.length - 1];
    if (prev) {
      const gap = w.start - prev.end;
      const full = cur.length >= opts.maxWords;
      const tooLong = cur.length >= opts.minWords && chars(cur) + 1 + w.text.length > opts.maxChars;
      const pause = gap > opts.pauseGap && (cur.length >= opts.minWords || gap > opts.pauseGap * 2.5);
      const sentence = cur.length >= opts.minWords && SENTENCE_END.test(prev.text);
      const comma = cur.length >= Math.max(opts.minWords, 3) && COMMA_END.test(prev.text);
      if (full || tooLong || pause || sentence || comma) {
        groups.push(cur);
        cur = [];
      }
    }
    cur.push(w);
  }
  if (cur.length) groups.push(cur);

  // Un mot isolé en fin de groupe est rattaché au précédent s'il reste de la place.
  for (let i = groups.length - 1; i > 0; i--) {
    const g = groups[i];
    const before = groups[i - 1];
    if (!g || !before || g.length >= opts.minWords) continue;
    const first = g[0];
    const lastBefore = before[before.length - 1];
    if (!first || !lastBefore) continue;
    const close = first.start - lastBefore.end <= opts.pauseGap * 2.5;
    if (!close || SENTENCE_END.test(lastBefore.text)) continue;
    if (before.length + g.length <= opts.maxWords) {
      groups.splice(i - 1, 2, [...before, ...g]);
    } else if (before.length > opts.minWords) {
      // Rééquilibre : le dernier mot du groupe précédent rejoint le mot isolé.
      groups.splice(i - 1, 2, before.slice(0, -1), [lastBefore, ...g]);
    }
  }
  return groups;
}

/** Construit les sous-titres (groupes horodatés) à partir des mots. */
export function buildCues(words: readonly Word[], opts: GroupOptions = DEFAULT_GROUP): SubtitleCue[] {
  const groups = groupWords(cleanWords(words), opts);
  const cues: SubtitleCue[] = groups
    .filter((g) => g.length > 0)
    .map((g) => ({
      id: newId(),
      start: g[0]?.start ?? 0,
      end: g[g.length - 1]?.end ?? 0,
      words: g.map((w) => ({ ...w })),
    }));
  // Prolonge légèrement l'affichage pour éviter le clignotement entre deux groupes proches.
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (!c) continue;
    const next = cues[i + 1];
    const minEnd = c.start + 0.4;
    let end = Math.max(c.end, minEnd);
    if (next) {
      if (next.start - end < 0.3) end = next.start;
      end = Math.min(end, next.start);
    }
    c.end = Math.max(end, c.start + 0.1);
  }
  return cues;
}

export const cueText = (c: SubtitleCue): string => c.words.map((w) => w.text).join(' ');

/**
 * Remplace le texte d'un sous-titre. Les horaires des mots sont répartis
 * proportionnellement à leur longueur entre le début et la fin du sous-titre.
 */
export function retextCue(cue: SubtitleCue, text: string): SubtitleCue {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { ...cue, words: [] };
  const same =
    tokens.length === cue.words.length && tokens.every((t, i) => cue.words[i]?.text.toLowerCase() === t.toLowerCase());
  if (same) return { ...cue, words: cue.words.map((w, i) => ({ ...w, text: tokens[i] ?? w.text })) };
  // Les mots importants conservés restent mis en valeur
  const strong = new Set(cue.words.filter((w) => w.strong).map((w) => w.text.toLowerCase()));
  return {
    ...cue,
    words: distribute(tokens, cue.start, cue.end).map((w) => (strong.has(w.text.toLowerCase()) ? { ...w, strong: true } : w)),
  };
}

/** Change les horaires d'un sous-titre en remettant les mots à l'échelle. */
export function retimeCue(cue: SubtitleCue, start: number, end: number): SubtitleCue {
  const s = Math.max(0, start);
  const e = Math.max(s + 0.1, end);
  const oldLen = cue.end - cue.start;
  const words =
    oldLen > 0
      ? cue.words.map((w) => ({
          ...w,
          start: s + ((w.start - cue.start) / oldLen) * (e - s),
          end: s + ((w.end - cue.start) / oldLen) * (e - s),
        }))
      : distribute(
          cue.words.map((w) => w.text),
          s,
          e,
        );
  return { ...cue, start: s, end: e, words };
}

export function distribute(tokens: readonly string[], start: number, end: number): Word[] {
  const weights = tokens.map((t) => Math.max(1, t.length));
  const total = weights.reduce((a, b) => a + b, 0);
  let t = start;
  return tokens.map((text, i) => {
    const len = ((weights[i] ?? 1) / total) * (end - start);
    const w = { text, start: t, end: t + len };
    t += len;
    return w;
  });
}

/** Index du mot prononcé à l'instant t dans un sous-titre (-1 si aucun). */
export function activeWordIndex(cue: SubtitleCue, t: number): number {
  let idx = -1;
  cue.words.forEach((w, i) => {
    if (t >= w.start) idx = i;
  });
  return idx;
}

export function toSrt(cues: readonly SubtitleCue[]): string {
  return (
    cues
      .filter((c) => c.words.length > 0)
      .map((c, i) => `${i + 1}\n${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}\n${cueText(c)}\n`)
      .join('\n')
  );
}

const FR = new Set(
  'le la les des un une et est que qui dans pour pas sur avec ce cette il elle nous vous je tu de du au aux en ne son sa ses mon ma mes ton ta tes leur dieu seigneur jésus christ parce comme mais où donc car aussi très tout tous être avoir fait'.split(
    ' ',
  ),
);
const EN = new Set(
  'the and is are that who in for not on with this it he she we you i of to a an his her my your their god lord jesus christ because like but where so also very all be have do does was were will would'.split(
    ' ',
  ),
);

/** Détection simple français / anglais à partir du texte transcrit. */
export function detectLanguage(text: string): Language {
  const tokens = text.toLowerCase().normalize('NFC').match(/[a-zàâäçéèêëîïôöûùüÿœæ']+/g) ?? [];
  let fr = 0;
  let en = 0;
  for (const tok of tokens) {
    for (const part of tok.split("'")) {
      if (FR.has(part)) fr++;
      if (EN.has(part)) en++;
    }
    if (/[àâçéèêëîïôûùœ]/.test(tok)) fr += 0.5;
  }
  return en > fr ? 'en' : 'fr';
}

/** Découpe un texte en sous-titres horodatés à partir d'un fichier .srt ou .vtt. */
export function parseSrt(input: string): SubtitleCue[] {
  const time = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;
  const sec = (h: string | undefined, m: string | undefined, s: string | undefined, ms: string | undefined) =>
    Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0) + Number((ms ?? '0').padEnd(3, '0')) / 1000;
  const cues: SubtitleCue[] = [];
  for (const block of input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => time.test(l));
    const m = at >= 0 ? time.exec(lines[at] ?? '') : null;
    if (!m) continue;
    const start = sec(m[1], m[2], m[3], m[4]);
    const end = Math.max(start + 0.1, sec(m[5], m[6], m[7], m[8]));
    const tokens = lines
      .slice(at + 1)
      .join(' ')
      .replace(/<[^>]*>|\{[^}]*\}/g, '')
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length) cues.push({ id: newId(), start, end, words: distribute(tokens, start, end) });
  }
  return cues.sort((a, b) => a.start - b.start);
}

/* ---------- Mots importants ---------- */

const KEY_WORDS = new Set(
  (
    'dieu jésus christ seigneur esprit père fils foi grâce paix amour espérance salut vérité vie parole bible évangile prière prier croix péché pardon miséricorde lumière joie gloire royaume éternel éternelle éternité berger sauveur ressuscité résurrection bénédiction béni bénie sagesse liberté promesse alliance cœur âme force victoire jamais toujours important essentiel ' +
    'god jesus lord spirit father son faith grace peace love hope salvation truth life word gospel prayer pray cross sin forgiveness mercy light joy glory kingdom eternal eternity shepherd savior saviour risen resurrection blessing blessed wisdom freedom promise covenant heart soul strength victory never always important essential'
  ).split(' '),
);
const bare = (t: string) => t.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/^(?:l|d|qu|j|n|s|m|t|c)['’]/, '');

/**
 * Choisit les mots à mettre en valeur : vocabulaire de la foi et mots forts, sinon noms propres
 * et chiffres, sinon le mot le plus long de la phrase. Un seul mot par sous-titre (deux s'il est long).
 */
export function autoEmphasis(cues: readonly SubtitleCue[]): SubtitleCue[] {
  return cues.map((cue, ci) => {
    const prev = cues[ci - 1];
    const prevLast = prev?.words[prev.words.length - 1]?.text ?? '.';
    const scores = cue.words.map((w, i) => {
      const b = bare(w.text);
      if (KEY_WORDS.has(b)) return 10 + b.length / 100;
      if (/\d/.test(b)) return 6;
      const before = i > 0 ? (cue.words[i - 1]?.text ?? '') : prevLast;
      if (/^\p{Lu}\p{Ll}/u.test(w.text) && b.length > 2 && !SENTENCE_END.test(before)) return 5;
      return b.length >= 8 && !FR.has(b) && !EN.has(b) ? 1 + b.length / 100 : 0;
    });
    const max = cue.words.length > 4 ? 2 : 1;
    const ranked = scores.map((s, i) => ({ s, i })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
    // Le deuxième mot n'est retenu que s'il fait partie du vocabulaire fort
    const picked = new Set(ranked.slice(0, max).filter((x, k) => k === 0 || x.s >= 10).map((x) => x.i));
    return { ...cue, words: cue.words.map((w, i) => ({ ...w, strong: picked.has(i) ? true : undefined })) };
  });
}

/* ---------- Traduction ---------- */

export interface SentenceGroup {
  /** Indices des sous-titres couverts */
  from: number;
  to: number;
  text: string;
}

/** Regroupe les sous-titres en phrases : on traduit mieux une phrase entière que trois mots isolés. */
export function sentenceGroups(cues: readonly SubtitleCue[], maxCues = 8): SentenceGroup[] {
  const groups: SentenceGroup[] = [];
  let from = 0;
  cues.forEach((c, i) => {
    const next = cues[i + 1];
    const text = cueText(c);
    if (!next || SENTENCE_END.test(text) || next.start - c.end > 1 || i - from + 1 >= maxCues) {
      groups.push({ from, to: i, text: cues.slice(from, i + 1).map(cueText).join(' ') });
      from = i + 1;
    }
  });
  return groups;
}

/** Répartit une phrase traduite sur ses sous-titres, au prorata de la longueur du texte d'origine. */
export function spreadTranslation(cues: readonly SubtitleCue[], group: SentenceGroup, translated: string): string[] {
  const words = translated.split(/\s+/).filter(Boolean);
  const part = cues.slice(group.from, group.to + 1);
  const lens = part.map((c) => Math.max(1, cueText(c).length));
  const total = lens.reduce((a, b) => a + b, 0);
  const out: string[] = [];
  let used = 0;
  let acc = 0;
  lens.forEach((l, i) => {
    acc += l;
    const end = i === lens.length - 1 ? words.length : Math.round((acc / total) * words.length);
    out.push(words.slice(used, end).join(' '));
    used = Math.max(used, end);
  });
  return out;
}

const FILLERS = new Set(['euh', 'heu', 'hum', 'hmm', 'mmh', 'bah', 'uh', 'um', 'uhm', 'erm', 'hm']);
/** Hésitations repérées dans les sous-titres (« euh », « um »). */
export function fillerRanges(cues: readonly SubtitleCue[]): { start: number; end: number }[] {
  return cues.flatMap((c) => c.words.filter((w) => FILLERS.has(bare(w.text))).map((w) => ({ start: w.start, end: w.end })));
}
