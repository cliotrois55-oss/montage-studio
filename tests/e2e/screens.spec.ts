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
  await context.close();
  expect(errors).toEqual([]);
});
