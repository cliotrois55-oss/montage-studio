import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { FIXTURES, expect, mockWhisper, newProjectWithVideo, test } from './fixtures';

const fixture = (name: string) => join(FIXTURES, name);

async function importFile(page: Page, name: string): Promise<void> {
  await page.getByTestId('file-input').setInputFiles(fixture(name));
}

async function exportTo(page: Page, name: string): Promise<string> {
  await page.getByTestId('start-export').click();
  await expect(page.getByTestId('download-export')).toBeVisible({ timeout: 150_000 });
  const wait = page.waitForEvent('download');
  await page.getByTestId('download-export').click();
  const file = join(test.info().outputDir, name);
  await (await wait).saveAs(file);
  return file;
}

function probe(file: string) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate:format=duration', '-of', 'json', file]);
  return JSON.parse(out.toString()) as { streams: { codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate: string }[]; format: { duration: string } };
}

/** Couleur moyenne (R, V, B) d'une zone d'une image du fichier, en fractions du cadre. */
function colorAt(file: string, t: number, x: number, y: number): number[] {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `crop=iw/20:ih/20:iw*${x}:ih*${y},scale=1:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [...r.stdout.subarray(0, 3)];
}

/** Valeur d'un curseur React. */
async function slide(page: Page, testId: string, value: number): Promise<void> {
  await page.getByTestId(testId).evaluate((el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

const seekSeconds = async (page: Page, n: number) => {
  await page.getByTestId('timeline-scroll').click({ position: { x: 5, y: 10 } });
  await page.keyboard.press('Home');
  for (let i = 0; i < n; i++) await page.keyboard.press('Shift+ArrowRight');
};

for (const name of ['photo.jpg', 'logo.png', 'photo.bmp', 'photo.tiff', 'photo.heic', 'anime.gif', 'clip.mkv', 'clip.avi', 'clip.wmv', 'clip.webm', 'clip.mpg']) {
  test(`import ${name}`, async ({ page }) => {
    test.skip(!existsSync(fixture(name)), 'fichier absent sur cette machine');
    await page.goto('./');
    await page.getByRole('button', { name: 'Créer un projet' }).click();
    await importFile(page, name);
    await expect(page.getByTestId('clip-video')).toHaveCount(1, { timeout: 90_000 });
    const still = /photo|logo/.test(name);
    await expect(page.getByTestId('clip-video')).toHaveAttribute('aria-label', still ? /4\.0 secondes/ : /(1\.9|2\.0|2\.1) secondes/);
    // Le son est là, même si le navigateur ne sait pas le lire dans ce conteneur
    if (name.startsWith('clip.')) {
      await page.getByTestId('clip-video').click({ button: 'right' });
      await expect(page.getByRole('menuitem', { name: 'Détacher le son' })).toBeVisible();
      await page.keyboard.press('Escape');
    }
    // L'aperçu montre vraiment l'image
    await expect
      .poll(() =>
        page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) => {
          const d = c.getContext('2d')?.getImageData(c.width / 2, c.height / 2, 1, 1).data;
          return d ? (d[0] ?? 0) + (d[1] ?? 0) + (d[2] ?? 0) : 0;
        }),
      )
      .toBeGreaterThan(20);
  });
}

for (const name of ['son.wav', 'son.flac', 'son.ogg', 'son.aiff', 'son.wma', 'son.m4a']) {
  test(`import ${name}`, async ({ page }) => {
    await newProjectWithVideo(page);
    await importFile(page, name);
    await expect(page.getByTestId('music-track').getByTestId('clip-voice')).toHaveAttribute('aria-label', /(1\.9|2\.0|2\.1) secondes/, { timeout: 60_000 });
  });
}

test('photo, incrustation, transition, filtre et export léger en 60 i/s', async ({ page }) => {
  await newProjectWithVideo(page);
  await importFile(page, 'photo.jpg');
  await expect(page.getByTestId('clip-video')).toHaveCount(2, { timeout: 30_000 });
  await page.getByTestId('clip-video').nth(1).click();

  // Transition vers la photo
  await page.getByText('Transition avec le clip précédent').click();
  await page.getByRole('group', { name: 'Transition' }).getByRole('button', { name: 'Fondu', exact: true }).click();
  await expect(page.getByTestId('transition-mark')).toHaveCount(1);

  // Photo en noir et blanc
  await page.getByText('Couleurs', { exact: true }).click();
  await slide(page, 'color-saturation', -1);

  // Un logo vert par-dessus, au début
  await importFile(page, 'logo.png');
  await expect(page.getByTestId('clip-video')).toHaveCount(3, { timeout: 30_000 });
  await page.getByTestId('clip-video').nth(2).click();
  await page.keyboard.press('Delete');
  await seekSeconds(page, 1);
  await page.getByRole('button', { name: 'Plus d’actions pour « logo »' }).click();
  await page.getByRole('menuitem', { name: 'Poser par-dessus la vidéo' }).click();
  await expect(page.getByTestId('clip-overlay')).toHaveCount(1);
  await expect(page.getByTestId('overlay-box')).toBeVisible();

  await page.getByRole('button', { name: 'Exporter la vidéo' }).click();
  await page.getByRole('button', { name: '720p' }).click();
  await page.getByRole('button', { name: '60', exact: true }).click();
  const file = await exportTo(page, 'photo.mp4');
  const v = probe(file).streams.find((s) => s.codec_type === 'video');
  expect([v?.width, v?.height, v?.r_frame_rate]).toEqual([720, 1280, '60/1']);
  expect(Number(probe(file).format.duration)).toBeCloseTo(10, 0);
  // Incrustation verte en haut à droite
  const [r = 0, g = 0, b = 0] = colorAt(file, 2, 0.7, 0.2);
  expect(g).toBeGreaterThan(200);
  expect(r + b).toBeLessThan(120);
  // Photo grise
  const gray = colorAt(file, 8.5, 0.5, 0.5);
  expect(Math.max(...gray) - Math.min(...gray)).toBeLessThan(12);
  expect(gray[0]).toBeGreaterThan(40);
});

test('vitesse, arrêt sur image, détacher le son, passage retiré', async ({ page }) => {
  await newProjectWithVideo(page);
  const clips = page.getByTestId('clip-video');
  await clips.first().click();
  await page.getByText('Vitesse et mouvement').click();
  await page.getByRole('group', { name: 'Vitesses courantes' }).getByRole('button', { name: /2/ }).last().click();
  await expect(clips.first()).toHaveAttribute('aria-label', /(3\.0|1\.5) secondes/);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(clips.first()).toHaveAttribute('aria-label', /6\.0 secondes/);

  // Passage retiré avec I, O, Maj+Suppr
  await seekSeconds(page, 2);
  await page.keyboard.press('i');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('o');
  await expect(page.getByTestId('range-band')).toBeVisible();
  await page.keyboard.press('Shift+Delete');
  await expect(clips).toHaveCount(2);
  await expect(clips.nth(1)).toHaveAttribute('aria-label', /3\.0 secondes/);

  // Clic droit : arrêt sur image puis détacher le son
  await clips.nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Figer l’image ici' }).click();
  await expect(clips).toHaveCount(4, { timeout: 30_000 });
  await clips.first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Détacher le son' }).click();
  await expect(page.getByTestId('clip-voice')).toHaveCount(1);
});

test('retirer les silences', async ({ page }) => {
  await newProjectWithVideo(page, 'pauses.mp4');
  await page.getByTestId('remove-silences').click();
  await expect(page.getByTestId('clip-video')).toHaveCount(3, { timeout: 30_000 });
  const total = await page.getByTestId('clip-video').evaluateAll((els) => els.reduce((s, e) => s + Number(/([\d.]+) secondes/.exec(e.getAttribute('aria-label') ?? '')?.[1] ?? 0), 0));
  expect(total).toBeGreaterThan(2.9);
  expect(total).toBeLessThan(4.2);
});

test('copier, coller, sélection multiple, repères et rythme', async ({ page }) => {
  await newProjectWithVideo(page);
  await page.getByRole('button', { name: 'Textes', exact: true }).click();
  await page.getByTestId('add-text-titre').click();
  await page.getByTestId('clip-text').click();
  await page.keyboard.press('ControlOrMeta+c');
  await seekSeconds(page, 3);
  await page.keyboard.press('ControlOrMeta+v');
  const texts = page.getByTestId('clip-text');
  await expect(texts).toHaveCount(2);
  await texts.first().click();
  await texts.nth(1).click({ modifiers: ['Shift'] });
  await expect(texts.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(texts.nth(1)).toHaveAttribute('aria-pressed', 'true');
  // Les deux se déplacent ensemble
  const before = await Promise.all([texts.first().boundingBox(), texts.nth(1).boundingBox()]);
  const a = before[0];
  if (!a) throw new Error('texte introuvable');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 60, a.y + a.height / 2, { steps: 6 });
  await page.mouse.up();
  const after = await Promise.all([texts.first().boundingBox(), texts.nth(1).boundingBox()]);
  const d = after.map((x, i) => (x?.x ?? 0) - (before[i]?.x ?? 0));
  expect(d[0]).toBeGreaterThan(40);
  expect(d[1]).toBeCloseTo(d[0] ?? 0, 0);
  await page.keyboard.press('Delete');
  await expect(texts).toHaveCount(0);

  await page.keyboard.press('m');
  await expect(page.getByTestId('marker')).toHaveCount(1);
  await importFile(page, 'rythme.mp3');
  await expect(page.getByTestId('clip-voice')).toHaveCount(1, { timeout: 30_000 });
  await page.getByTestId('clip-voice').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Repérer le rythme' }).click();
  await expect(page.getByText(/Rythme trouvé : 1(19|20|21) battements/)).toBeVisible({ timeout: 30_000 });
  expect(await page.getByTestId('beat').count()).toBeGreaterThan(8);
});

test('sous-titres : mots importants, traduction, import SRT', async ({ page }) => {
  await mockWhisper(page);
  await page.addInitScript(() => {
    const g = globalThis as unknown as { __MONTAGE_TRANSLATE_MOCK__: unknown };
    g.__MONTAGE_TRANSLATE_MOCK__ = () => {
      const w = {
        onmessage: null as ((e: { data: unknown }) => void) | null,
        onerror: null,
        postMessage: (m: { texts: string[] }) => {
          setTimeout(() => w.onmessage?.({ data: { type: 'result', texts: m.texts.map(() => 'Grace and peace to you from God our Father and friend') } }), 20);
        },
        terminate: () => undefined,
      };
      return w;
    };
  });
  await newProjectWithVideo(page);
  await page.getByRole('button', { name: 'Sous-titres', exact: true }).click();
  await page.getByRole('button', { name: 'Son des vidéos' }).click();
  await page.getByTestId('generate-subs').click();
  await expect(page.getByTestId('cue').first()).toBeVisible();
  await page.getByTestId('auto-emphasis').click();
  expect(await page.locator('.word-chips button[aria-pressed="true"]').count()).toBeGreaterThan(0);
  const word = page.locator('.word-chips button').first();
  await word.click();
  await expect(word).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('translate-subs').click();
  await expect(page.getByLabel('Traduction du sous-titre').first()).toHaveValue(/Grace/);
  await expect(page.getByRole('button', { name: 'Les deux' })).toHaveAttribute('aria-pressed', 'true');
  for (const style of ['Karaoké', 'Impact', 'Discret', 'Bulles', 'Classique', 'Mot surligné']) await page.getByRole('button', { name: new RegExp(style) }).click();
  await page.getByTestId('srt-input').setInputFiles({ name: 'st.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nBonjour à tous\n') });
  await expect(page.getByTestId('cue')).toHaveCount(1);
  await expect(page.getByTestId('clip-cue')).toContainText('Bonjour à tous');
});

test('couverture avec titre et son seul', async ({ page }) => {
  await newProjectWithVideo(page);
  await page.getByRole('button', { name: 'Exporter la vidéo' }).click();
  await page.getByRole('button', { name: 'Couverture ou image' }).click();
  await page.getByTestId('cover-title').fill('La lampe');
  await expect(page.getByTestId('cover-preview').locator('canvas')).toBeVisible();
  const image = await exportTo(page, 'couverture.jpg');
  expect(probe(image).streams[0]).toMatchObject({ width: 1080, height: 1920 });
  await page.getByRole('button', { name: 'Fermer', exact: true }).click();
  await page.getByRole('button', { name: 'Exporter la vidéo' }).click();
  await page.getByRole('button', { name: 'Son seul' }).click();
  const sound = await exportTo(page, 'son.mp3');
  expect(probe(sound).streams[0]?.codec_name).toBe('mp3');
  expect(Number(probe(sound).format.duration)).toBeCloseTo(6, 0);
});

test('dupliquer, modèle, sauvegarde et restauration', async ({ page }) => {
  await newProjectWithVideo(page);
  await page.getByRole('button', { name: 'Textes', exact: true }).click();
  await page.getByTestId('add-text-titre').click();
  await page.waitForTimeout(900);
  await page.getByRole('button', { name: 'Revenir à la liste des projets' }).click();
  const more = page.getByRole('button', { name: 'Plus d’actions pour « Nouveau projet »' });
  await more.click();
  await page.getByRole('menuitem', { name: 'Dupliquer' }).click();
  await expect(page.getByText('Nouveau projet (copie)')).toBeVisible();

  await more.click();
  await page.getByRole('menuitem', { name: 'Enregistrer comme modèle' }).click();
  await page.getByLabel('Nom du modèle').fill('Mon Reel');
  await page.getByRole('button', { name: 'Enregistrer le modèle' }).click();
  await page.getByRole('button', { name: 'Mon Reel', exact: true }).click();
  await expect(page.getByTestId('clip-text')).toHaveCount(1);
  await expect(page.getByTestId('clip-video')).toHaveCount(0);
  await page.getByRole('button', { name: 'Revenir à la liste des projets' }).click();

  // Sauvegarde, suppression des originaux, restauration
  await page.getByRole('button', { name: 'Plus d’actions pour « Nouveau projet (copie) »' }).click();
  const wait = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Sauvegarder dans un fichier' }).click();
  const file = join(test.info().outputDir, 'copie.montage');
  await (await wait).saveAs(file);
  expect(statSync(file).size).toBeGreaterThan(100_000);
  await page.evaluate(async () => {
    localStorage.clear();
    for (const d of await indexedDB.databases()) if (d.name) indexedDB.deleteDatabase(d.name);
    const root = await navigator.storage.getDirectory();
    await root.removeEntry('media', { recursive: true }).catch(() => undefined);
  });
  await page.reload();
  await expect(page.getByText('Nouveau projet (copie)')).toHaveCount(0);
  await page.getByTestId('restore-input').setInputFiles(file);
  await page.getByRole('button', { name: /^Nouveau projet \(copie\)/ }).click();
  await expect(page.getByTestId('clip-video')).toHaveCount(1);
  await page.getByRole('button', { name: 'Exporter la vidéo' }).click();
  expect(Number(probe(await exportTo(page, 'restaure.mp4')).format.duration)).toBeCloseTo(6, 0);
});

test('voix studio, musique qui s’efface, bruitage et signature', async ({ page }) => {
  await newProjectWithVideo(page, 'pauses.mp4');
  await importFile(page, 'musique.mp3');
  await expect(page.getByTestId('clip-voice')).toHaveCount(1, { timeout: 30_000 });
  await page.keyboard.press('Escape');
  for (const id of ['audio-studioOriginal', 'audio-normalize']) await page.getByTestId(id).check();
  await expect(page.getByTestId('audio-ducking')).toBeChecked();
  await page.getByText('Bruitages', { exact: true }).click();
  await page.getByRole('button', { name: 'Pop', exact: true }).click();
  await expect(page.getByTestId('music-track').getByTestId('clip-voice')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await page.getByText('Signature et logo').click();
  await page.getByTestId('watermark-text').fill('@exemple');
  await page.getByRole('button', { name: 'Exporter la vidéo' }).click();
  const file = await exportTo(page, 'son.mp4');
  // La musique (660 Hz) est plus basse pendant la voix que pendant le long silence
  const music = (from: number) => {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(from), '-t', '0.4', '-i', file, '-af', 'bandpass=f=660:width_type=h:w=60,bandpass=f=660:width_type=h:w=60,volumedetect', '-f', 'null', '-']);
    return Number(/mean_volume: (-?[\d.]+) dB/.exec(r.stderr.toString())?.[1]);
  };
  expect(music(2.0)).toBeGreaterThan(music(3.4) + 4);
});

test('appui long sur téléphone : menu du clip', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await newProjectWithVideo(page);
  const box = await page.getByTestId('clip-video').boundingBox();
  if (!box) throw new Error('clip introuvable');
  const cdp = await context.newCDPSession(page);
  const point = { x: box.x + 60, y: box.y + box.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.waitForTimeout(700);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByTestId('context-menu')).toBeVisible();
  await page.getByRole('menuitem', { name: 'Dupliquer' }).tap();
  await expect(page.getByTestId('clip-video')).toHaveCount(2);
  await context.close();
});
