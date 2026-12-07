import { join } from 'node:path';
import { FIXTURES, expect, mockWhisper, newProjectWithVideo, test } from './fixtures';

const shot = (name: string) => ({ path: `test-results/screens/${name}.png` });

// Captures de contrôle visuel (ordinateur 1440×900 et téléphone 390×844)
test('captures ordinateur', async ({ page }) => {
  await mockWhisper(page);
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Tes projets' })).toBeVisible();
  await page.screenshot(shot('desktop-home-empty'));
  await page.getByRole('button', { name: 'Créer un projet' }).click();
  await expect(page.getByText('Glisse tes vidéos ici pour commencer')).toBeVisible();
  await page.screenshot(shot('desktop-editor-empty'));
  await page.getByTestId('file-input').setInputFiles(join(FIXTURES, 'sample.mp4'));
  await expect(page.getByTestId('clip-video')).toHaveCount(1, { timeout: 60_000 });
  await page.getByTestId('ruler').click({ position: { x: 150, y: 10 } });
  await page.getByRole('button', { name: 'Textes', exact: true }).click();
  await page.getByTestId('add-text-verset').click();
  await page.waitForTimeout(300);
  await page.screenshot(shot('desktop-editor-text'));

  await page.getByRole('button', { name: 'Sous-titres', exact: true }).click();
  await page.getByRole('button', { name: 'Son des vidéos' }).click();
  await page.getByTestId('generate-subs').click();
  await expect(page.getByTestId('cue').first()).toBeVisible();
  await page.getByTestId('cue').nth(2).getByRole('button', { name: 'Aller' }).click();
  await page.waitForTimeout(300);
  await page.screenshot(shot('desktop-subtitles'));

  await page.getByTestId('clip-video').click();
  await page.getByRole('button', { name: 'Réglages', exact: true }).click();
  await page.waitForTimeout(200);
  await page.screenshot(shot('desktop-crop'));

  await page.keyboard.press('Home');
  await page.getByRole('button', { name: /Enregistrer/ }).click();
  await expect(page.locator('.countdown-num')).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot(shot('desktop-countdown'));
  await expect(page.getByRole('button', { name: 'Arrêter', exact: true })).toBeVisible({ timeout: 6000 });
  await page.waitForTimeout(1500);
  await page.screenshot(shot('desktop-recording'));
  await page.getByRole('button', { name: 'Arrêter', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Garder' })).toBeVisible();
  await page.screenshot(shot('desktop-review'));
  await page.getByRole('button', { name: 'Garder' }).click();
  await expect(page.getByTestId('clip-voice')).toHaveCount(1);

  await page.getByRole('button', { name: 'Exporter la vidéo' }).click();
  await page.screenshot(shot('desktop-export'));
  await page.getByTestId('start-export').click();
  await page.waitForTimeout(700);
  await page.screenshot(shot('desktop-exporting'));
  await expect(page.getByTestId('download-export')).toBeVisible({ timeout: 120_000 });
  await page.screenshot(shot('desktop-export-done'));
  await page.getByRole('button', { name: 'Fermer', exact: true }).click();
  await page.getByRole('button', { name: 'Revenir à la liste des projets' }).click();
  await expect(page.getByRole('heading', { name: 'Tes projets' })).toBeVisible();
  await page.screenshot(shot('desktop-home'));
});

test('captures téléphone', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await mockWhisper(page);
  await page.goto('./');
  await page.screenshot(shot('mobile-home'));
  await newProjectWithVideo(page);
  await page.waitForTimeout(300);
  await page.screenshot(shot('mobile-editor'));
  const tabs = page.getByRole('navigation', { name: 'Outils' });
  await tabs.getByRole('button', { name: 'Médias' }).click();
  await page.screenshot(shot('mobile-videos'));
  await tabs.getByRole('button', { name: 'Textes' }).click();
  await page.screenshot(shot('mobile-textes'));
  await page.getByTestId('add-text-titre').click();
  await tabs.getByRole('button', { name: 'Textes' }).click();
  await page.getByTestId('clip-text').tap();
  await page.screenshot(shot('mobile-text-selected'));
  await page.getByRole('button', { name: /Enregistrer/ }).click();
  await expect(page.getByRole('button', { name: 'Arrêter', exact: true })).toBeVisible({ timeout: 6000 });
  await page.waitForTimeout(800);
  await page.screenshot(shot('mobile-recording'));
  await page.getByRole('button', { name: 'Arrêter', exact: true }).click();
  await page.screenshot(shot('mobile-review'));
  await page.getByRole('button', { name: 'Annuler', exact: true }).click();
  await page.getByRole('button', { name: 'Exporter' }).click();
  await page.screenshot(shot('mobile-export'));
  await page.getByRole('button', { name: 'Fermer', exact: true }).click();
  await page.getByTestId('clip-video').tap();
  await tabs.getByRole('button', { name: 'Réglages' }).click();
  await page.screenshot(shot('mobile-reglages'));
  await context.close();
  expect(errors).toEqual([]);
});

test('captures des options de montage', async ({ page }) => {
  await mockWhisper(page);
  await page.goto('./');
  await page.getByRole('button', { name: 'Créer un projet' }).click();
  const input = page.getByTestId('file-input');
  await input.setInputFiles([join(FIXTURES, 'sample.mp4'), join(FIXTURES, 'photo.jpg'), join(FIXTURES, 'rythme.mp3')]);
  await expect(page.getByTestId('clip-video')).toHaveCount(2, { timeout: 60_000 });
  await expect(page.getByTestId('clip-voice')).toHaveCount(1, { timeout: 60_000 });
  await page.screenshot(shot('options-audio'));
  await page.keyboard.press('Escape');
  await page.screenshot(shot('options-project'));
  await page.getByTestId('clip-voice').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Repérer le rythme' }).click();
  await page.getByTestId('clip-video').nth(1).click();
  await page.getByText('Transition avec le clip précédent').click();
  await page.getByRole('group', { name: 'Transition' }).getByRole('button', { name: 'Fondu', exact: true }).click();
  await page.waitForTimeout(300);
  await page.screenshot(shot('options-clip'));
  await page.getByTestId('ruler').click({ position: { x: 200, y: 10 } });
  await page.getByRole('button', { name: 'Plus d’actions pour « photo »' }).click();
  await page.getByRole('menuitem', { name: 'Poser par-dessus la vidéo' }).click();
  await page.waitForTimeout(300);
  await page.getByTestId('clip-video').first().click({ button: 'right' });
  await page.screenshot(shot('options-menu'));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Textes', exact: true }).click();
  await page.getByTestId('add-text-contour').click();
  await page.waitForTimeout(400);
  await page.screenshot(shot('options-text'));
  await page.getByRole('button', { name: 'Sous-titres', exact: true }).click();
  await page.getByRole('button', { name: 'Son des vidéos' }).click();
  await page.getByTestId('generate-subs').click();
  await page.getByTestId('auto-emphasis').click();
  await page.getByTestId('cue').nth(2).getByRole('button', { name: 'Aller' }).click();
  for (const [id, style] of [['karaoke', 'Karaoké'], ['impact', 'Impact'], ['minimal', 'Discret'], ['bulle', 'Bulles']] as const) {
    await page.getByRole('button', { name: new RegExp(style) }).click();
    await page.waitForTimeout(250);
    await page.screenshot(shot(`options-subs-${id}`));
  }
  await page.getByRole('button', { name: 'Voir « photo » en grand' }).click();
  await page.waitForTimeout(200);
  await page.screenshot(shot('options-preview'));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Exporter la vidéo' }).click();
  await page.getByRole('button', { name: 'Couverture ou image' }).click();
  await page.getByTestId('cover-title').fill('Ta parole est une lampe');
  await page.waitForTimeout(700);
  await page.screenshot(shot('options-cover'));
});
