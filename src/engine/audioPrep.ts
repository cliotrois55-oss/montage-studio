import type { AudioSegment } from '../lib/audioEnvelope';
import { loudnessGain, studioVoice, timeStretch } from '../lib/dsp';
import { mediaAudio } from './mediaCache';

/** Son prêt à jouer pour un segment : traité (voix studio, vitesse), avec le gain d'égalisation. */
export interface Prepared {
  buffer: AudioBuffer;
  gain: number;
}

export function segmentKey(s: AudioSegment): string {
  const speed = s.speed ?? 1;
  // Le son étiré ne couvre que la partie utilisée du fichier
  const range = speed !== 1 ? `|x${speed}|${s.sourceIn.toFixed(3)}-${(s.sourceIn + (s.end - s.start) * speed).toFixed(3)}` : '';
  return `${s.mediaId}${s.studio ? '|studio' : ''}${s.normalize ? '|niveau' : ''}${range}`;
}

const MAX_STRETCHED = 40;
const studio = new Map<string, Promise<AudioBuffer | null>>();
const stretched = new Map<string, Promise<AudioBuffer | null>>();
const gains = new WeakMap<AudioBuffer, number>();

function toBuffer(channels: readonly Float32Array[], rate: number): AudioBuffer {
  const first = channels[0];
  const buf = new AudioBuffer({ numberOfChannels: Math.max(1, channels.length), length: Math.max(1, first?.length ?? 1), sampleRate: rate });
  channels.forEach((c, i) => {
    buf.getChannelData(i).set(c);
  });
  return buf;
}

export function monoOf(buf: AudioBuffer): Float32Array {
  const out = buf.getChannelData(0).slice();
  for (let c = 1; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) + (d[i] ?? 0);
  }
  if (buf.numberOfChannels > 1) for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) / buf.numberOfChannels;
  return out;
}

function studioBuffer(mediaId: string): Promise<AudioBuffer | null> {
  let p = studio.get(mediaId);
  if (!p) {
    p = mediaAudio(mediaId).then(async (b) => (b ? toBuffer([await studioVoice(monoOf(b), b.sampleRate)], b.sampleRate) : null));
    studio.set(mediaId, p);
    p.catch(() => studio.delete(mediaId));
  }
  return p;
}

async function prepareOne(s: AudioSegment): Promise<Prepared | null> {
  const base = s.studio ? await studioBuffer(s.mediaId) : await mediaAudio(s.mediaId);
  if (!base) return null;
  let gain = 1;
  // La voix studio est déjà au bon niveau
  if (s.normalize && !s.studio) {
    gain = gains.get(base) ?? loudnessGain(monoOf(base), base.sampleRate);
    gains.set(base, gain);
  }
  const speed = s.speed ?? 1;
  if (speed === 1) return { buffer: base, gain };
  const key = segmentKey(s);
  let p = stretched.get(key);
  if (!p) {
    p = (async () => {
      const from = Math.max(0, Math.round(s.sourceIn * base.sampleRate));
      const to = Math.min(base.length, Math.round((s.sourceIn + (s.end - s.start) * speed) * base.sampleRate));
      if (to <= from) return null;
      const chans = Array.from({ length: base.numberOfChannels }, (_, c) => base.getChannelData(c).subarray(from, to));
      return toBuffer(await timeStretch(chans, base.sampleRate, speed), base.sampleRate);
    })();
    stretched.set(key, p);
    const oldest = stretched.keys().next().value;
    if (stretched.size > MAX_STRETCHED && oldest) stretched.delete(oldest);
  }
  const buffer = await p;
  return buffer ? { buffer, gain } : null;
}

/** Prépare tous les sons du montage. Les traitements sont gardés en mémoire. */
export async function prepareAudio(segments: readonly AudioSegment[]): Promise<Map<string, Prepared | null>> {
  const byKey = new Map(segments.map((s) => [segmentKey(s), s]));
  const out = new Map<string, Prepared | null>();
  await Promise.all(
    [...byKey].map(async ([key, s]) => {
      out.set(key, await prepareOne(s));
    }),
  );
  return out;
}

export function forgetPrepared(): void {
  studio.clear();
  stretched.clear();
}
