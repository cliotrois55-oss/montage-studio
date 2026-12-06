/**
 * Conteneur invisible pour les éléments <video> de lecture et d'export.
 * Certains navigateurs (Safari) ne décodent pas les images d'une vidéo détachée du document.
 */
let host: HTMLDivElement | null = null;

export function videoHost(): HTMLDivElement {
  if (!host || !host.isConnected) {
    host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1;';
    document.body.appendChild(host);
  }
  return host;
}

/**
 * Safari sur iPhone ne charge que les métadonnées d'une vidéo tant qu'elle n'a jamais été lue :
 * pas d'image, et les déplacements dans le temps n'aboutissent pas. Un play() aussitôt suivi de
 * pause() débloque le chargement sans faire avancer la vidéo.
 */
export function primeVideo(v: HTMLVideoElement): void {
  if (v.readyState >= 2 || !v.paused || !v.currentSrc) return;
  v.play().catch(() => undefined);
  v.pause();
}

let gestureHooked = false;

/** En mode économie d'énergie, iOS refuse la lecture hors geste : on réessaie au prochain appui. */
function hookGestures(): void {
  if (gestureHooked) return;
  gestureHooked = true;
  const retry = () => {
    if (!host) return;
    for (const v of host.querySelectorAll('video')) primeVideo(v);
  };
  document.addEventListener('pointerdown', retry, { capture: true, passive: true });
  document.addEventListener('touchend', retry, { capture: true, passive: true });
}

export function createHiddenVideo(): HTMLVideoElement {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.style.cssText = 'width:2px;height:2px;';
  v.addEventListener('loadedmetadata', () => {
    primeVideo(v);
  });
  videoHost().appendChild(v);
  hookGestures();
  return v;
}

/** Navigateurs Apple (Safari, et tous les navigateurs sur iPhone). */
export const isAppleWebKit = (): boolean => typeof navigator !== 'undefined' && navigator.vendor.startsWith('Apple');

export function disposeVideo(v: HTMLVideoElement): void {
  v.pause();
  v.removeAttribute('src');
  v.load();
  v.remove();
}
