import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { aacTrackToMp4, readAacTrack } from '../../src/engine/isoAudio';

const dir = join(__dirname, '..', 'fixtures');
const fixtures = ['iphone-hevc.mov', 'sample.mp4'].filter((f) => existsSync(join(dir, f)));

const ffprobeOk = (() => {
  try {
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

/** Nombre de trames audio et durée selon ffprobe. */
function probe(file: string): { frames: number; rate: number; channels: number } {
  const out = execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'a:0', '-count_packets',
    '-show_entries', 'stream=nb_read_packets,sample_rate,channels', '-of', 'json', file,
  ]).toString();
  const s = (JSON.parse(out) as { streams: { nb_read_packets: string; sample_rate: string; channels: number }[] }).streams[0];
  if (!s) throw new Error('pas de piste audio');
  return { frames: Number(s.nb_read_packets), rate: Number(s.sample_rate), channels: s.channels };
}

describe('readAacTrack', () => {
  it('renvoie null pour un fichier qui n’est pas un MP4', async () => {
    expect(await readAacTrack(new Blob([new Uint8Array(64)]))).toBeNull();
    expect(await readAacTrack(new Blob(['bonjour tout le monde']))).toBeNull();
  });

  it.skipIf(fixtures.length === 0 || !ffprobeOk).each(fixtures)('lit toutes les trames AAC de %s', async (name) => {
    const file = join(dir, name);
    const blob = new Blob([readFileSync(file)]);
    const track = await readAacTrack(blob);
    expect(track).not.toBeNull();
    if (!track) return;
    const ref = probe(file);
    expect(track.samples.length).toBe(ref.frames);
    expect(track.sampleRate).toBe(ref.rate);
    expect(track.channels).toBe(ref.channels);
    // Amorce AAC de 1024 échantillons déclarée par la liste d'édition
    expect(track.skip).toBeCloseTo(1024 / ref.rate, 4);

    // Le MP4 audio produit se relit à l'identique
    const mp4 = await aacTrackToMp4(blob, track);
    const again = await readAacTrack(new Blob([mp4]));
    expect(again?.samples.length).toBe(track.samples.length);
    expect(again?.samples.map((s) => s.size)).toEqual(track.samples.map((s) => s.size));
  });
});
