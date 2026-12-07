import { ArrayBufferTarget, Muxer } from 'mp4-muxer';

/**
 * Extraction de la piste son AAC d'un fichier MP4 ou MOV, sans le charger en entier.
 *
 * Safari (iPhone et Mac) refuse de décoder le son d'un fichier MOV avec decodeAudioData,
 * alors que les vidéos d'iPhone sont toutes en MOV. On relit donc la table des échantillons
 * du conteneur, on copie les trames AAC telles quelles et on les range dans un petit MP4
 * audio, que tous les navigateurs savent décoder. Bonus : seul le son est lu en mémoire.
 */

export interface AacTrack {
  /** AudioSpecificConfig (contenu du descripteur 0x05 de esds). */
  config: Uint8Array;
  sampleRate: number;
  channels: number;
  timescale: number;
  /** Échantillons d'amorce à ignorer au début (liste d'édition), en secondes. */
  skip: number;
  /** Position et taille de chaque trame dans le fichier, durée en unités de timescale. */
  samples: { offset: number; size: number; duration: number }[];
}

interface Box {
  type: string;
  /** Début du contenu (après l'en-tête). */
  start: number;
  end: number;
}

const MAX_MOOV = 64 * 1024 * 1024;

function fourcc(v: DataView, o: number): string {
  return String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
}

/** Boîtes enfants contenues dans [start, end) d'une vue. */
function children(v: DataView, start: number, end: number): Box[] {
  const out: Box[] = [];
  let o = start;
  while (o + 8 <= end) {
    let size = v.getUint32(o);
    const type = fourcc(v, o + 4);
    let header = 8;
    if (size === 1) {
      if (o + 16 > end) break;
      size = Number(v.getBigUint64(o + 8));
      header = 16;
    } else if (size === 0) {
      size = end - o;
    }
    if (size < header || o + size > end) break;
    out.push({ type, start: o + header, end: o + size });
    o += size;
  }
  return out;
}

const child = (v: DataView, b: Box, type: string): Box | undefined => children(v, b.start, b.end).find((c) => c.type === type);

function path(v: DataView, b: Box, ...types: string[]): Box | undefined {
  let cur: Box | undefined = b;
  for (const t of types) {
    if (!cur) return undefined;
    cur = child(v, cur, t);
  }
  return cur;
}

/** Trouve la boîte moov en ne lisant que les en-têtes des boîtes de premier niveau. */
async function readMoov(blob: Blob): Promise<DataView | null> {
  let o = 0;
  while (o + 8 <= blob.size) {
    const head = new DataView(await blob.slice(o, o + 16).arrayBuffer());
    if (head.byteLength < 8) return null;
    let size = head.getUint32(0);
    const type = fourcc(head, 4);
    if (size === 1) {
      if (head.byteLength < 16) return null;
      size = Number(head.getBigUint64(8));
    } else if (size === 0) {
      size = blob.size - o;
    }
    if (size < 8) return null;
    if (type === 'moov') {
      if (size > MAX_MOOV) return null;
      return new DataView(await blob.slice(o, o + size).arrayBuffer());
    }
    o += size;
  }
  return null;
}

/** Longueur d'un descripteur MPEG-4 (1 à 4 octets de 7 bits). */
function descriptor(v: DataView, o: number, end: number): { tag: number; start: number; end: number } | null {
  if (o >= end) return null;
  const tag = v.getUint8(o);
  let len = 0;
  let i = o + 1;
  for (let n = 0; n < 4 && i < end; n++) {
    const b = v.getUint8(i++);
    len = (len << 7) | (b & 0x7f);
    if (!(b & 0x80)) break;
  }
  return { tag, start: i, end: Math.min(end, i + len) };
}

/** Extrait l'AudioSpecificConfig d'une boîte esds. */
function parseEsds(v: DataView, b: Box): Uint8Array | null {
  const es = descriptor(v, b.start + 4, b.end);
  if (!es || es.tag !== 0x03) return null;
  const flags = v.getUint8(es.start + 2);
  let o = es.start + 3;
  if (flags & 0x80) o += 2;
  if (flags & 0x40) o += 1 + v.getUint8(o);
  if (flags & 0x20) o += 2;
  const dc = descriptor(v, o, es.end);
  if (!dc || dc.tag !== 0x04) return null;
  if (v.getUint8(dc.start) !== 0x40) return null; // 0x40 = audio MPEG-4 (AAC)
  const dsi = descriptor(v, dc.start + 13, dc.end);
  if (!dsi || dsi.tag !== 0x05 || dsi.end <= dsi.start) return null;
  return new Uint8Array(v.buffer, v.byteOffset + dsi.start, dsi.end - dsi.start).slice();
}

/** Cherche esds dans une entrée mp4a (directement, ou dans « wave » pour QuickTime). */
function findEsds(v: DataView, start: number, end: number): Box | undefined {
  for (const c of children(v, start, end)) {
    if (c.type === 'esds') return c;
    if (c.type === 'wave') {
      const inner = findEsds(v, c.start, c.end);
      if (inner) return inner;
    }
  }
  return undefined;
}

const SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

function ascInfo(asc: Uint8Array): { sampleRate: number; channels: number } | null {
  if (asc.length < 2) return null;
  const a = asc[0] ?? 0;
  const b = asc[1] ?? 0;
  const freqIndex = ((a & 0x07) << 1) | (b >> 7);
  const channels = (b >> 3) & 0x0f;
  const sampleRate = SAMPLE_RATES[freqIndex];
  if (!sampleRate || channels === 0) return null;
  return { sampleRate, channels };
}

function parseTrack(v: DataView, trak: Box): AacTrack | null {
  const mdia = child(v, trak, 'mdia');
  const hdlr = mdia && child(v, mdia, 'hdlr');
  if (!mdia || !hdlr || fourcc(v, hdlr.start + 8) !== 'soun') return null;
  const mdhd = child(v, mdia, 'mdhd');
  if (!mdhd) return null;
  const timescale = v.getUint8(mdhd.start) === 1 ? v.getUint32(mdhd.start + 20) : v.getUint32(mdhd.start + 12);
  const stbl = path(v, mdia, 'minf', 'stbl');
  const stsd = stbl && child(v, stbl, 'stsd');
  if (!stbl || !stsd || timescale === 0) return null;

  // Première description d'échantillon : doit être mp4a
  const entry = children(v, stsd.start + 8, stsd.end)[0];
  if (!entry || entry.type !== 'mp4a') return null;
  const version = v.getUint16(entry.start + 8);
  const extra = version === 1 ? 16 : version === 2 ? 36 : 0;
  const esds = findEsds(v, entry.start + 28 + extra, entry.end);
  const config = esds && parseEsds(v, esds);
  if (!config) return null;
  const info = ascInfo(config);
  if (!info) return null;

  const stsz = child(v, stbl, 'stsz');
  const stsc = child(v, stbl, 'stsc');
  const stts = child(v, stbl, 'stts');
  const stco = child(v, stbl, 'stco') ?? child(v, stbl, 'co64');
  if (!stsz || !stsc || !stts || !stco) return null;

  const fixedSize = v.getUint32(stsz.start + 4);
  const count = v.getUint32(stsz.start + 8);
  const sizeAt = (i: number) => (fixedSize !== 0 ? fixedSize : v.getUint32(stsz.start + 12 + i * 4));

  const is64 = stco.type === 'co64';
  const chunkCount = v.getUint32(stco.start + 4);
  const chunkOffset = (i: number) =>
    is64 ? Number(v.getBigUint64(stco.start + 8 + i * 8)) : v.getUint32(stco.start + 8 + i * 4);

  const stscCount = v.getUint32(stsc.start + 4);
  const runs = Array.from({ length: stscCount }, (_, i) => ({
    firstChunk: v.getUint32(stsc.start + 8 + i * 12) - 1,
    perChunk: v.getUint32(stsc.start + 12 + i * 12),
  }));

  const sttsCount = v.getUint32(stts.start + 4);
  const durations: number[] = [];
  for (let i = 0; i < sttsCount && durations.length < count; i++) {
    const n = v.getUint32(stts.start + 8 + i * 8);
    const d = v.getUint32(stts.start + 12 + i * 8);
    for (let k = 0; k < n && durations.length < count; k++) durations.push(d);
  }

  const samples: AacTrack['samples'] = [];
  let s = 0;
  for (let r = 0; r < runs.length && s < count; r++) {
    const run = runs[r];
    if (!run) break;
    const nextFirst = runs[r + 1]?.firstChunk ?? chunkCount;
    for (let c = run.firstChunk; c < nextFirst && s < count; c++) {
      let offset = chunkOffset(c);
      for (let k = 0; k < run.perChunk && s < count; k++, s++) {
        const size = sizeAt(s);
        samples.push({ offset, size, duration: durations[s] ?? 1024 });
        offset += size;
      }
    }
  }
  if (samples.length === 0) return null;
  return { config, ...info, timescale, skip: editSkip(v, trak, timescale), samples };
}

/** Début du média indiqué par la liste d'édition (amorce de l'encodeur AAC), en secondes. */
function editSkip(v: DataView, trak: Box, timescale: number): number {
  const elst = path(v, trak, 'edts', 'elst');
  if (!elst) return 0;
  const version = v.getUint8(elst.start);
  const count = v.getUint32(elst.start + 4);
  const entry = version === 1 ? 20 : 12;
  for (let i = 0; i < count; i++) {
    const o = elst.start + 8 + i * entry;
    if (o + entry > elst.end) break;
    const mediaTime = version === 1 ? Number(v.getBigInt64(o + 8)) : v.getInt32(o + 4);
    if (mediaTime >= 0) return Math.min(1, mediaTime / timescale);
  }
  return 0;
}

/** Lit la première piste AAC d'un fichier MP4/MOV. null si le fichier n'en a pas ou n'est pas lisible ainsi. */
export async function readAacTrack(blob: Blob): Promise<AacTrack | null> {
  try {
    const moov = await readMoov(blob);
    if (!moov) return null;
    const root: Box = { type: 'moov', start: 8, end: moov.byteLength };
    for (const trak of children(moov, root.start, root.end).filter((b) => b.type === 'trak')) {
      const track = parseTrack(moov, trak);
      if (track) return track;
    }
    return null;
  } catch {
    return null;
  }
}

const READ_BLOCK = 4 * 1024 * 1024;

/** Recopie la piste AAC dans un fichier MP4 audio seul (quelques Mo par minute). */
export async function aacTrackToMp4(blob: Blob, track: AacTrack): Promise<ArrayBuffer> {
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    audio: { codec: 'aac', numberOfChannels: track.channels, sampleRate: track.sampleRate },
    fastStart: 'in-memory',
  });
  const meta: EncodedAudioChunkMetadata = {
    decoderConfig: {
      codec: 'mp4a.40.2',
      numberOfChannels: track.channels,
      sampleRate: track.sampleRate,
      description: track.config,
    },
  };
  const toUs = 1e6 / track.timescale;
  let time = 0;
  let i = 0;
  const { samples } = track;
  while (i < samples.length) {
    // Lecture par blocs de trames contiguës, pour limiter le nombre d'accès au fichier
    const first = samples[i];
    if (!first) break;
    let j = i;
    let end = first.offset;
    while (j < samples.length) {
      const s = samples[j];
      if (!s || s.offset !== end || s.offset + s.size - first.offset > READ_BLOCK) break;
      end = s.offset + s.size;
      j++;
    }
    if (j === i) j = i + 1;
    const last = samples[j - 1] ?? first;
    const bytes = new Uint8Array(await blob.slice(first.offset, last.offset + last.size).arrayBuffer());
    for (let k = i; k < j; k++) {
      const s = samples[k];
      if (!s) continue;
      const rel = s.offset - first.offset;
      const data = bytes.subarray(rel, rel + s.size);
      const duration = s.duration * toUs;
      muxer.addAudioChunkRaw(data, 'key', time, duration, k === 0 ? meta : undefined);
      time += duration;
    }
    i = j;
  }
  muxer.finalize();
  return muxer.target.buffer;
}

/** Vrai si le fichier annonce une piste son (MP4, MOV ou MKV), même dans un format que le navigateur ne lit pas. */
export async function declaresSound(blob: Blob): Promise<boolean> {
  const head = new TextDecoder('latin1').decode(await blob.slice(0, 512 * 1024).arrayBuffer());
  if (head.startsWith('\x1a\x45\xdf\xa3')) return /A_(AC3|EAC3|DTS|TRUEHD|MPEG|AAC|PCM|FLAC|VORBIS|OPUS|ALAC|MS)/.test(head);
  try {
    const moov = await readMoov(blob);
    return moov !== null && new TextDecoder('latin1').decode(moov).includes('soun');
  } catch {
    return false;
  }
}
