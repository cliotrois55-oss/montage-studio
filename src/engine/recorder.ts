import { player } from './player';

/** Enregistrement du micro avec niveau en direct. */

export class MicError extends Error {
  constructor(
    message: string,
    readonly help: string,
  ) {
    super(message);
    this.name = 'MicError';
  }
}

export interface MicDevice {
  id: string;
  label: string;
}

export async function listMics(): Promise<MicDevice[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications')
    .map((d, i) => ({ id: d.deviceId, label: d.label || `Micro ${i + 1}` }));
}

function isSafari(): boolean {
  return /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
}

export function micHelp(): string {
  if (isSafari()) return 'Dans Safari : menu Safari › Réglages › Sites web › Microphone, choisis « Autoriser » pour ce site, puis recharge la page.';
  return 'Clique sur l’icône à gauche de l’adresse du site, mets « Micro » sur « Autoriser », puis recharge la page.';
}

function toMicError(e: unknown): MicError {
  const name = e instanceof DOMException ? e.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new MicError('L’accès au micro est refusé.', micHelp());
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return new MicError('Aucun micro n’a été trouvé.', 'Branche un micro ou des écouteurs avec micro, puis réessaie.');
  }
  if (name === 'NotReadableError') {
    return new MicError('Le micro est déjà utilisé par une autre application.', 'Ferme l’application qui utilise le micro (visio, autre onglet), puis réessaie.');
  }
  return new MicError('Le micro n’a pas pu démarrer.', 'Vérifie qu’un micro est branché, puis réessaie.');
}

function pickMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = ['audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m));
}

export class MicSession {
  private stream: MediaStream;
  private analyser: AnalyserNode;
  private source: MediaStreamAudioSourceNode;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private data: Float32Array<ArrayBuffer>;

  private constructor(stream: MediaStream) {
    this.stream = stream;
    const ctx = player.audioContext();
    this.source = ctx.createMediaStreamSource(stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.source.connect(this.analyser);
    this.data = new Float32Array(this.analyser.fftSize);
  }

  static async open(deviceId: string | null, raw: boolean): Promise<MicSession> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new MicError('Ce navigateur ne permet pas d’enregistrer le micro.', 'Utilise Chrome, Edge ou Safari à jour.');
    }
    if (typeof MediaRecorder === 'undefined') {
      throw new MicError('Ce navigateur ne sait pas enregistrer le son.', 'Utilise Chrome, Edge ou Safari à jour.');
    }
    try {
      const ctx = player.audioContext();
      if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
          // Micro brut : le traitement du navigateur, prévu pour les appels, abîme le son des vrais micros
          echoCancellation: !raw,
          noiseSuppression: !raw,
          autoGainControl: !raw,
        },
      });
      return new MicSession(stream);
    } catch (e) {
      throw toMicError(e);
    }
  }

  /** Niveau instantané 0..1 (crête). */
  level(): number {
    this.analyser.getFloatTimeDomainData(this.data);
    let peak = 0;
    for (const v of this.data) {
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    return Math.min(1, peak * 1.4);
  }

  start(): void {
    this.chunks = [];
    const mimeType = pickMime();
    this.recorder = new MediaRecorder(this.stream, mimeType ? { mimeType } : undefined);
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
    this.recorder.start(250);
  }

  get recording(): boolean {
    return this.recorder?.state === 'recording';
  }

  stop(): Promise<Blob> {
    const rec = this.recorder;
    if (!rec || rec.state === 'inactive') return Promise.resolve(new Blob(this.chunks));
    return new Promise((resolve) => {
      rec.onstop = () => {
        resolve(new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' }));
      };
      rec.stop();
    });
  }

  close(): void {
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    this.source.disconnect();
    for (const t of this.stream.getTracks()) t.stop();
  }
}
