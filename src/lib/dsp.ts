import type { Range } from './cuts';

/** Traitements du son en JavaScript pur : identiques sur tous les navigateurs, et testables. */

const db = (v: number) => 20 * Math.log10(Math.max(1e-9, v));
const lin = (d: number) => 10 ** (d / 20);

function percentile(values: readonly number[], p: number): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * s.length)))] ?? 0;
}

/** Niveau RMS en dB par fenêtres. */
function levels(data: Float32Array, win: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + win <= data.length; i += win) {
    let sum = 0;
    for (let j = i; j < i + win; j++) sum += (data[j] ?? 0) ** 2;
    out.push(db(Math.sqrt(sum / win)));
  }
  return out;
}

/* ---------- Silences ---------- */

export interface SilenceOptions {
  /** Durée minimale d'un silence (s) */
  min: number;
  /** Marge gardée autour de la parole (s) */
  pad: number;
}

/** Repère les silences d'un son, avec un seuil adapté au bruit de fond. */
export function findSilences(data: Float32Array, rate: number, opts: SilenceOptions = { min: 0.5, pad: 0.12 }): Range[] {
  const win = Math.round(rate * 0.02);
  const lv = levels(data, win);
  if (lv.length < 5) return [];
  const floor = percentile(lv, 0.1);
  const speech = percentile(lv, 0.9);
  if (speech < -60) return [];
  // Son continu (musique, vent) : rien à retirer
  if (speech - floor < 10) return [];
  const threshold = Math.max(-58, Math.min(speech - 18, floor + (speech - floor) * 0.4));
  const out: Range[] = [];
  let from = -1;
  const total = data.length / rate;
  const close = (to: number) => {
    const start = from * 0.02;
    const end = to * 0.02;
    if (end - start >= opts.min) {
      const a = start <= 0.001 ? 0 : start + opts.pad;
      const b = to >= lv.length ? total : end - opts.pad;
      if (b - a > 0.1) out.push({ start: a, end: b });
    }
    from = -1;
  };
  lv.forEach((v, i) => {
    // Un claquement isolé de 20 ms ne casse pas un silence
    const loud = v > threshold && ((lv[i - 1] ?? -99) > threshold || (lv[i + 1] ?? -99) > threshold);
    if (!loud && from < 0) from = i;
    if (loud && from >= 0) close(i);
  });
  if (from >= 0) close(lv.length);
  return out;
}

/* ---------- Niveau sonore ---------- */

const TARGET_DB = -19;

/** Gain qui ramène un son au niveau de référence, en ignorant les silences. */
export function loudnessGain(data: Float32Array, rate: number): number {
  const lv = levels(data, Math.round(rate * 0.05)).filter((v) => v > -60);
  if (!lv.length) return 1;
  const top = percentile(lv, 0.95);
  const active = lv.filter((v) => v > top - 20);
  const mean = 10 * Math.log10(active.reduce((a, v) => a + 10 ** (v / 10), 0) / active.length);
  return lin(Math.max(-15, Math.min(15, TARGET_DB - mean)));
}

/* ---------- FFT ---------- */

function fft(re: Float32Array, im: Float32Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const r = re[i] ?? 0;
      re[i] = re[j] ?? 0;
      re[j] = r;
      const m = im[i] ?? 0;
      im[i] = im[j] ?? 0;
      im[j] = m;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = i; k < i + half; k++) {
        const br = re[k + half] ?? 0;
        const bi = im[k + half] ?? 0;
        const tr = br * cr - bi * ci;
        const ti = br * ci + bi * cr;
        const ar = re[k] ?? 0;
        const ai = im[k] ?? 0;
        re[k + half] = ar - tr;
        im[k + half] = ai - ti;
        re[k] = ar + tr;
        im[k] = ai + ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] = (re[i] ?? 0) / n;
      im[i] = (im[i] ?? 0) / n;
    }
  }
}

/* ---------- Voix studio ---------- */

const pause = () => new Promise<void>((r) => setTimeout(r, 0));

/** Réduction du bruit de fond constant (souffle, ventilation) par soustraction spectrale. */
export async function denoise(data: Float32Array, rate: number): Promise<Float32Array> {
  const N = rate > 30000 ? 2048 : 1024;
  const hop = N / 4;
  const bins = N / 2 + 1;
  const frames = Math.floor((data.length - N) / hop) + 1;
  if (frames < 12) return data.slice();
  const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const load = (f: number) => {
    for (let i = 0; i < N; i++) re[i] = (data[f * hop + i] ?? 0) * (win[i] ?? 0);
    im.fill(0);
    fft(re, im, false);
  };
  // Profil du bruit : moyenne des trames les plus calmes (hors silence numérique)
  const energy: { f: number; e: number }[] = [];
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let i = 0; i < N; i += 4) e += (data[f * hop + i] ?? 0) ** 2;
    if (e > 1e-9) energy.push({ f, e });
  }
  energy.sort((a, b) => a.e - b.e);
  const quiet = energy.slice(0, Math.max(6, Math.min(200, Math.floor(energy.length * 0.1))));
  const loud = energy[Math.floor(energy.length * 0.9)];
  const ref = quiet[quiet.length - 1];
  // Pas de passage calme : impossible de distinguer le bruit de la voix
  if (!loud || !ref || loud.e < ref.e * 10) return data.slice();
  const noise = new Float32Array(bins);
  for (const q of quiet) {
    load(q.f);
    for (let k = 0; k < bins; k++) noise[k] = (noise[k] ?? 0) + Math.hypot(re[k] ?? 0, im[k] ?? 0) / quiet.length;
  }
  const out = new Float32Array(data.length);
  const gains = new Float32Array(bins).fill(1);
  for (let f = 0; f < frames; f++) {
    load(f);
    for (let k = 0; k < bins; k++) {
      const mag = Math.hypot(re[k] ?? 0, im[k] ?? 0);
      const want = Math.max(0.12, 1 - (1.9 * (noise[k] ?? 0)) / Math.max(1e-9, mag));
      const prev = gains[k] ?? 1;
      // Ouverture rapide, fermeture douce : évite les gargouillis
      const g = want > prev ? prev + (want - prev) * 0.7 : prev + (want - prev) * 0.25;
      gains[k] = g;
      re[k] = (re[k] ?? 0) * g;
      im[k] = (im[k] ?? 0) * g;
      if (k > 0 && k < N / 2) {
        re[N - k] = (re[N - k] ?? 0) * g;
        im[N - k] = (im[N - k] ?? 0) * g;
      }
    }
    fft(re, im, true);
    for (let i = 0; i < N; i++) out[f * hop + i] = (out[f * hop + i] ?? 0) + ((re[i] ?? 0) * (win[i] ?? 0)) / 1.5;
    if (f % 400 === 399) await pause();
  }
  // Bords non couverts par assez de fenêtres : son d'origine
  out.set(data.subarray(0, hop * 3), 0);
  const tail = (frames - 1) * hop + hop;
  out.set(data.subarray(tail), tail);
  return out;
}

type Eq = { type: 'highpass' | 'peak' | 'highshelf'; f: number; gain?: number; q?: number };

function biquad(data: Float32Array, rate: number, eq: Eq): void {
  const w = (2 * Math.PI * Math.min(eq.f, rate * 0.45)) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * (eq.q ?? 0.707));
  const A = 10 ** ((eq.gain ?? 0) / 40);
  let b: [number, number, number];
  let a: [number, number, number];
  if (eq.type === 'highpass') {
    b = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
    a = [1 + alpha, -2 * cos, 1 - alpha];
  } else if (eq.type === 'peak') {
    b = [1 + alpha * A, -2 * cos, 1 - alpha * A];
    a = [1 + alpha / A, -2 * cos, 1 - alpha / A];
  } else {
    const s = 2 * Math.sqrt(A) * alpha;
    b = [A * (A + 1 + (A - 1) * cos + s), -2 * A * (A - 1 + (A + 1) * cos), A * (A + 1 + (A - 1) * cos - s)];
    a = [A + 1 - (A - 1) * cos + s, 2 * (A - 1 - (A + 1) * cos), A + 1 - (A - 1) * cos - s];
  }
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < data.length; i++) {
    const x = data[i] ?? 0;
    const y = (b[0] * x + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2) / a[0];
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    data[i] = y;
  }
}

function compress(data: Float32Array, rate: number, threshold: number, ratio: number, attack: number, release: number): void {
  const ka = Math.exp(-1 / (rate * attack));
  const kr = Math.exp(-1 / (rate * release));
  let env = 0;
  let gain = 1;
  for (let i = 0; i < data.length; i++) {
    const x = Math.abs(data[i] ?? 0);
    env = x > env ? ka * env + (1 - ka) * x : kr * env + (1 - kr) * x;
    // Le gain n'est recalculé que toutes les 16 valeurs (logarithme coûteux)
    if ((i & 15) === 0) gain = Math.min(1, lin(-Math.max(0, db(env) - threshold) * (1 - 1 / ratio)));
    data[i] = (data[i] ?? 0) * gain;
  }
}

/** Limiteur doux : transparent sous 0,8, jamais au-delà de 1. */
export const softLimit = (x: number): number => {
  const a = Math.abs(x);
  return a <= 0.8 ? x : Math.sign(x) * (0.8 + 0.19 * Math.tanh((a - 0.8) / 0.19));
};

/** Voix studio : moins de bruit, grondements retirés, voix plus présente, volume régulier. */
export async function studioVoice(data: Float32Array, rate: number): Promise<Float32Array> {
  const out = await denoise(data, rate);
  const chain: Eq[] = [
    { type: 'highpass', f: 80 },
    { type: 'peak', f: 280, gain: -2.5, q: 1 },
    { type: 'peak', f: 3600, gain: 3, q: 0.9 },
    { type: 'highshelf', f: 9500, gain: 2 },
  ];
  for (const eq of chain) {
    biquad(out, rate, eq);
    await pause();
  }
  const pre = loudnessGain(out, rate);
  for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) * pre;
  compress(out, rate, -24, 3, 0.006, 0.14);
  await pause();
  const post = loudnessGain(out, rate) * lin(1.5);
  for (let i = 0; i < out.length; i++) out[i] = softLimit((out[i] ?? 0) * post);
  return out;
}

/* ---------- Vitesse sans changer la hauteur ---------- */

/** Accélère ou ralentit un son en gardant sa hauteur (WSOLA). Les canaux restent en phase. */
export async function timeStretch(channels: readonly Float32Array[], rate: number, speed: number): Promise<Float32Array[]> {
  const first = channels[0];
  if (!first || speed === 1) return channels.map((c) => c.slice());
  const win = Math.round(rate * 0.04) & ~1;
  const hop = win / 2;
  const seek = Math.round(rate * 0.01);
  const length = Math.max(1, Math.round(first.length / speed));
  const out = channels.map(() => new Float32Array(length + win));
  const hann = Float32Array.from({ length: win }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win));
  let natural = 0;
  for (let o = 0, n = 0; o < length; o += hop, n++) {
    const ideal = Math.round(o * speed);
    let pos = ideal;
    if (n > 0) {
      let best = -Infinity;
      for (let d = -seek; d <= seek; d += 4) {
        const p = ideal + d;
        if (p < 0 || p + win > first.length) continue;
        let corr = 0;
        for (let i = 0; i < hop; i += 8) corr += (first[p + i] ?? 0) * (first[natural + i] ?? 0);
        if (corr > best) {
          best = corr;
          pos = p;
        }
      }
    }
    channels.forEach((c, k) => {
      const dst = out[k];
      if (!dst) return;
      for (let i = 0; i < win; i++) {
        // Première fenêtre : pas de montée, pour garder l'attaque
        const w = n === 0 && i < hop ? 1 : (hann[i] ?? 0);
        dst[o + i] = (dst[o + i] ?? 0) + (c[pos + i] ?? 0) * w;
      }
    });
    natural = pos + hop;
    if (n % 800 === 799) await pause();
  }
  return out.map((c) => c.slice(0, length));
}

/* ---------- Rythme ---------- */

/** Temps forts d'une musique (s). Tableau vide si aucun rythme net. */
export function findBeats(data: Float32Array, rate: number): { bpm: number; beats: number[] } {
  const hop = Math.round(rate / 100);
  const n = Math.floor(data.length / hop);
  if (n < 300) return { bpm: 0, beats: [] };
  // Énergie des basses et énergie totale : variations positives
  const k = Math.exp((-2 * Math.PI * 180) / rate);
  let low = 0;
  const e: number[] = [];
  for (let i = 0; i < n; i++) {
    let sl = 0;
    let s = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++) {
      const x = data[j] ?? 0;
      low = k * low + (1 - k) * x;
      sl += low * low;
      s += x * x;
    }
    e.push(Math.log1p(1000 * Math.sqrt(sl / hop)) + 0.5 * Math.log1p(1000 * Math.sqrt(s / hop)));
  }
  const flux = e.map((v, i) => Math.max(0, v - (e[i - 1] ?? v)));
  const mean = flux.reduce((a, b) => a + b, 0) / n;
  const on = flux.map((v) => v - mean);
  const power = on.reduce((a, v) => a + v * v, 0);
  if (power < 1e-6) return { bpm: 0, beats: [] };
  let bestLag = 0;
  let best = 0;
  for (let lag = 33; lag <= 100; lag++) {
    let c = 0;
    for (let i = lag; i < n; i++) c += (on[i] ?? 0) * (on[i - lag] ?? 0);
    const score = (c / power) * Math.exp(-0.5 * (Math.log2(lag / 52) / 0.8) ** 2);
    if (score > best) {
      best = score;
      bestLag = lag;
    }
  }
  if (best < 0.08) return { bpm: 0, beats: [] };
  // Période affinée (au centième d'image) et phase : le peigne qui ramasse le plus d'attaques
  let top = -Infinity;
  let period = bestLag;
  let phase = 0;
  const at = (x: number) => Math.max(on[Math.round(x)] ?? 0, on[Math.round(x) + 1] ?? 0, on[Math.round(x) - 1] ?? 0);
  for (let p = bestLag - 1; p <= bestLag + 1; p += 0.05) {
    for (let ph = 0; ph < p; ph += 1) {
      let s = 0;
      let count = 0;
      for (let x = ph; x < n; x += p) {
        s += at(x);
        count++;
      }
      s /= count;
      if (s > top) {
        top = s;
        period = p;
        phase = ph;
      }
    }
  }
  const beats: number[] = [];
  for (let x = phase; x < n; x += period) beats.push(x / 100);
  return { bpm: 6000 / period, beats };
}

/* ---------- Tremblement (stabilisation) ---------- */

/** Profils de luminosité par lignes et par colonnes d'une petite image (RGBA). */
export function profiles(rgba: Uint8ClampedArray, w: number, h: number): { cols: Float32Array; rows: Float32Array } {
  const cols = new Float32Array(w);
  const rows = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const l = (rgba[i] ?? 0) * 0.3 + (rgba[i + 1] ?? 0) * 0.6 + (rgba[i + 2] ?? 0) * 0.1;
      cols[x] = (cols[x] ?? 0) + l / h;
      rows[y] = (rows[y] ?? 0) + l / w;
    }
  }
  return { cols, rows };
}

/** Décalage (en pixels, avec décimales) entre deux profils. */
export function profileShift(a: Float32Array, b: Float32Array, max: number): number {
  const cost = (s: number) => {
    let sum = 0;
    let n = 0;
    let offset = 0;
    for (let i = max; i < a.length - max; i++) offset += (b[i + s] ?? 0) - (a[i] ?? 0);
    offset /= Math.max(1, a.length - 2 * max);
    for (let i = max; i < a.length - max; i++) {
      sum += ((b[i + s] ?? 0) - (a[i] ?? 0) - offset) ** 2;
      n++;
    }
    return sum / Math.max(1, n);
  };
  let best = 0;
  let min = cost(0) * 0.98;
  for (let s = -max; s <= max; s++) {
    const c = cost(s);
    if (c < min) {
      min = c;
      best = s;
    }
  }
  if (Math.abs(best) >= max) return 0;
  const l = cost(best - 1);
  const c = cost(best);
  const r = cost(best + 1);
  const d = l - 2 * c + r;
  return best + (d > 1e-6 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * d))) : 0);
}
