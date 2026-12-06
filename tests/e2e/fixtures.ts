import { test as base, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '../fixtures');

/** Chaque test échoue s'il y a la moindre erreur dans la console ou une exception non gérée. */
export const test = base.extend<{ errors: string[] }>({
  errors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
      });
      page.on('pageerror', (err) => {
        errors.push(`pageerror: ${err.message}`);
      });
      await use(errors);
      expect(errors, 'Aucune erreur dans la console').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Doublure du worker Whisper : renvoie des mots horodatés sans télécharger de modèle. */
export async function mockWhisper(page: Page): Promise<void> {
  await page.addInitScript(() => {
    class FakeWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      postMessage(msg: { type: string; audio: Float32Array; language: string | null }) {
        const duration = msg.audio.length / 16000;
        const words = 'Que la grâce et la paix vous soient données de la part de Dieu notre Père'.split(' ');
        const step = Math.min(0.4, duration / words.length);
        const chunks = words.map((text, i) => ({ text: ` ${text}`, timestamp: [i * step, i * step + step * 0.9] }));
        const send = (data: unknown, delay: number) => {
          setTimeout(() => this.onmessage?.({ data } as MessageEvent), delay);
        };
        send({ type: 'loading', progress: 0.5, loaded: 40e6, total: 80e6 }, 10);
        send({ type: 'ready', device: 'wasm' }, 30);
        send({ type: 'transcribing' }, 40);
        send({ type: 'result', text: words.join(' '), chunks, language: msg.language ?? 'fr' }, 120);
      }
      terminate() {}
    }
    (globalThis as unknown as { __MONTAGE_WHISPER_MOCK__: () => FakeWorker }).__MONTAGE_WHISPER_MOCK__ = () => new FakeWorker();
  });
}

/** Crée un projet et importe une vidéo de test. */
export async function newProjectWithVideo(page: Page, file = 'sample.mp4'): Promise<void> {
  await page.goto('./');
  await page.getByRole('button', { name: 'Créer un projet' }).click();
  await page.getByTestId('file-input').setInputFiles(join(FIXTURES, file));
  await expect(page.getByTestId('clip-video')).toHaveCount(1, { timeout: 60_000 });
}
