import { join } from 'node:path';
import { FIXTURES, expect, test } from './fixtures';

// Test manuel du vrai modèle Whisper (téléchargement ~80 Mo) : REAL_WHISPER=1 npx playwright test whisper-real
test.skip(!process.env.REAL_WHISPER, 'Nécessite le téléchargement du modèle');

test('sous-titres réels en français', async ({ page }) => {
  test.setTimeout(600_000);
  await page.goto('./');
  await page.getByRole('button', { name: 'Créer un projet' }).click();
  await page.getByTestId('file-input').setInputFiles(join(FIXTURES, 'parole-fr.mp4'));
  await expect(page.getByTestId('clip-video')).toHaveCount(1, { timeout: 60_000 });
  await page.getByRole('button', { name: 'Sous-titres', exact: true }).click();
  await page.getByRole('button', { name: 'Son des vidéos' }).click();
  if (process.env.REAL_WHISPER === 'precis') await page.getByLabel('Précision').selectOption('precis');
  await page.getByTestId('generate-subs').click();
  await expect(page.getByTestId('cue').first()).toBeVisible({ timeout: 540_000 });
  const texts = await page.getByTestId('cue').locator('textarea').evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value));
  console.log(texts);
  await expect(page.getByText(/Langue : français/)).toBeVisible();
  const all = texts.join(' ').toLowerCase();
  expect(all).toContain('psaume');
  expect(all).toContain("aujourd'hui");
});
