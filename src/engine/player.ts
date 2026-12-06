import { FRAME } from '../lib/timecode';
import { layoutVideo, projectDuration, videoClipAt, type PlacedVideoClip } from '../lib/timeline';
import type { Project } from '../lib/types';
import { currentProject, useEditor } from '../store/editor';
import { usePlayback } from '../store/playback';
import { audioSegments, scheduleAudio } from './audioGraph';
import { mediaAudio, mediaUrl } from './mediaCache';
import { drawFrame, ensureFonts } from './render';
import { createHiddenVideo, disposeVideo } from './videoHost';

interface Slot {
  clipId: string;
  mediaId: string;
  video: HTMLVideoElement;
  ready: boolean;
  seeking: boolean;
  pendingSeek: number | null;
}

/**
 * Moteur de lecture : horloge Web Audio, vidéos synchronisées et composition sur canvas.
 */
class Player {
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
      this.master.connect(this.audioCtx.destination);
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

  private startClock(project: Project, buffers: Map<string, AudioBuffer | null>): void {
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

  private async loadBuffers(project: Project): Promise<Map<string, AudioBuffer | null>> {
    const ids = [...new Set(audioSegments(project).map((s) => s.mediaId))];
    const entries = await Promise.all(ids.map(async (id) => [id, await mediaAudio(id)] as const));
    return new Map(entries);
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

  private syncVideos(project: Project, t: number, rate: number): void {
    const placed = videoClipAt(project.videoClips, t);
    const layout = layoutVideo(project.videoClips);
    const next = placed ? layout[placed.index + 1] : layout.find((p) => p.start > t);
    const keep = new Set<string>();
    if (placed) {
      keep.add(placed.clip.id);
      const slot = this.slot(placed);
      if (slot.ready) {
        const target = placed.clip.in + (t - placed.start);
        const v = slot.video;
        if (v.playbackRate !== rate) v.playbackRate = rate;
        if (Math.abs(v.currentTime - target) > 0.15 || v.paused) {
          if (Math.abs(v.currentTime - target) > 0.05) v.currentTime = target;
          if (v.paused) void v.play().catch(() => undefined);
        }
      }
    }
    if (next) {
      keep.add(next.clip.id);
      const slot = this.slot(next);
      if (slot.ready && !slot.video.seeking && Math.abs(slot.video.currentTime - next.clip.in) > 0.05 && slot.video.paused) {
        slot.video.currentTime = next.clip.in;
      }
    }
    this.prune(keep);
  }

  private slot(placed: PlacedVideoClip): Slot {
    const existing = this.slots.get(placed.clip.id);
    if (existing && existing.mediaId === placed.clip.mediaId) return existing;
    if (existing) disposeVideo(existing.video);
    const video = createHiddenVideo();
    const slot: Slot = {
      clipId: placed.clip.id,
      mediaId: placed.clip.mediaId,
      video,
      ready: false,
      seeking: false,
      pendingSeek: null,
    };
    this.slots.set(placed.clip.id, slot);
    video.addEventListener('loadeddata', () => {
      slot.ready = true;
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
    void mediaUrl(placed.clip.mediaId).then((url) => {
      if (url && this.slots.get(placed.clip.id) === slot) {
        video.src = url;
        video.currentTime = placed.clip.in;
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
    const placed = videoClipAt(project.videoClips, t);
    const keep = new Set<string>();
    if (placed) {
      keep.add(placed.clip.id);
      const slot = this.slot(placed);
      if (slot.ready) {
        if (!slot.video.paused) slot.video.pause();
        const target = Math.min(placed.clip.in + (t - placed.start) + 0.25 * FRAME, Math.max(0, slot.video.duration - 0.001));
        this.seekSlot(slot, target);
      }
    }
    this.prune(keep);
    this.draw(project, t);
  }

  private drawCurrent(): void {
    const project = currentProject();
    if (project) this.draw(project, this.clockTime());
  }

  private draw(project: Project, t: number): void {
    const canvas = this.canvas;
    const ctx = this.ctx2d;
    if (!canvas || !ctx) return;
    drawFrame(ctx, canvas.width, canvas.height, {
      project,
      time: t,
      source: (clipId) => {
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
