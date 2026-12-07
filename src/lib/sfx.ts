/** Bruitages fabriqués par calcul : libres de droits et sans fichier à télécharger. */

export type SfxId = 'woosh' | 'pop' | 'clic' | 'ding' | 'impact' | 'montee' | 'page';

export const SFX: Record<SfxId, { label: string; duration: number }> = {
  woosh: { label: 'Whoosh', duration: 0.6 },
  pop: { label: 'Pop', duration: 0.18 },
  clic: { label: 'Clic', duration: 0.07 },
  ding: { label: 'Ding', duration: 1.6 },
  impact: { label: 'Impact', duration: 1.2 },
  montee: { label: 'Montée', duration: 1.8 },
  page: { label: 'Page tournée', duration: 0.5 },
};

export function makeSfx(id: SfxId, rate = 48000): Float32Array {
  const { duration } = SFX[id];
  const n = Math.round(duration * rate);
  const out = new Float32Array(n);
  let seed = 7;
  const noise = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };
  let lp = 0;
  let lp2 = 0;
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const p = t / duration;
    let v = 0;
    const tone = (f: number) => {
      phase += (2 * Math.PI * f) / rate;
      return Math.sin(phase);
    };
    /** Bruit passe-bande : différence de deux passe-bas */
    const band = (f: number) => {
      const x = noise();
      lp += (x - lp) * Math.min(1, (2 * Math.PI * f) / rate);
      lp2 += (lp - lp2) * Math.min(1, (Math.PI * f) / rate);
      return (lp - lp2) * 3;
    };
    switch (id) {
      case 'woosh':
        v = band(400 + 3600 * Math.sin(Math.PI * p)) * Math.sin(Math.PI * p) ** 2;
        break;
      case 'pop':
        v = tone(900 - 600 * p) * Math.exp(-t * 28);
        break;
      case 'clic':
        v = (noise() * 0.6 + tone(2400) * 0.6) * Math.exp(-t * 120);
        break;
      case 'ding':
        v = (Math.sin(2 * Math.PI * 1318.5 * t) + 0.5 * Math.sin(2 * Math.PI * 2637 * t) + 0.25 * Math.sin(2 * Math.PI * 3951 * t)) * 0.55 * Math.exp(-t * 3.5);
        break;
      case 'impact':
        v = tone(45 + 90 * Math.exp(-t * 18)) * Math.exp(-t * 4) + noise() * 0.35 * Math.exp(-t * 35);
        break;
      case 'montee':
        v = (band(300 + 7000 * p * p) * 0.8 + tone(110 + 330 * p * p) * 0.25) * p * p;
        break;
      case 'page':
        v = band(3800 - 1800 * p) * (Math.exp(-(((p - 0.25) / 0.12) ** 2)) + 0.8 * Math.exp(-(((p - 0.65) / 0.16) ** 2)));
        break;
    }
    // Bords adoucis : jamais de claquement
    out[i] = v * Math.min(1, i / 60, (n - 1 - i) / 400);
  }
  const peak = out.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-6);
  return out.map((v) => (v / peak) * 0.75);
}
