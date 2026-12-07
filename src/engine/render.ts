import { clipMatrix } from '../lib/color';
import { fontCss, FONTS, usedFonts } from '../lib/fonts';
import { cropAt, sceneAt, shakeOffset, STAB_MARGIN, type Layer } from '../lib/scene';
import { activeWordIndex } from '../lib/subtitles';
import { activeCue, clamp } from '../lib/timeline';
import type { Crop, MediaAsset, Project, SubtitleCue, TextClip, TransitionType, VideoClip } from '../lib/types';
import { grade } from './grade';
import { cachedImage } from './imageCache';

/**
 * Composition d'une image du montage. Partagée par l'aperçu et l'export :
 * ce qu'on voit dans l'aperçu est exactement ce qui est exporté.
 */

export const FONT_FAMILY = FONTS.instrument.family;

export const COLORS = {
  ink: '#1D2230',
  cream: '#F7F3EA',
  gold: '#E2B45E',
};

export type FrameSource = HTMLVideoElement | HTMLCanvasElement | HTMLImageElement | ImageBitmap;

export interface RenderInput {
  project: Project;
  time: number;
  /** Image pour un clip donné, ou null si pas encore prête */
  source: (clipId: string) => FrameSource | null;
}

function sourceSize(s: FrameSource): { w: number; h: number } {
  if (s instanceof HTMLVideoElement) return { w: s.videoWidth, h: s.videoHeight };
  if (s instanceof HTMLImageElement) return { w: s.naturalWidth, h: s.naturalHeight };
  return { w: s.width, h: s.height };
}

/** Couleur de texte lisible sur un fond donné. */
export function inkOn(hexColor: string): string {
  const n = parseInt(hexColor.slice(1), 16);
  const l = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return l > 140 ? COLORS.ink : '#FFFFFF';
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

/** Zoom qui montre l'image entière (au lieu de remplir le cadre). */
export function containScale(sw: number, sh: number, W: number, H: number): number {
  return Math.min(W / sw, H / sh) / Math.max(W / sw, H / sh);
}

/** Taille affichée d'un média, rotation comprise. */
export function orientedSize(m: { width: number; height: number }, clip: VideoClip): { w: number; h: number } {
  return clip.rotate === 90 || clip.rotate === 270 ? { w: m.height, h: m.width } : { w: m.width, h: m.height };
}

/** Rectangle d'une incrustation : crop.scale est sa largeur en fraction du cadre. */
export function overlayRect(sw: number, sh: number, W: number, H: number, crop: Crop) {
  const w = W * crop.scale;
  const h = (w * sh) / Math.max(1, sw);
  return { x: W / 2 + crop.x * W - w / 2, y: H / 2 + crop.y * H - h / 2, w, h };
}

let tiny: HTMLCanvasElement | null = null;

/** Fond flou : l'image est réduite à quelques pixels puis agrandie (marche aussi sur Safari). */
function drawBlurred(ctx: CanvasRenderingContext2D, src: FrameSource, w: number, h: number, W: number, H: number): void {
  tiny ??= document.createElement('canvas');
  const tw = 36;
  const th = Math.max(8, Math.round((tw * H) / W));
  tiny.width = tw;
  tiny.height = th;
  const t = tiny.getContext('2d');
  if (!t) return;
  t.imageSmoothingQuality = 'high';
  const r = cropRect(w, h, tw, th, { scale: 1.1, x: 0, y: 0 });
  t.drawImage(src, r.x, r.y, r.w, r.h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(tiny, 0, 0, W, H);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.fillRect(0, 0, W, H);
}

function drawLayer(ctx: CanvasRenderingContext2D, W: number, H: number, layer: Layer, input: RenderInput, overlay: boolean, media: MediaAsset | undefined): void {
  const { clip } = layer;
  const bg = input.project.background;
  if (!overlay) {
    ctx.fillStyle = bg === 'blanc' ? '#FFF' : '#000';
    ctx.fillRect(0, 0, W, H);
  }
  let src = input.source(clip.id);
  if (!src) return;
  const size = sourceSize(src);
  if (size.w <= 0 || size.h <= 0) return;
  const { w, h } = size;
  const matrix = clipMatrix(clip.color, clip.filter);
  if (matrix) src = grade(src, w, h, matrix, Math.max(W, H));
  const turned = clip.rotate === 90 || clip.rotate === 270;
  const ow = turned ? h : w;
  const oh = turned ? w : h;
  let crop = cropAt(clip, layer.src);
  const stab = clip.stabilize && media?.shake ? shakeOffset(media.shake, layer.src) : null;
  if (stab) crop = { ...crop, scale: crop.scale * (1 + 2 * STAB_MARGIN) };
  const r = overlay ? overlayRect(ow, oh, W, H, crop) : cropRect(ow, oh, W, H, crop);
  if (!overlay && bg === 'flou' && (r.x > 0.5 || r.y > 0.5 || r.x + r.w < W - 0.5 || r.y + r.h < H - 0.5)) drawBlurred(ctx, src, w, h, W, H);
  ctx.save();
  if (clip.opacity !== undefined) ctx.globalAlpha *= clip.opacity;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
  if (clip.flip) ctx.scale(-1, 1);
  if (clip.rotate) ctx.rotate((clip.rotate * Math.PI) / 180);
  const dw = turned ? r.h : r.w;
  const dh = turned ? r.w : r.h;
  if (stab) ctx.translate(stab.x * dw, stab.y * dh);
  ctx.drawImage(src, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
}

const smooth = (p: number) => p * p * (3 - 2 * p);

function drawTransition(ctx: CanvasRenderingContext2D, W: number, H: number, type: TransitionType, p: number, out: () => void, incoming: () => void): void {
  const e = smooth(p);
  const part = (fn: () => void, setup: () => void) => {
    ctx.save();
    setup();
    fn();
    ctx.restore();
  };
  const framed = (x: number, y: number) => () => {
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();
  };
  const scaled = (k: number, alpha: number) => () => {
    ctx.globalAlpha = alpha;
    ctx.translate(W / 2, H / 2);
    ctx.scale(k, k);
    ctx.translate(-W / 2, -H / 2);
  };
  switch (type) {
    case 'fondu':
      out();
      part(incoming, () => {
        ctx.globalAlpha = p;
      });
      return;
    case 'noir':
    case 'blanc':
      if (p < 0.5) out();
      else incoming();
      ctx.save();
      ctx.globalAlpha = 1 - Math.abs(p - 0.5) * 2;
      ctx.fillStyle = type === 'noir' ? '#000' : '#FFF';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
      return;
    case 'glisse':
      part(out, framed(-e * W, 0));
      part(incoming, framed((1 - e) * W, 0));
      return;
    case 'glisse-haut':
      part(out, framed(0, -e * H));
      part(incoming, framed(0, (1 - e) * H));
      return;
    case 'zoom':
      part(out, scaled(1 + e * 0.7, 1));
      part(incoming, scaled(1.35 - 0.35 * e, smooth(clamp((p - 0.25) * 2, 0, 1))));
      return;
    case 'volet':
      out();
      part(incoming, () => {
        ctx.beginPath();
        ctx.rect(0, 0, W * e, H);
        ctx.clip();
      });
  }
}

function drawWatermark(ctx: CanvasRenderingContext2D, project: Project, W: number, H: number, unit: number): void {
  const wm = project.watermark;
  if (!wm) return;
  const logo = wm.mediaId ? cachedImage(wm.mediaId) : null;
  const text = wm.text.trim();
  if (!logo && !text) return;
  ctx.save();
  ctx.globalAlpha = wm.opacity;
  ctx.font = fontCss('instrument', 600, 34 * unit);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const textW = text ? ctx.measureText(text).width : 0;
  const logoH = logo ? (text ? 64 : 110) * unit : 0;
  const logoW = logo ? (logoH * logo.naturalWidth) / Math.max(1, logo.naturalHeight) : 0;
  const gap = logo && text ? 14 * unit : 0;
  const total = logoW + gap + textW;
  const h = Math.max(logoH, 40 * unit);
  const m = 44 * unit;
  const x = wm.corner === 'bas' ? (W - total) / 2 : wm.corner.endsWith('gauche') ? m : W - m - total;
  const y = wm.corner.startsWith('haut') ? m + h / 2 : H - m - h / 2;
  if (logo) ctx.drawImage(logo, x, y - logoH / 2, logoW, logoH);
  if (text) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
    ctx.shadowBlur = 10 * unit;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(text, x + logoW + gap, y);
  }
  ctx.restore();
}

export function drawFrame(ctx: CanvasRenderingContext2D, W: number, H: number, input: RenderInput): void {
  const { project, time } = input;
  const media = new Map(project.media.map((m) => [m.id, m]));
  const scene = sceneAt(project, time);
  ctx.save();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  const { main, incoming, transition } = scene;
  const layer = (l: Layer, overlay = false) => {
    drawLayer(ctx, W, H, l, input, overlay, media.get(l.clip.mediaId));
  };
  if (main && incoming && transition) {
    drawTransition(ctx, W, H, transition.type, transition.progress, () => {
      layer(main);
    }, () => {
      layer(incoming);
    });
  } else if (main) {
    layer(main);
  }
  for (const o of scene.overlays) layer(o, true);

  const unit = Math.min(W, H) / 1080;
  for (const t of project.textClips) {
    if (time >= t.start && time < t.end && t.text.trim()) drawAnimatedText(ctx, t, time, W, H, unit);
  }
  if (project.subtitles.visible) {
    const cue = activeCue(project.subtitles.cues, time);
    if (cue && cue.words.length) drawSubtitle(ctx, cue, time, project, W, H, unit);
  }
  drawWatermark(ctx, project, W, H, unit);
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
  simple: { size: 60, weight: 600, line: 1.22, maxW: 0.84 },
  contour: { size: 92, weight: 800, line: 1.1, maxW: 0.88 },
  emoji: { size: 190, weight: 400, line: 1.15, maxW: 0.95 },
} as const;

/** Texte avec son animation d'entrée, et un léger fondu de sortie. */
function drawAnimatedText(ctx: CanvasRenderingContext2D, clip: TextClip, time: number, W: number, H: number, unit: number): void {
  if (!clip.anim) {
    drawText(ctx, clip, W, H, unit);
    return;
  }
  const len = clip.end - clip.start;
  const p = clamp((time - clip.start) / Math.min(0.5, len / 2), 0, 1);
  const out = clamp((clip.end - time) / Math.min(0.25, len / 3), 0, 1);
  const e = 1 - (1 - p) ** 3;
  const reveal = clamp((time - clip.start) / Math.min(len * 0.6, 0.06 * clip.text.length + 0.2), 0, 1);
  ctx.save();
  const typed = clip.anim === 'machine' || clip.anim === 'mots';
  ctx.globalAlpha = out * (typed ? 1 : e);
  if (clip.anim === 'monter') ctx.translate(0, (1 - e) * 70 * unit);
  if (clip.anim === 'glisse') ctx.translate((e - 1) * W * 0.35, 0);
  if (clip.anim === 'pop') {
    // Léger rebond
    const k = p < 1 ? 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2 : 1;
    ctx.translate(clip.x * W, clip.y * H);
    ctx.scale(Math.max(0.01, k), Math.max(0.01, k));
    ctx.translate(-clip.x * W, -clip.y * H);
  }
  drawText(ctx, clip, W, H, unit, false, typed ? { by: clip.anim === 'mots' ? 'word' : 'char', p: reveal } : undefined);
  ctx.restore();
}

/** Partie déjà apparue de chaque ligne (machine à écrire, mot par mot). */
export function revealLines(lines: readonly string[], by: 'char' | 'word', p: number): string[] {
  if (p >= 1) return [...lines];
  const units = lines.map((l) => (by === 'char' ? Array.from(new Intl.Segmenter('fr').segment(l), (g) => g.segment) : l.split(/(?<= )/)));
  let left = Math.ceil(units.reduce((n, u) => n + u.length, 0) * p);
  return units.map((u) => {
    const take = Math.min(u.length, left);
    left -= take;
    return u.slice(0, take).join('');
  });
}

/** Dessine un texte et renvoie sa boîte (utile pour le déplacer dans l'aperçu). */
export function drawText(ctx: CanvasRenderingContext2D, clip: TextClip, W: number, H: number, unit: number, dryRun = false, reveal?: { by: 'char' | 'word'; p: number }): TextBox {
  const st = TEXT_STYLES[clip.style];
  const size = st.size * unit * (clip.size ?? 1);
  const accent = clip.accent ?? COLORS.gold;
  const font = (weight: number, px: number) => fontCss(clip.style === 'emoji' ? undefined : clip.font, weight, px);
  /** Dessine des lignes centrées ; celles en cours d'apparition gardent leur place. */
  const paint = (full: readonly string[], y: (i: number) => number, stroke = false) => {
    const shown = reveal ? revealLines(full, reveal.by, reveal.p) : full;
    ctx.textAlign = 'left';
    full.forEach((l, i) => {
      const x = clip.x * W - ctx.measureText(l).width / 2;
      if (stroke) ctx.strokeText(shown[i] ?? '', x, y(i));
      ctx.fillText(shown[i] ?? '', x, y(i));
    });
  };
  ctx.save();
  ctx.font = font(st.weight, size);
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
    ctx.font = font(700, refSize);
    const refLines = ref ? wrapLines(ctx, ref, W * st.maxW) : [];
    const refW = Math.max(0, ...refLines.map((l) => ctx.measureText(l).width));
    ctx.font = font(st.weight, size);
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
      ctx.fillStyle = accent;
      ctx.fillRect(cx - 28 * unit, box.y + pad * 0.42, 56 * unit, 5 * unit);
      ctx.fillStyle = clip.color ?? COLORS.cream;
      const top = cy - textH / 2;
      paint(body, (i) => top + lh * (i + 0.5));
      if (refLines.length) {
        ctx.font = font(700, refSize);
        ctx.fillStyle = accent;
        paint(refLines, (i) => top + lh * body.length + gap + refLh * (i + 0.5));
      }
    }
    ctx.restore();
    return box;
  }

  const lines = wrapLines(ctx, clip.style === 'contour' ? clip.text.toLocaleUpperCase('fr') : clip.text, W * st.maxW);
  const lh = size * st.line;
  const textW = Math.max(...lines.map((l) => ctx.measureText(l).width), 1);
  const textH = lh * lines.length;

  if (clip.style === 'bandeau') {
    const padX = 34 * unit;
    const padY = 20 * unit;
    box = { x: cx - textW / 2 - padX, y: cy - textH / 2 - padY, w: textW + padX * 2, h: textH + padY * 2 };
    if (!dryRun) {
      ctx.fillStyle = accent;
      roundRect(ctx, box.x, box.y, box.w, box.h, 14 * unit);
      ctx.fill();
      ctx.fillStyle = clip.color ?? inkOn(accent);
    }
  } else {
    box = { x: cx - textW / 2, y: cy - textH / 2, w: textW, h: textH };
    if (!dryRun) {
      if (clip.style === 'contour') {
        ctx.lineJoin = 'round';
        ctx.lineWidth = size * 0.16;
        ctx.strokeStyle = '#000000';
      } else {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 24 * unit;
        ctx.shadowOffsetY = 4 * unit;
      }
      ctx.fillStyle = clip.color ?? COLORS.cream;
    }
  }

  if (!dryRun) {
    paint(lines, (i) => cy - textH / 2 + lh * (i + 0.5), clip.style === 'contour');
  }
  ctx.restore();
  return box;
}

/* ---------- Sous-titres ---------- */

const SUB_SIZE: Record<Project['subtitles']['style'], number> = { surligne: 70, classique: 58, karaoke: 72, impact: 84, minimal: 56, bulle: 60 };

export function drawSubtitle(
  ctx: CanvasRenderingContext2D,
  cue: SubtitleCue,
  time: number,
  project: Project,
  W: number,
  H: number,
  unit: number,
): void {
  const subs = project.subtitles;
  const { style } = subs;
  const show = subs.show ?? 'original';
  const translation = show === 'original' ? '' : (cue.translation ?? '').trim();
  const cy = subs.y * H;
  const color = subs.color ?? '#FFFFFF';
  const accent = subs.accent ?? COLORS.gold;
  const size = SUB_SIZE[style] * unit * (subs.size ?? 1);
  ctx.save();

  // Animation d'apparition du sous-titre
  if (subs.anim) {
    const p = clamp((time - cue.start) / 0.18, 0, 1);
    const e = 1 - (1 - p) ** 3;
    if (subs.anim !== 'mots' && subs.anim !== 'machine') ctx.globalAlpha = e;
    if (subs.anim === 'monter') ctx.translate(0, (1 - e) * 36 * unit);
    if (subs.anim === 'glisse') ctx.translate((e - 1) * 90 * unit, 0);
    if (subs.anim === 'pop') {
      ctx.translate(W / 2, cy);
      ctx.scale(0.8 + 0.2 * e, 0.8 + 0.2 * e);
      ctx.translate(-W / 2, -cy);
    }
  }
  if (show === 'translation' && translation) {
    drawPlainSubtitle(ctx, translation, W, cy, size * 0.9, subs, unit, 0.5);
    ctx.restore();
    return;
  }

  const weight = style === 'impact' ? 800 : style === 'minimal' ? 600 : 700;
  const base = fontCss(subs.font, weight, size);
  const big = fontCss(subs.font, Math.max(weight, 800), size * 1.14);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = base;
  const space = ctx.measureText(' ').width * (style === 'bulle' ? 1.5 : 1);
  const maxW = W * 0.84;
  const active = activeWordIndex(cue, time);

  // Mise en lignes des mots, équilibrée (pas de mot orphelin sur la 2e ligne)
  type Placed = { text: string; w: number; line: number; x: number; strong: boolean };
  const texts = cue.words.map((w) => (style === 'impact' ? w.text.toLocaleUpperCase('fr') : w.text));
  const widths = cue.words.map((w, i) => {
    ctx.font = w.strong ? big : base;
    return ctx.measureText(texts[i] ?? '').width;
  });
  const breaks = balancedBreaks(widths, space, maxW);
  const placed: Placed[] = [];
  const lineWidths: number[] = [];
  cue.words.forEach((w, i) => {
    const line = breaks.filter((b) => b <= i).length;
    const lw = lineWidths[line] ?? 0;
    const x = lw > 0 ? lw + space : 0;
    const width = widths[i] ?? 0;
    placed.push({ text: texts[i] ?? '', w: width, line, x, strong: w.strong === true });
    lineWidths[line] = x + width;
  });

  const lh = size * (style === 'bulle' ? 1.5 : 1.28);
  const totalH = lh * lineWidths.length;
  const top = cy - totalH / 2;
  const lineX = (line: number) => W / 2 - (lineWidths[line] ?? 0) / 2;

  if (style === 'classique') {
    const pad = 22 * unit;
    const maxLine = Math.max(...lineWidths);
    ctx.fillStyle = 'rgba(10, 12, 18, 0.66)';
    roundRect(ctx, W / 2 - maxLine / 2 - pad, top - pad * 0.6, maxLine + pad * 2, totalH + pad * 1.2, 16 * unit);
    ctx.fill();
  }

  const outlined = (p: Placed, x: number, y: number, fill: string, width: number) => {
    ctx.lineJoin = 'round';
    ctx.lineWidth = width;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.strokeText(p.text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(p.text, x, y);
  };
  const pill = (p: Placed, x: number, y: number, fill: string) => {
    const padX = 12 * unit;
    const padY = 6 * unit;
    ctx.fillStyle = fill;
    roundRect(ctx, x - padX, y - size / 2 - padY, p.w + padX * 2, size + padY * 2, 12 * unit);
    ctx.fill();
    ctx.fillStyle = inkOn(fill);
    ctx.fillText(p.text, x, y);
  };

  placed.forEach((p, i) => {
    // Mot par mot : les mots à venir ne sont pas encore affichés
    if ((subs.anim === 'mots' || subs.anim === 'machine') && i > active) return;
    const x = lineX(p.line) + p.x;
    const y = top + lh * (p.line + 0.5);
    const isActive = i === active;
    const spoken = i <= active;
    ctx.font = p.strong ? big : base;
    switch (style) {
      case 'surligne':
        if (isActive) pill(p, x, y, accent);
        else outlined(p, x, y, p.strong ? accent : color, 10 * unit);
        break;
      case 'bulle':
        pill(p, x, y, p.strong || isActive ? accent : color);
        break;
      case 'karaoke':
        outlined(p, x, y, spoken || p.strong ? accent : color, 10 * unit);
        break;
      case 'impact':
        outlined(p, x, y, p.strong || isActive ? accent : color, 18 * unit);
        break;
      case 'minimal':
        ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
        ctx.shadowBlur = 14 * unit;
        ctx.fillStyle = p.strong ? accent : color;
        ctx.fillText(p.text, x, y);
        break;
      case 'classique':
        ctx.fillStyle = isActive || p.strong ? accent : color;
        ctx.fillText(p.text, x, y);
        break;
    }
  });
  if (show === 'both' && translation) {
    drawPlainSubtitle(ctx, translation, W, top + totalH + 20 * unit, size * 0.62, subs, unit, 0);
  }
  ctx.restore();
}

/** Ligne de traduction, sans mise en valeur mot à mot. `anchor` : 0 = y est le haut, 0,5 = le centre. */
function drawPlainSubtitle(
  ctx: CanvasRenderingContext2D,
  text: string,
  W: number,
  y: number,
  size: number,
  subs: Project['subtitles'],
  unit: number,
  anchor: number,
): void {
  ctx.save();
  ctx.shadowColor = 'transparent';
  ctx.font = fontCss(subs.font, 600, size);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = wrapLines(ctx, text, W * 0.84);
  const lh = size * 1.3;
  const top = y - lh * lines.length * anchor;
  if (subs.style === 'classique') {
    const pad = 16 * unit;
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width));
    ctx.fillStyle = 'rgba(10, 12, 18, 0.66)';
    roundRect(ctx, W / 2 - w / 2 - pad, top - pad * 0.4, w + pad * 2, lh * lines.length + pad * 0.8, 12 * unit);
    ctx.fill();
  }
  lines.forEach((l, i) => {
    const ly = top + lh * (i + 0.5);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 8 * unit;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.strokeText(l, W / 2, ly);
    ctx.fillStyle = '#F2EDE2';
    ctx.fillText(l, W / 2, ly);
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

/** Attend que les polices du montage soient prêtes avant de dessiner du texte sur le canvas. */
export async function ensureFonts(project: Project | null = null): Promise<void> {
  try {
    await Promise.all(
      usedFonts(project).flatMap((id) => [500, 600, 700, 800].map((w) => document.fonts.load(fontCss(id, w, 40), 'Éàaz'))),
    );
  } catch {
    // on dessinera avec la police de repli
  }
}
