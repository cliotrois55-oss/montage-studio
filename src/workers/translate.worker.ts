/// <reference lib="webworker" />
import { env, pipeline, type TranslationPipeline } from '@huggingface/transformers';
import type { TranslateMessage, TranslateRequest } from './translateProtocol';

declare const self: DedicatedWorkerGlobalScope;

env.allowLocalModels = false;
env.useBrowserCache = true;

const post = (m: TranslateMessage) => {
  self.postMessage(m);
};

const pipes = new Map<string, Promise<TranslationPipeline>>();

function load(id: string): Promise<TranslationPipeline> {
  let p = pipes.get(id);
  if (!p) {
    p = pipeline('translation', id, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (info) => {
        if (info.status === 'progress_total') post({ type: 'loading', progress: info.progress / 100, loaded: info.loaded, total: info.total });
      },
    });
    pipes.set(id, p);
    p.catch(() => pipes.delete(id));
  }
  return p;
}

self.onmessage = async (ev: MessageEvent<TranslateRequest>) => {
  const { texts, from } = ev.data;
  try {
    const translate = await load(from === 'fr' ? 'Xenova/opus-mt-fr-en' : 'Xenova/opus-mt-en-fr');
    const out: string[] = [];
    for (const [i, text] of texts.entries()) {
      const r = (await translate(text)) as { translation_text: string }[];
      out.push(r[0]?.translation_text ?? '');
      post({ type: 'progress', done: i + 1, total: texts.length });
    }
    post({ type: 'result', texts: out });
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
