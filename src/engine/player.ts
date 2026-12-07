import { FRAME } from '../lib/timecode';
import { sceneAt, sceneLayers, type Layer } from '../lib/scene';
import { layoutVideo, projectDuration, speedOf } from '../lib/timeline';
import { usedFonts } from '../lib/fonts';
import type { Project } from '../lib/types';
import { currentProject, useEditor } from '../store/editor';
import { usePlayback } from '../store/playback';
import { audioSegments, limiter, scheduleAudio } from './audioGraph';
import { prepareAudio, type Prepared } from './audioPrep';
import { cachedImage, loadImage } from './imageCache';
import { mediaUrl } from './mediaCache';
import { drawFrame, ensureFonts } from './render';
import { createHiddenVideo, disposeVideo, isAppleWebKit } from './videoHost';

interface Slot {
  clipId: string;
  mediaId: string;
  video: HTMLVideoElement;
  ready: boolean;
  seeking: boolean;
  pendingSeek: number | null;
}

/** Délai avant de considérer une vidéo bloquée (Safari). */
const STALL_MS = 700;

/**
 * Moteur de lecture : horloge Web Audio, vidéos synchronisées et composition sur canvas.
 */
class Player {
  private stallDelay = STALL_MS;
  private canvas: HTMLCanvasElement | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private audioCtx: AudioContext | null = null;
  private master: GainNode | null = null;
  private slots = new Map<string, Slot>();
  private raf = 0;
  private stopAudio: (() => void) | null = null;
  private clockStart = 0;
  private timeStart = 0;
  private lastFrameTs = 0;
  private stillQueued = false;
  private muteAudio = false;
  private playToken = 0;
  /** Appelé à chaque image pendant la lecture (enregistrement de la voix) */
  onTick: ((t: number) => void) | null = null;

  constructor() {
    useEditor.subscribe((s, prev) => {
      if (s.history?.present === prev.history?.present) return;
      this.loadFonts(s.history?.present ?? null);
      if (usePlayback.getState().playing && usePlayback.getState().rate > 0) {
        // Le montage a changé pendant la lecture : on reprogramme le son
        void this.restart();
      } else {
        this.requestStill();
      }
    });
    usePlayback.subscribe((s, prev) => {
      if (!s.playing && s.time !== prev.time) this.requestStill();
    });
    void ensureFonts().then(() => {
      this.requestStill();
    });
  }

  attach(canvas: HTMLCanvasElement, width: number, height: number): void {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    this.canvas = canvas;
    this.ctx2d = canvas.getContext('2d');
    this.requestStill();
  }

  detach(canvas: HTMLCanvasElement): void {
    if (this.canvas === canvas) {
      this.canvas = null;
      this.ctx2d = null;
    }
  }

  get isPlaying(): boolean {
    return usePlayback.getState().playing;
  }

  /** Contexte audio partagé (créé au premier geste de l'utilisatrice). */
  audioContext(): AudioContext {
    if (!this.audioCtx) {
      this.audioCtx = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.audioCtx.createGain();
      this.master.connect(limiter(this.audioCtx, this.audioCtx.destination));
    }
    return this.audioCtx;
  }

  /* ---------- Transport ---------- */

  async play(opts: { mute?: boolean; rate?: number } = {}): Promise<void> {
    const project = currentProject();
    if (!project) return;
    const rate = opts.rate ?? 1;
    const total = projectDuration(project);
    if (total <= 0) return;
    const pb = usePlayback.getState();
    if (rate > 0 && pb.time >= total - FRAME / 2) pb.setTime(0);
    if (rate < 0 && pb.time <= 0) return;
    // En lecture accélérée, le son est coupé (il ne suivrait pas la vitesse)
    this.muteAudio = (opts.mute ?? false) || rate !== 1;
    const token = ++this.playToken;
    pb.setPlaying(true, rate);

    if (rate < 0) {
      this.stopAudioNow();
      this.lastFrameTs = performance.now();
      this.loop();
      return;
    }

    const ctx = this.audioContext();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
    const buffers = await this.loadBuffers(project);
    if (token !== this.playToken || !usePlayback.getState().playing) return;
    this.startClock(project, buffers);
    this.loop();
  }

  pause(): void {
    this.playToken++;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.stopAudioNow();
    for (const s of this.slots.values()) s.video.pause();
    if (usePlayback.getState().playing) usePlayback.getState().setPlaying(false);
    this.requestStill();
  }

  toggle(): void {
    if (this.isPlaying) this.pause();
    else void this.play();
  }

  seek(t: number): void {
    const project = currentProject();
    const total = project ? projectDuration(project) : 0;
    const time = Math.min(Math.max(0, t), total);
    const pb = usePlayback.getState();
    if (pb.playing && pb.rate > 0) {
      pb.setTime(time);
      void this.restart();
    } else {
      pb.setTime(time);
    }
  }

  step(frames: number): void {
    if (this.isPlaying) this.pause();
    this.seek(usePlayback.getState().time + frames * FRAME);
  }

  /** Heure actuelle de la timeline selon l'horloge audio. */
  clockTime(): number {
    const pb = usePlayback.getState();
    if (!pb.playing || !this.audioCtx || pb.rate < 0) return pb.time;
    return this.timeStart + (this.audioCtx.currentTime - this.clockStart) * pb.rate;
  }

  private async restart(): Promise<void> {
    const project = currentProject();
    if (!project) return;
    const token = ++this.playToken;
    this.stopAudioNow();
    const buffers = await this.loadBuffers(project);
    if (token !== this.playToken || !usePlayback.getState().playing) return;
    this.startClock(project, buffers);
    if (!this.raf) this.loop();
  }

  private startClock(project: Project, buffers: Map<string, Prepared | null>): void {
    const ctx = this.audioContext();
    const from = usePlayback.getState().time;
    const latency = 0.06;
    this.clockStart = ctx.currentTime + latency;
    this.timeStart = from;
    this.stopAudioNow();
    if (!this.muteAudio && this.master) {
      this.stopAudio = scheduleAudio(ctx, this.master, audioSegments(project), buffers, from, this.clockStart);
    }
    // Les vidéos repartent au bon endroit
    for (const s of this.slots.values()) s.video.pause();
  }

  private stopAudioNow(): void {
    this.stopAudio?.();
    this.stopAudio = null;
  }

  private loadBuffers(project: Project): Promise<Map<string, Prepared | null>> {
    return prepareAudio(this.muteAudio ? [] : audioSegments(project));
  }

  /* ---------- Boucle de rendu ---------- */

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    const project = currentProject();
    const pb = usePlayback.getState();
    if (!project || !pb.playing) return;
    const total = projectDuration(project);
    let t: number;
    if (pb.rate < 0) {
      const now = performance.now();
      t = pb.time + ((now - this.lastFrameTs) / 1000) * pb.rate;
      this.lastFrameTs = now;
      if (t <= 0) {
        pb.setTime(0);
        this.pause();
        return;
      }
      pb.setTime(t);
      this.renderStill(project, t);
      return;
    }
    t = this.clockTime();
    if (t >= total) {
      pb.setTime(total);
      this.pause();
      return;
    }
    if (t < this.timeStart) t = this.timeStart; // latence de démarrage
    pb.setTime(t);
    this.onTick?.(t);
    this.syncVideos(project, t, pb.rate);
    this.draw(project, t);
  };

  private isImage(project: Project, mediaId: string): boolean {
    if (project.media.find((m) => m.id === mediaId)?.kind !== 'image') return false;
    if (!cachedImage(mediaId)) void loadImage(mediaId).then((img) => {
      if (img) this.requestStill();
    });
    return true;
  }

  private fontKey = '';

  private loadFonts(project: Project | null): void {
    const key = usedFonts(project).join();
    if (key === this.fontKey) return;
    this.fontKey = key;
    void ensureFonts(project).then(() => {
      this.requestStill();
    });
  }

  private syncVideos(project: Project, t: number, rate: number): void {
    const keep = new Set<string>();
    for (const layer of sceneLayers(sceneAt(project, t))) {
      keep.add(layer.clip.id);
      if (this.isImage(project, layer.clip.mediaId)) continue;
      const slot = this.slot(layer.clip.id, layer.clip.mediaId, layer.src);
      if (!slot.ready) continue;
      const v = slot.video;
      if (layer.held) {
        if (!v.paused) v.pause();
        if (Math.abs(v.currentTime - layer.src) > 0.05 && !v.seeking) v.currentTime = layer.src;
        continue;
      }
      const speed = Math.min(16, Math.max(0.0625, rate * speedOf(layer.clip)));
      if (v.playbackRate !== speed) v.playbackRate = speed;
      const tolerance = 0.15 * Math.max(1, speed);
      if (Math.abs(v.currentTime - layer.src) > tolerance || v.paused) {
        if (Math.abs(v.currentTime - layer.src) > 0.05) v.currentTime = layer.src;
        if (v.paused) void v.play().catch(() => undefined);
      }
    }
    // Prépare ce qui arrive dans les deux prochaines secondes, et toujours le clip suivant
    const soon = t + 2;
    const layout = layoutVideo(project.videoClips);
    const next = layout.find((p) => p.start > t);
    const upcoming = [
      ...(next ? [{ clip: next.clip, start: next.start, half: next.clip.transition ? next.clip.transition.duration / 2 : 0 }] : []),
      ...(project.overlays ?? []).filter((o) => o.start > t && o.start < soon).map((o) => ({ clip: o, start: o.start, half: 0 })),
    ];
    for (const u of upcoming) {
      if (keep.has(u.clip.id)) continue;
      keep.add(u.clip.id);
      if (this.isImage(project, u.clip.mediaId)) continue;
      const first = Math.max(0, u.clip.in - u.half * speedOf(u.clip));
      const slot = this.slot(u.clip.id, u.clip.mediaId, first);
      if (slot.ready && !slot.video.seeking && slot.video.paused && Math.abs(slot.video.currentTime - first) > 0.05) slot.video.currentTime = first;
    }
    this.prune(keep);
  }

  private slot(clipId: string, mediaId: string, at: number): Slot {
    const existing = this.slots.get(clipId);
    if (existing && existing.mediaId === mediaId) return existing;
    if (existing) disposeVideo(existing.video);
    const video = createHiddenVideo();
    const slot: Slot = { clipId, mediaId, video, ready: false, seeking: false, pendingSeek: null };
    this.slots.set(clipId, slot);
    video.addEventListener('loadeddata', () => {
      slot.ready = true;
      // Demandé avant le chargement, ce déplacement bloquerait Safari sur la première image
      if (this.isPlaying && Math.abs(video.currentTime - at) > 0.05) video.currentTime = at;
      this.requestStill();
    });
    video.addEventListener('seeked', () => {
      slot.seeking = false;
      if (slot.pendingSeek !== null) {
        const p = slot.pendingSeek;
        slot.pendingSeek = null;
        this.seekSlot(slot, p);
      }
      if (!this.isPlaying || usePlayback.getState().rate < 0) this.drawCurrent();
    });
    video.addEventListener('error', () => {
      slot.ready = false;
    });
    void mediaUrl(mediaId).then((url) => {
      if (url && this.slots.get(clipId) === slot) {
        video.src = url;
      }
    });
    return slot;
  }

  private seekSlot(slot: Slot, target: number): void {
    if (slot.seeking) {
      slot.pendingSeek = target;
      return;
    }
    if (Math.abs(slot.video.currentTime - target) < FRAME / 3) {
      this.drawCurrent();
      return;
    }
    slot.seeking = true;
    slot.video.currentTime = target;
    if (!isAppleWebKit()) return;
    // Safari cesse parfois de répondre après de nombreux déplacements : on recrée la vidéo
    const { video } = slot;
    let answered = false;
    video.addEventListener('seeked', () => {
      answered = true;
      this.stallDelay = STALL_MS;
    }, { once: true });
    setTimeout(() => {
      if (answered || this.isPlaying || this.slots.get(slot.clipId) !== slot) return;
      this.stallDelay = Math.min(8000, this.stallDelay * 2);
      disposeVideo(video);
      this.slots.delete(slot.clipId);
      this.requestStill();
    }, this.stallDelay);
  }

  private prune(keep: Set<string>): void {
    for (const [id, s] of this.slots) {
      if (!keep.has(id)) {
        disposeVideo(s.video);
        this.slots.delete(id);
      }
    }
  }

  /* ---------- Image fixe (pause, déplacement de la tête de lecture) ---------- */

  requestStill(): void {
    if (this.stillQueued) return;
    this.stillQueued = true;
    requestAnimationFrame(() => {
      this.stillQueued = false;
      const project = currentProject();
      if (!project || (this.isPlaying && usePlayback.getState().rate > 0)) return;
      this.renderStill(project, usePlayback.getState().time);
    });
  }

  private renderStill(project: Project, t: number): void {
    const keep = new Set<string>();
    for (const layer of sceneLayers(sceneAt(project, t))) {
      keep.add(layer.clip.id);
      if (this.isImage(project, layer.clip.mediaId)) continue;
      this.stillLayer(layer);
    }
    this.prune(keep);
    this.draw(project, t);
  }

  private stillLayer(layer: Layer): void {
    const slot = this.slot(layer.clip.id, layer.clip.mediaId, layer.src);
    if (!slot.ready) return;
    if (!slot.video.paused) slot.video.pause();
    this.seekSlot(slot, Math.min(layer.src + 0.25 * FRAME, Math.max(0, slot.video.duration - 0.001)));
  }

  private drawCurrent(): void {
    const project = currentProject();
    if (project) this.draw(project, this.clockTime());
  }

  private draw(project: Project, t: number): void {
    const canvas = this.canvas;
    const ctx = this.ctx2d;
    if (!canvas || !ctx) return;
    const logo = project.watermark?.mediaId;
    if (logo) this.isImage(project, logo);
    const clips = new Map([...project.videoClips, ...(project.overlays ?? [])].map((c) => [c.id, c.mediaId]));
    drawFrame(ctx, canvas.width, canvas.height, {
      project,
      time: t,
      source: (clipId) => {
        const img = cachedImage(clips.get(clipId) ?? '');
        if (img) return img;
        const s = this.slots.get(clipId);
        return s?.ready && s.video.readyState >= 2 ? s.video : null;
      },
    });
  }

  /** Libère toutes les vidéos (changement de projet). */
  reset(): void {
    this.pause();
    this.prune(new Set());
  }
}

export const player = new Player();
