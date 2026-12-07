import { mediaUrl } from './mediaCache';

/** Photos et logos décodés, accessibles de façon synchrone pendant la composition. */
const images = new Map<string, HTMLImageElement>();
const pending = new Map<string, Promise<HTMLImageElement | null>>();

export const cachedImage = (id: string): HTMLImageElement | null => images.get(id) ?? null;

export function loadImage(id: string): Promise<HTMLImageElement | null> {
  const ready = images.get(id);
  if (ready) return Promise.resolve(ready);
  let p = pending.get(id);
  if (!p) {
    p = (async () => {
      const url = await mediaUrl(id);
      if (!url) return null;
      const img = new Image();
      img.src = url;
      try {
        await img.decode();
      } catch {
        return null;
      }
      images.set(id, img);
      return img;
    })();
    pending.set(id, p);
    void p.finally(() => pending.delete(id));
  }
  return p;
}

export function forgetImages(): void {
  images.clear();
}
