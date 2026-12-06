export const FPS = 30;
export const FRAME = 1 / FPS;

/** Arrondit un temps à l'image la plus proche. */
export function snapToFrame(t: number, fps = FPS): number {
  return Math.round(t * fps) / fps;
}

/** Numéro d'image (entier) pour un temps donné. */
export function timeToFrame(t: number, fps = FPS): number {
  return Math.round(t * fps + 1e-6);
}

export function frameToTime(frame: number, fps = FPS): number {
  return frame / fps;
}

const pad = (n: number, len = 2) => String(n).padStart(len, '0');

/** Format « MM:SS:II » (minutes, secondes, image), ou « H:MM:SS:II » au-delà d'une heure. */
export function formatTimecode(t: number, fps = FPS): string {
  const safe = Number.isFinite(t) && t > 0 ? t : 0;
  const total = timeToFrame(safe, fps);
  const frames = total % fps;
  const totalSeconds = Math.floor(total / fps);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  const core = `${pad(m)}:${pad(s)}:${pad(frames)}`;
  return h > 0 ? `${h}:${core}` : core;
}

/** Durée lisible : « 0:07 », « 1:05 », « 1:02:03 ». */
export function formatDuration(t: number): string {
  const safe = Number.isFinite(t) && t > 0 ? t : 0;
  const totalSeconds = Math.round(safe);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Format SRT : « HH:MM:SS,mmm » */
export function formatSrtTime(t: number): string {
  const ms = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor(ms / 60_000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms % 1000, 3)}`;
}

/** Saisie souple « SS », « SS.d », « MM:SS », « MM:SS.d » ou « MM:SS:II ». Renvoie null si invalide. */
export function parseTime(input: string, fps = FPS): number | null {
  const str = input.trim().replace(',', '.');
  if (str === '') return null;
  const parts = str.split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null;
  const nums = parts.map(Number);
  if (nums.length === 1) return nums[0] ?? null;
  if (nums.length === 2) {
    const [m = 0, s = 0] = nums;
    if (s >= 60) return null;
    return m * 60 + s;
  }
  const [m = 0, s = 0, f = 0] = nums;
  if (s >= 60 || f >= fps || !Number.isInteger(f)) return null;
  return m * 60 + s + f / fps;
}
