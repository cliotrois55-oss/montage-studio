/// <reference lib="webworker" />
import { env, pipeline, Tensor, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import { WHISPER_MODELS, type TranscribeRequest, type WhisperModel, type WorkerMessage } from './whisperProtocol';

declare const self: DedicatedWorkerGlobalScope;

env.allowLocalModels = false;
env.useBrowserCache = true;

const post = (m: WorkerMessage) => {
  self.postMessage(m);
};

interface AsrOutput {
  text: string;
  chunks?: { text: string; timestamp: [number, number | null] }[];
}

const pipes = new Map<WhisperModel, Promise<{ asr: AutomaticSpeechRecognitionPipeline; device: 'webgpu' | 'wasm' }>>();

async function hasWebGPU(): Promise<boolean> {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    if (!gpu) return false;
    return (await gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}

function load(model: WhisperModel) {
  let p = pipes.get(model);
  if (!p) {
    p = (async () => {
      const webgpu = await hasWebGPU();
      const device = webgpu ? 'webgpu' : 'wasm';
      const asr: AutomaticSpeechRecognitionPipeline = await pipeline('automatic-speech-recognition', WHISPER_MODELS[model].id, {
        device,
        dtype: webgpu ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
        progress_callback: (info) => {
          if (info.status === 'progress_total') {
            post({ type: 'loading', progress: info.progress / 100, loaded: info.loaded, total: info.total });
          }
        },
      });
      return { asr, device } as const;
    })();
    pipes.set(model, p);
    p.catch(() => pipes.delete(model));
  }
  return p;
}

interface LogitsTensor {
  type: string;
  dims: number[];
  data: ArrayLike<number>;
  to(type: string): LogitsTensor;
}

interface DetectionParts {
  processor: (audio: Float32Array) => Promise<{ input_features: unknown }>;
  model: {
    generation_config: { decoder_start_token_id: number; lang_to_id?: Record<string, number> };
    (inputs: Record<string, unknown>): Promise<{ logits: LogitsTensor }>;
  };
}

/**
 * Détection de la langue (français ou anglais) : transformers.js ne la fait pas et suppose l'anglais.
 * On lit la probabilité des jetons <|fr|> et <|en|> juste après <|startoftranscript|>.
 */
async function detectLanguage(asr: AutomaticSpeechRecognitionPipeline, audio: Float32Array): Promise<'fr' | 'en'> {
  const parts = asr as unknown as DetectionParts;
  const cfg = parts.model.generation_config;
  const fr = cfg.lang_to_id?.['<|fr|>'];
  const en = cfg.lang_to_id?.['<|en|>'];
  if (fr === undefined || en === undefined) return 'fr';
  const { input_features } = await parts.processor(audio.subarray(0, 16000 * 30));
  const decoder_input_ids = new Tensor('int64', BigInt64Array.from([BigInt(cfg.decoder_start_token_id)]), [1, 1]);
  const { logits } = await parts.model({ input_features, decoder_input_ids });
  const l = logits.type === 'float32' ? logits : logits.to('float32');
  const vocab = l.dims[l.dims.length - 1] ?? 0;
  const offset = l.data.length - vocab;
  const pf = l.data[offset + fr] ?? 0;
  const pe = l.data[offset + en] ?? 0;
  return pf >= pe ? 'fr' : 'en';
}

self.onmessage = async (ev: MessageEvent<TranscribeRequest>) => {
  const req = ev.data;
  if (req.type !== 'transcribe') return;
  try {
    const { asr, device } = await load(req.model);
    post({ type: 'ready', device });
    post({ type: 'transcribing' });
    const language = req.language ?? (await detectLanguage(asr, req.audio));
    const out = (await asr(req.audio, {
      task: 'transcribe',
      return_timestamps: 'word',
      chunk_length_s: 30,
      stride_length_s: 5,
      language: language === 'fr' ? 'french' : 'english',
    })) as AsrOutput | AsrOutput[];
    const result = Array.isArray(out) ? out[0] : out;
    const chunks = (result?.chunks ?? []).map((c) => ({ text: c.text, timestamp: c.timestamp }));
    post({ type: 'result', text: result?.text ?? '', chunks, language });
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
