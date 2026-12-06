import { activeWordIndex } from '../lib/subtitles';
import { activeCue, videoClipAt } from '../lib/timeline';
import type { Crop, Project, SubtitleCue, TextClip } from '../lib/types';

/**
 * Composition d'une image du montage. Partagée par l'aperçu et l'export :
 * ce qu'on voit dans l'aperçu est exactement ce qui est exporté.
 */

export const FONT_FAMILY = '"Instrument Sans Variable", "Instrument Sans", system-ui, sans-serif';

export const COLORS = {
  ink: '#1D2230',
  cream: '#F7F3EA',
  gold: '#E2B45E',
};

export type FrameSource = HTMLVideoElement | HTMLCanvasElement | ImageBitmap;

export interface RenderInput {
  project: Project;
  time: number;
  /** Image vidéo pour un clip donné, ou null si pas encore prête */
  source: (clipId: string) => FrameSource | null;
}

function sourceSize(s: FrameSource): { w: number; h: number } {
  if (s instanceof HTMLVideoElement) return { w: s.videoWidth, h: s.videoHeight };
  return { w: s.width, h: s.height };
}

/** Rectangle où dessiner la vidéo pour un recadrage donné. */
export function cropRect(sw: number, sh: number, W: number, H: number, crop: Crop) {
  const cover = Math.max(W / sw, H / sh);
  const s = cover * crop.scale;
  const dw = sw * s;
  const dh = sh * s;
  const cx = W / 2 + crop.x * W;
  const cy = H / 2 + crop.y * H;
  return { x: cx - dw / 2, y: cy - dh / 2, w: dw, h: dh };
}

export function drawFrame(ctx: CanvasRenderingContext2D, W: number, H: number, input: RenderInput): void {
  const { project, time } = input;
  ctx.save();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);

  const placed = videoClipAt(project.videoClips, time);
  if (placed) {
    const src = input.source(placed.clip.id);
    if (src) {
      const { w, h } = sourceSize(src);
      if (w > 0 && h > 0) {
        const r = cropRect(w, h, W, H, placed.clip.crop);
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(src, r.x, r.y, r.w, r.h);
      }
    }
  }

  const unit = Math.min(W, H) / 1080;
  for (const t of project.textClips) {
    if (time >= t.start && time < t.end && t.text.trim()) drawText(ctx, t, W, H, unit);
  }
  if (project.subtitles.visible) {
    const cue = activeCue(project.subtitles.cues, time);
    if (cue && cue.words.length) drawSubtitle(ctx, cue, time, project, W, H, unit);
  }
  ctx.restore();
}

/* ---------- Textes ---------- */

/** Espaces insécables de la typographie française : « mot », mot !, mot ?, mot : */
export function frenchSpacing(text: string): string {
  return text
    .replace(/« +/g, '«\u00A0')
    .replace(/ +([»!?:;])/g, '\u00A0$1');
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of frenchSpacing(text).split('\n')) {
    // On ne coupe que sur les espaces ordinaires (pas les insécables)
    const words = para.split(/[ \t]+/).filter(Boolean);
    let line = '';
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    lines.push(line);
  }
  return lines;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export interface TextBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const TEXT_STYLES = {
  titre: { size: 96, weight: 700, line: 1.08, maxW: 0.86 },
  bandeau: { size: 54, weight: 700, line: 1.15, maxW: 0.8 },
  verset: { size: 54, weight: 500, line: 1.3, maxW: 0.76 },
} as const;

/** Dessine un texte et renvoie sa boîte (utile pour le déplacer dans l'aperçu). */
export function drawText(ctx: CanvasRenderingContext2D, clip: TextClip, W: number, H: number, unit: number, dryRun = false): TextBox {
  const st = TEXT_STYLES[clip.style];
  const size = st.size * unit;
  ctx.save();
  ctx.font = `${st.weight} ${size}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cx = clip.x * W;
  const cy = clip.y * H;
  let box: TextBox;

  if (clip.style === 'verset') {
    // Dernière ligne séparée = référence (« Psaume 23:1 »), en doré et plus petite
    const paras = clip.text.split('\n').map((p) => p.trim()).filter(Boolean);
    const ref = paras.length > 1 ? (paras.pop() ?? '') : '';
    const body = wrapLines(ctx, paras.join('\n'), W * st.maxW);
    const lh = size * st.line;
    const refSize = size * 0.72;
    ctx.font = `700 ${refSize}px ${FONT_FAMILY}`;
    const refLines = ref ? wrapLines(ctx, ref, W * st.maxW) : [];
    const refW = Math.max(0, ...refLines.map((l) => ctx.measureText(l).width));
    ctx.font = `${st.weight} ${size}px ${FONT_FAMILY}`;
    const bodyW = Math.max(1, ...body.map((l) => ctx.measureText(l).width));
    const gap = refLines.length ? size * 0.55 : 0;
    const refLh = refSize * 1.25;
    const textW = Math.max(bodyW, refW);
    const textH = lh * body.length + gap + refLh * refLines.length;
    const pad = 44 * unit;
    box = { x: cx - textW / 2 - pad, y: cy - textH / 2 - pad, w: textW + pad * 2, h: textH + pad * 2 };
    if (!dryRun) {
      ctx.fillStyle = 'rgba(22, 26, 38, 0.76)';
      roundRect(ctx, box.x, box.y, box.w, box.h, 24 * unit);
      ctx.fill();
      ctx.fillStyle = COLORS.gold;
      ctx.fillRect(cx - 28 * unit, box.y + pad * 0.42, 56 * unit, 5 * unit);
      ctx.fillStyle = COLORS.cream;
      const top = cy - textH / 2;
      body.forEach((l, i) => {
        ctx.fillText(l, cx, top + lh * (i + 0.5));
      });
      if (refLines.length) {
        ctx.font = `700 ${refSize}px ${FONT_FAMILY}`;
        ctx.fillStyle = COLORS.gold;
        refLines.forEach((l, i) => {
          ctx.fillText(l, cx, top + lh * body.length + gap + refLh * (i + 0.5));
        });
      }
    }
    ctx.restore();
    return box;
  }

  const lines = wrapLines(ctx, clip.text, W * st.maxW);
  const lh = size * st.line;
  const textW = Math.max(...lines.map((l) => ctx.measureText(l).width), 1);
  const textH = lh * lines.length;

  if (clip.style === 'bandeau') {
    const padX = 34 * unit;
    const padY = 20 * unit;
    box = { x: cx - textW / 2 - padX, y: cy - textH / 2 - padY, w: textW + padX * 2, h: textH + padY * 2 };
    if (!dryRun) {
      ctx.fillStyle = COLORS.gold;
      roundRect(ctx, box.x, box.y, box.w, box.h, 14 * unit);
      ctx.fill();
      ctx.fillStyle = COLORS.ink;
    }
  } else {
    box = { x: cx - textW / 2, y: cy - textH / 2, w: textW, h: textH };
    if (!dryRun) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 24 * unit;
      ctx.shadowOffsetY = 4 * unit;
      ctx.fillStyle = COLORS.cream;
    }
  }

  if (!dryRun) {
    lines.forEach((l, i) => {
      ctx.fillText(l, cx, cy - textH / 2 + lh * (i + 0.5));
    });
  }
  ctx.restore();
  return box;
}

/* ---------- Sous-titres ---------- */

export function drawSubtitle(
  ctx: CanvasRenderingContext2D,
  cue: SubtitleCue,
  time: number,
  project: Project,
  W: number,
  H: number,
  unit: number,
): void {
  const style = project.subtitles.style;
  const size = (style === 'surligne' ? 70 : 58) * unit;
  ctx.save();
  ctx.font = `700 ${size}px ${FONT_FAMILY}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const space = ctx.measureText(' ').width;
  const maxW = W * 0.84;
  const active = activeWordIndex(cue, time);

  // Mise en lignes des mots, équilibrée (pas de mot orphelin sur la 2e ligne)
  type Placed = { text: string; w: number; line: number; x: number };
  const widths = cue.words.map((w) => ctx.measureText(w.text).width);
  const breaks = balancedBreaks(widths, space, maxW);
  const placed: Placed[] = [];
  const lineWidths: number[] = [];
  cue.words.forEach((w, i) => {
    const line = breaks.filter((b) => b <= i).length;
    const lw = lineWidths[line] ?? 0;
    const x = lw > 0 ? lw + space : 0;
    const width = widths[i] ?? 0;
    placed.push({ text: w.text, w: width, line, x });
    lineWidths[line] = x + width;
  });

  const lh = size * 1.28;
  const totalH = lh * lineWidths.length;
  const cy = project.subtitles.y * H;
  const top = cy - totalH / 2;
  const lineX = (line: number) => W / 2 - (lineWidths[line] ?? 0) / 2;

  if (style === 'classique') {
    const pad = 22 * unit;
    const maxLine = Math.max(...lineWidths);
    ctx.fillStyle = 'rgba(10, 12, 18, 0.66)';
    roundRect(ctx, W / 2 - maxLine / 2 - pad, top - pad * 0.6, maxLine + pad * 2, totalH + pad * 1.2, 16 * unit);
    ctx.fill();
  }

  placed.forEach((p, i) => {
    const x = lineX(p.line) + p.x;
    const y = top + lh * (p.line + 0.5);
    const isActive = i === active;
    if (style === 'surligne') {
      if (isActive) {
        const padX = 12 * unit;
        const padY = 6 * unit;
        ctx.fillStyle = COLORS.gold;
        roundRect(ctx, x - padX, y - size / 2 - padY, p.w + padX * 2, size + padY * 2, 12 * unit);
        ctx.fill();
        ctx.fillStyle = COLORS.ink;
        ctx.fillText(p.text, x, y);
      } else {
        ctx.lineJoin = 'round';
        ctx.lineWidth = 10 * unit;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.strokeText(p.text, x, y);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(p.text, x, y);
      }
    } else {
      ctx.fillStyle = isActive ? COLORS.gold : '#FFFFFF';
      ctx.fillText(p.text, x, y);
    }
  });
  ctx.restore();
}

/**
 * Indices de début de ligne (hors la première) pour des mots de largeurs données.
 * Une ligne si tout tient ; sinon deux lignes les plus égales possible ; sinon remplissage glouton.
 */
export function balancedBreaks(widths: readonly number[], space: number, maxW: number): number[] {
  const span = (a: number, b: number) => widths.slice(a, b).reduce((n, w) => n + w, 0) + space * Math.max(0, b - a - 1);
  const n = widths.length;
  if (n <= 1 || span(0, n) <= maxW) return [];
  let best = -1;
  let bestMax = Infinity;
  for (let k = 1; k < n; k++) {
    const m = Math.max(span(0, k), span(k, n));
    if (m <= maxW && m < bestMax) {
      bestMax = m;
      best = k;
    }
  }
  if (best > 0) return [best];
  const out: number[] = [];
  let start = 0;
  for (let i = 1; i < n; i++) {
    if (span(start, i + 1) > maxW) {
      out.push(i);
      start = i;
    }
  }
  return out;
}

/** Attend que la police soit prête avant de dessiner du texte sur le canvas. */
export async function ensureFonts(): Promise<void> {
  try {
    await Promise.all([
      document.fonts.load(`700 40px ${FONT_FAMILY}`),
      document.fonts.load(`500 40px ${FONT_FAMILY}`),
    ]);
  } catch {
    // on dessinera avec la police de repli
  }
}
