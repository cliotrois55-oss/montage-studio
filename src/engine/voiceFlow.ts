import { FPS } from '../lib/timecode';
import { projectDuration } from '../lib/timeline';
import { isQuotaError } from '../lib/storage';
import { addVoiceTake } from '../store/actions';
import { currentProject } from '../store/editor';
import { notify } from '../store/notices';
import { usePlayback } from '../store/playback';
import { useRecording } from '../store/recording';
import { importVoiceTake } from './importMedia';
import { listMics, MicError, MicSession, type MicDevice } from './recorder';
import { player } from './player';
import { create } from 'zustand';

/** Déroulé de l'enregistrement de la voix : compte à rebours, prise, réécoute, garder/refaire. */

const DEVICE_KEY = 'montage-studio:mic';
const RAW_KEY = 'montage-studio:mic-brut';

export const useMics = create<{ devices: MicDevice[]; deviceId: string | null; raw: boolean }>(() => ({
  devices: [],
  deviceId: (() => {
    try {
      return localStorage.getItem(DEVICE_KEY);
    } catch {
      return null;
    }
  })(),
  raw: (() => {
    try {
      return localStorage.getItem(RAW_KEY) !== 'non';
    } catch {
      return true;
    }
  })(),
}));

/** Son naturel du micro, sans la réduction de bruit du navigateur. */
export function setRawMic(raw: boolean): void {
  useMics.setState({ raw });
  try {
    localStorage.setItem(RAW_KEY, raw ? 'oui' : 'non');
  } catch {
    // facultatif
  }
  session?.close();
  session = null;
}

export function chooseMic(id: string): void {
  useMics.setState({ deviceId: id });
  try {
    localStorage.setItem(DEVICE_KEY, id);
  } catch {
    // facultatif
  }
  // Le micro change : on rouvre la session à la prochaine prise
  session?.close();
  session = null;
}

let session: MicSession | null = null;
let take: Blob | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let raf = 0;
let review: HTMLAudioElement | null = null;
let reviewUrl: string | null = null;
let takeCount = 0;

const rec = () => useRecording.getState();

export async function refreshMics(): Promise<void> {
  try {
    const devices = await listMics();
    const { deviceId } = useMics.getState();
    useMics.setState({
      devices,
      deviceId: deviceId && devices.some((d) => d.id === deviceId) ? deviceId : null,
    });
  } catch {
    // liste facultative
  }
}

async function ensureSession(): Promise<MicSession> {
  if (session) return session;
  session = await MicSession.open(useMics.getState().deviceId, useMics.getState().raw);
  void refreshMics();
  return session;
}

/** Bouton « Enregistrer la voix ». */
export async function startVoiceFlow(): Promise<void> {
  if (rec().phase !== 'idle') return;
  player.pause();
  try {
    await ensureSession();
  } catch (e) {
    const err = e instanceof MicError ? e : new MicError('Le micro n’a pas pu démarrer.', 'Vérifie qu’un micro est branché, puis réessaie.');
    notify({ tone: 'error', title: err.message, help: err.help });
    return;
  }
  const p = currentProject();
  const total = p ? projectDuration(p) : 0;
  let start = usePlayback.getState().time;
  if (total > 0 && start >= total - 0.05) start = 0;
  usePlayback.getState().setTime(start);
  rec().set({ start });
  countdown();
}

function clearTimers() {
  if (timer) clearInterval(timer);
  timer = null;
  cancelAnimationFrame(raf);
  raf = 0;
}

function countdown() {
  clearTimers();
  rec().set({ phase: 'countdown', count: 3, elapsed: 0, levels: [] });
  timer = setInterval(() => {
    const n = rec().count - 1;
    if (n <= 0) {
      clearTimers();
      begin();
    } else {
      rec().set({ count: n });
    }
  }, 1000);
}

function begin() {
  const s = session;
  if (!s) {
    cancelVoiceFlow();
    return;
  }
  try {
    s.start();
  } catch {
    notify({ tone: 'error', title: 'L’enregistrement n’a pas pu démarrer.', help: 'Recharge la page, puis réessaie.' });
    cancelVoiceFlow();
    return;
  }
  const { start } = rec();
  rec().set({ phase: 'recording', elapsed: 0, levels: [] });
  const p = currentProject();
  const hasVideoAhead = p ? projectDuration(p) > start + 0.05 : false;
  if (hasVideoAhead) void player.play({ mute: true });
  const t0 = performance.now();
  let wasPlaying = false;
  const loop = () => {
    raf = requestAnimationFrame(loop);
    const elapsed = (performance.now() - t0) / 1000;
    const levels = rec().levels;
    const target = Math.floor(elapsed * FPS);
    let next = levels;
    if (target > levels.length) {
      const lvl = s.level();
      next = levels.concat(Array<number>(target - levels.length).fill(lvl));
    }
    rec().set({ elapsed, levels: next });
    const playing = usePlayback.getState().playing;
    if (playing) wasPlaying = true;
    // Fin de la vidéo atteinte : on arrête la prise
    if (hasVideoAhead && wasPlaying && !playing) void stopRecording();
    if (elapsed > 600) void stopRecording();
  };
  raf = requestAnimationFrame(loop);
}

export async function stopRecording(): Promise<void> {
  if (rec().phase !== 'recording' || !session) return;
  clearTimers();
  player.pause();
  take = await session.stop();
  if (take.size === 0 || rec().elapsed < 0.3) {
    notify({ tone: 'info', title: 'La prise est trop courte.', help: 'Parle au moins une seconde après le compte à rebours.' });
    take = null;
    rec().set({ phase: 'review' });
    return;
  }
  rec().set({ phase: 'review' });
}

function stopReview() {
  if (review) {
    review.pause();
    review = null;
  }
  if (reviewUrl) URL.revokeObjectURL(reviewUrl);
  reviewUrl = null;
}

/** Réécoute la prise avec l'image, depuis son point de départ. */
export function replayTake(): void {
  if (!take) return;
  stopReview();
  player.pause();
  const { start } = rec();
  player.seek(start);
  reviewUrl = URL.createObjectURL(take);
  review = new Audio(reviewUrl);
  review.onended = () => {
    player.pause();
  };
  const p = currentProject();
  if (p && projectDuration(p) > start) void player.play({ mute: true });
  void review.play().catch(() => undefined);
}

export function hasTake(): boolean {
  return take !== null;
}

export function redoTake(): void {
  stopReview();
  player.pause();
  take = null;
  usePlayback.getState().setTime(rec().start);
  countdown();
}

export async function keepTake(): Promise<void> {
  const blob = take;
  if (!blob) return;
  stopReview();
  player.pause();
  rec().set({ phase: 'saving' });
  try {
    takeCount += 1;
    const asset = await importVoiceTake(blob, `Voix ${takeCount}`);
    addVoiceTake(asset, rec().start);
    notify({ tone: 'success', title: 'Ta voix est ajoutée au montage.' });
    take = null;
    finish();
  } catch (e) {
    rec().set({ phase: 'review' });
    notify(
      isQuotaError(e)
        ? { tone: 'error', title: 'Le stockage est plein : la prise n’a pas été gardée.', help: 'Supprime d’anciens projets, puis clique à nouveau sur « Garder ».' }
        : { tone: 'error', title: 'La prise n’a pas pu être enregistrée.', help: 'Clique sur « Refaire » pour enregistrer une nouvelle prise.' },
    );
  }
}

function finish() {
  clearTimers();
  stopReview();
  session?.close();
  session = null;
  rec().set({ phase: 'idle', levels: [], elapsed: 0, count: 3 });
}

export function cancelVoiceFlow(): void {
  player.pause();
  if (session?.recording) void session.stop();
  take = null;
  finish();
}
