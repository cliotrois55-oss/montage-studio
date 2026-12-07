import { createHiddenVideo, disposeVideo, isAppleWebKit } from './videoHost';

/** Se déplace à `t`. Renvoie false si la vidéo n'a pas répondu à temps. */
function seekTo(v: HTMLVideoElement, t: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (ok: boolean) => {
      v.removeEventListener('seeked', onSeeked);
      clearTimeout(timer);
      resolve(ok);
    };
    const onSeeked = () => {
      finish(true);
    };
    const timer = setTimeout(() => {
      finish(false);
    }, timeoutMs);
    v.addEventListener('seeked', onSeeked);
    v.currentTime = t;
  });
}

const SLOW_MS = 4000;
const STALL_MS = 250;

/**
 * Vidéo lue image par image (export, stabilisation).
 * Après une trentaine de déplacements, Safari cesse parfois d'annoncer la fin du déplacement
 * et chaque image attendrait plusieurs secondes. La vidéo est alors recréée, ce qui la débloque.
 */
export class FrameVideo {
  private video: HTMLVideoElement | null = null;
  /** Délai avant de conclure à un blocage ; allongé si l'appareil est simplement lent */
  private patience = isAppleWebKit() ? STALL_MS : SLOW_MS;

  constructor(private readonly url: string) {}

  async load(): Promise<HTMLVideoElement> {
    if (this.video) return this.video;
    const v = createHiddenVideo();
    this.video = v;
    v.src = this.url;
    await new Promise<void>((resolve, reject) => {
      v.onloadeddata = () => {
        resolve();
      };
      v.onerror = () => {
        reject(new Error('Vidéo illisible'));
      };
    });
    return v;
  }

  async seek(t: number): Promise<HTMLVideoElement> {
    let v = await this.load();
    const target = Math.min(Math.max(0, t), Math.max(0, v.duration - 0.001));
    if (Math.abs(v.currentTime - target) <= 1e-4 && v.readyState >= 2) return v;
    if ((await seekTo(v, target, this.patience)) || this.patience >= SLOW_MS) return v;
    this.dispose();
    v = await this.load();
    const began = performance.now();
    await seekTo(v, target, SLOW_MS);
    this.patience = Math.min(SLOW_MS, Math.max(this.patience, 2 * (performance.now() - began)));
    return v;
  }

  dispose(): void {
    if (this.video) disposeVideo(this.video);
    this.video = null;
  }
}
