import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { FIXTURES, expect, mockWhisper, newProjectWithVideo, test } from './fixtures';

interface Probe {
  streams: { codec_type: string; codec_name: string; width?: number; height?: number }[];
  format: { duration: string };
}

function probe(file: string): Probe {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration', '-of', 'json', file]);
  return JSON.parse(out.toString()) as Probe;
}

test('import, couper, texte, sous-titres, export MP4', async ({ page }) => {
  await mockWhisper(page);
  await newProjectWithVideo(page);

  // Couper à 2 s (tête de lecture déplacée au clavier : Maj+→ = 1 s)
  await page.getByTestId('timeline-scroll').click({ position: { x: 5, y: 120 } });
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.getByTestId('timecode')).toContainText('00:02:00');
  await page.keyboard.press('s');
  await expect(page.getByTestId('clip-video')).toHaveCount(2);

  // Annuler / rétablir la coupe
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('clip-video')).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(page.getByTestId('clip-video')).toHaveCount(2);

  // Supprimer le second morceau puis annuler
  await page.getByTestId('clip-video').nth(1).click();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('clip-video')).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('clip-video')).toHaveCount(2);

  // Ajouter un texte
  await page.getByRole('button', { name: 'Textes', exact: true }).click();
  await page.getByTestId('add-text-bandeau').click();
  await expect(page.getByTestId('clip-text')).toHaveCount(1);
  const input = page.getByTestId('text-input').first();
  await input.fill('Psaume 23');
  await input.blur();
  await expect(page.getByTestId('clip-text')).toContainText('Psaume 23');

  // Sous-titres depuis le son des vidéos (worker Whisper simulé)
  await page.getByRole('button', { name: 'Sous-titres', exact: true }).click();
  await page.getByRole('button', { name: 'Son des vidéos' }).click();
  await page.getByTestId('generate-subs').click();
  await expect(page.getByTestId('cue').first()).toBeVisible();
  const cues = await page.getByTestId('cue').count();
  expect(cues).toBeGreaterThan(2);
  await expect(page.getByTestId('clip-cue')).toHaveCount(cues);

  // Export
  await page.getByRole('button', { name: 'Exporter la vidéo' }).click();
  await page.getByTestId('start-export').click();
  await expect(page.getByTestId('download-export')).toBeVisible({ timeout: 150_000 });
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('download-export').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('nouveau-projet.mp4');
  const file = join(test.info().outputDir, 'export.mp4');
  await download.saveAs(file);

  const info = probe(file);
  const video = info.streams.find((s) => s.codec_type === 'video');
  const audio = info.streams.find((s) => s.codec_type === 'audio');
  expect(video?.codec_name).toBe('h264');
  expect(video?.width).toBe(1080);
  expect(video?.height).toBe(1920);
  expect(audio?.codec_name).toBe('aac');
  expect(Number(info.format.duration)).toBeGreaterThan(5.9);
  expect(Number(info.format.duration)).toBeLessThan(6.15);
});

test('reprise du projet après rechargement et liste de projets', async ({ page }) => {
  await newProjectWithVideo(page);
  await page.getByRole('textbox', { name: 'Nom du projet' }).fill('Étude Jean 3');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('s');
  await expect(page.getByTestId('clip-video')).toHaveCount(2);
  await expect(page.getByText('Enregistré sur cet appareil')).toBeVisible();

  await page.reload();
  await expect(page.getByTestId('clip-video')).toHaveCount(2);
  await expect(page.getByRole('textbox', { name: 'Nom du projet' })).toHaveValue('Étude Jean 3');

  // Retour à la liste, renommer, supprimer avec confirmation
  await page.getByRole('button', { name: 'Revenir à la liste des projets' }).click();
  await expect(page.getByRole('button', { name: /^Étude Jean 3 Vertical/ })).toBeVisible();
  await page.getByRole('button', { name: 'Renommer « Étude Jean 3 »' }).click();
  await page.getByLabel('Nom du projet').fill('Jean 3:16');
  await page.getByRole('button', { name: 'Renommer', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Jean 3:16 Vertical/ })).toBeVisible();
  await page.getByRole('button', { name: 'Supprimer « Jean 3:16 »' }).click();
  await page.getByRole('button', { name: 'Supprimer le projet' }).click();
  await expect(page.getByText('Aucun projet pour l’instant.')).toBeVisible();
});

test('enregistrement de la voix avec micro simulé', async ({ page }) => {
  await newProjectWithVideo(page);
  await page.keyboard.press('Home');
  await page.getByRole('button', { name: /Enregistrer/ }).click();
  await expect(page.locator('.countdown-num')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Arrêter', exact: true })).toBeVisible({ timeout: 6000 });
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Arrêter', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Garder' })).toBeVisible();
  await page.getByRole('button', { name: 'Réécouter' }).click();
  await page.getByRole('button', { name: 'Garder' }).click();
  await expect(page.getByTestId('clip-voice')).toHaveCount(1);
  // Une deuxième prise devient un second clip
  await page.keyboard.press('Home');
  await page.getByRole('button', { name: /Enregistrer/ }).click();
  await expect(page.getByRole('button', { name: 'Arrêter', exact: true })).toBeVisible({ timeout: 6000 });
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Arrêter', exact: true }).click();
  await page.getByRole('button', { name: 'Garder' }).click();
  await expect(page.getByTestId('clip-voice')).toHaveCount(2);
});

test('micro refusé : message clair', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('refusé', 'NotAllowedError'));
  });
  await newProjectWithVideo(page);
  await page.getByRole('button', { name: /Enregistrer/ }).click();
  await expect(page.getByText('L’accès au micro est refusé.')).toBeVisible();
  await expect(page.getByText(/Autoriser/)).toBeVisible();
  await context.close();
});

test('clip de moins d’une seconde et projet vide', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Créer un projet' }).click();
  await expect(page.getByRole('button', { name: 'Exporter la vidéo' })).toBeDisabled();
  await page.keyboard.press('s');
  await page.keyboard.press(' ');
  await page.getByTestId('file-input').setInputFiles(join(FIXTURES, 'short.mp4'));
  await expect(page.getByTestId('clip-video')).toHaveCount(1, { timeout: 60_000 });
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('s');
  await expect(page.getByTestId('clip-video')).toHaveCount(2);
  await page.keyboard.press(' ');
  await page.waitForTimeout(1200);
  await expect(page.getByTestId('timecode')).toContainText('00:00:24 /');
});

test('annulation de l’export', async ({ page }) => {
  await newProjectWithVideo(page);
  await page.getByRole('button', { name: 'Exporter la vidéo' }).click();
  await page.getByTestId('start-export').click();
  await expect(page.getByTestId('cancel-export')).toBeVisible();
  await page.waitForTimeout(300);
  await page.getByTestId('cancel-export').click();
  await expect(page.getByTestId('start-export')).toBeVisible();
});

for (const mode of ['audio', 'tout'] as const) {
  test(`export de repli ffmpeg.wasm (${mode === 'audio' ? 'sans encodeur AAC' : 'sans WebCodecs'})`, async ({ page }) => {
    await page.addInitScript((m) => {
      const g = globalThis as unknown as Record<string, boolean>;
      g.__MONTAGE_NO_AAC__ = true;
      if (m === 'tout') g.__MONTAGE_NO_WEBCODECS__ = true;
    }, mode);
    await newProjectWithVideo(page, 'short.mp4');
    await page.getByRole('button', { name: 'Réglages', exact: true }).click();
    await page.getByRole('button', { name: '1:1' }).click();
    await page.getByRole('button', { name: 'Exporter la vidéo' }).click();
    await page.getByTestId('start-export').click();
    await expect(page.getByTestId('download-export')).toBeVisible({ timeout: 170_000 });
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('download-export').click();
    const file = join(test.info().outputDir, 'export.mp4');
    await (await downloadPromise).saveAs(file);
    const info = probe(file);
    const video = info.streams.find((s) => s.codec_type === 'video');
    expect(video?.codec_name).toBe('h264');
    expect(video?.width).toBe(1080);
    expect(video?.height).toBe(1080);
    expect(info.streams.find((s) => s.codec_type === 'audio')?.codec_name).toBe('aac');
    expect(Number(info.format.duration)).toBeGreaterThan(0.7);
    expect(Number(info.format.duration)).toBeLessThan(0.95);
  });
}

test('import d’un MOV HEVC d’iPhone avec conversion', async ({ page }) => {
  await page.addInitScript(() => {
    (globalThis as unknown as Record<string, boolean>).__MONTAGE_FORCE_CONVERT__ = true;
  });
  await page.goto('./');
  await page.getByRole('button', { name: 'Créer un projet' }).click();
  await page.getByTestId('file-input').setInputFiles(join(FIXTURES, 'iphone-hevc.mov'));
  await expect(page.getByText('Conversion au format compatible')).toBeVisible();
  await expect(page.getByTestId('clip-video')).toHaveCount(1, { timeout: 120_000 });
  await expect(page.getByText('720×1280')).toBeVisible();
});

test('fichier ni vidéo ni son refusé avec explication', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Créer un projet' }).click();
  await page.getByTestId('file-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('bonjour') });
  await expect(page.getByText('« notes.txt » n’est ni une vidéo, ni une photo, ni un son.')).toBeVisible();
});

test('rogner, réordonner, recadrer et placer un texte à la souris', async ({ page }) => {
  await newProjectWithVideo(page);
  // Deux clips : 0–2 s et 2–6 s
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('s');
  const clips = page.getByTestId('clip-video');
  await expect(clips).toHaveCount(2);
  await expect(clips.nth(0)).toHaveAttribute('aria-label', /2\.0 secondes/);

  // Rogner la fin du premier clip de 60 px vers la gauche
  const first = await clips.nth(0).boundingBox();
  if (!first) throw new Error('clip introuvable');
  await page.mouse.move(first.x + first.width - 3, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(first.x + first.width - 63, first.y + first.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(clips.nth(0)).not.toHaveAttribute('aria-label', /2\.0 secondes/);
  // Un seul Ctrl+Z annule tout le rognage
  await page.keyboard.press('ControlOrMeta+z');
  await expect(clips.nth(0)).toHaveAttribute('aria-label', /2\.0 secondes/);

  // Réordonner : glisser le second clip (4 s) avant le premier
  const second = await clips.nth(1).boundingBox();
  if (!second) throw new Error('clip introuvable');
  await page.mouse.move(second.x + 20, second.y + second.height / 2);
  await page.mouse.down();
  await page.mouse.move(second.x - first.width - 40, second.y + second.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(clips.nth(0)).toHaveAttribute('aria-label', /4\.0 secondes/);
  await expect(clips.nth(1)).toHaveAttribute('aria-label', /2\.0 secondes/);

  // Recadrer : sélectionner le clip sous la tête de lecture puis glisser dans l'aperçu
  await page.keyboard.press('Home');
  await clips.nth(0).click();
  const crop = page.getByLabel(/Recadrage/);
  await expect(crop).toBeVisible();
  const box = await crop.boundingBox();
  if (!box) throw new Error('aperçu introuvable');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Réglages', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remplir le cadre' })).toBeEnabled();

  // Texte : ajouter puis le déplacer dans l'aperçu
  await page.getByRole('button', { name: 'Textes', exact: true }).click();
  await page.getByTestId('add-text-titre').click();
  const overlay = page.getByLabel('Texte : glisse pour le déplacer');
  const tb = await overlay.boundingBox();
  if (!tb) throw new Error('texte introuvable');
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await page.mouse.down();
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2 + 80, { steps: 5 });
  await page.mouse.up();
  const after = await overlay.boundingBox();
  expect(after && after.y).toBeGreaterThan(tb.y + 60);

  // Déplacer le clip texte sur la timeline : il s'aimante sur la fin du premier clip vidéo (4 s)
  const textClip = page.getByTestId('clip-text');
  const tc = await textClip.boundingBox();
  const v1 = await clips.nth(0).boundingBox();
  if (!tc || !v1) throw new Error('clips introuvables');
  await page.mouse.move(tc.x + 30, tc.y + tc.height / 2);
  await page.mouse.down();
  await page.mouse.move(v1.x + v1.width + 4 + 30, tc.y + tc.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByLabel('Début du texte')).toHaveValue('00:04:00');
});

test('au doigt sur téléphone : couper et supprimer', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await newProjectWithVideo(page);
  const rb = await page.getByTestId('ruler').boundingBox();
  const view = await page.getByTestId('timeline-scroll').boundingBox();
  if (!rb || !view) throw new Error('règle introuvable');
  await page.touchscreen.tap(view.x + view.width / 2, rb.y + rb.height / 2);
  await expect(page.getByTestId('timecode')).not.toContainText('00:00:00 /');
  await page.getByTestId('split').tap();
  await expect(page.getByTestId('clip-video')).toHaveCount(2);
  await page.getByTestId('clip-video').nth(1).tap();
  await expect(page.getByTestId('clip-video').nth(1)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Supprimer', exact: true }).tap();
  await expect(page.getByTestId('clip-video')).toHaveCount(1);
  // Cibles tactiles d'au moins 44 px
  const play = await page.getByRole('button', { name: 'Lire' }).boundingBox();
  const split = await page.getByTestId('split').boundingBox();
  expect(play?.height).toBeGreaterThanOrEqual(44);
  expect(split?.height).toBeGreaterThanOrEqual(44);
  await context.close();
  expect(errors).toEqual([]);
});

/** Niveau moyen (dB) de la piste audio d'un fichier, à partir de `from` secondes. */
function level(file: string, from = 0): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(from), '-i', file, '-af', 'volumedetect', '-f', 'null', '-']);
  const m = /mean_volume: (-?[\d.]+) dB/.exec(r.stderr.toString());
  return m?.[1] ? Number(m[1]) : -Infinity;
}

test('import d’une musique MP3 : piste Musique, volume et export', async ({ page }) => {
  await newProjectWithVideo(page);
  await page.getByTestId('file-input').setInputFiles(join(FIXTURES, 'musique.mp3'));
  const music = page.getByTestId('music-track').getByTestId('clip-voice');
  await expect(music).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Ajouter « musique » à la piste Musique' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Musique' })).toBeVisible();

  // Le morceau (10 s) est raccourci à la fin de la vidéo (6 s)
  await expect(music).toHaveAttribute('aria-label', /musique, 6\.0 secondes/);

  // Changer de piste puis revenir
  const trackSwitch = page.getByRole('group', { name: 'Piste du son' });
  await trackSwitch.getByRole('button', { name: 'Voix off' }).click();
  await expect(music).toHaveCount(0);
  await trackSwitch.getByRole('button', { name: 'Musique' }).click();
  await expect(music).toHaveCount(1);

  // Son des vidéos coupé : seule la musique reste dans l'export
  const original = page.getByTestId('volume-original');
  await original.focus();
  await page.keyboard.press('Home');
  await expect(original).toHaveValue('0');

  // Export
  await page.getByRole('button', { name: 'Exporter la vidéo' }).click();
  await page.getByTestId('start-export').click();
  await expect(page.getByTestId('download-export')).toBeVisible({ timeout: 150_000 });
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('download-export').click();
  const file = join(test.info().outputDir, 'musique.mp4');
  await (await downloadPromise).saveAs(file);
  const info = probe(file);
  expect(info.streams.find((s) => s.codec_type === 'audio')?.codec_name).toBe('aac');
  expect(Number(info.format.duration)).toBeLessThan(6.15);
  // La musique est audible, puis baisse en fondu sur la dernière seconde
  const whole = level(file);
  const tail = level(file, 5.6);
  expect(whole).toBeGreaterThan(-40);
  expect(tail).toBeLessThan(whole - 6);
});
