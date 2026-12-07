import { expect, newProjectWithVideo, test } from './fixtures';

// Télécharge le vrai traducteur (≈ 100 Mo) : REAL_TRANSLATE=1 npx playwright test translate-real
test.skip(!process.env.REAL_TRANSLATE, 'Test manuel : lance-le avec REAL_TRANSLATE=1');

const CASES = [
  { srt: 'Que la grâce et la paix|vous soient données|de la part de Dieu notre Père.|Ta parole est une lampe à mes pieds.', expected: /grace|peace/i, second: /lamp/i },
  { srt: 'The Lord is my shepherd,|I shall not want.|Thank you for watching this video.', expected: /Seigneur|Éternel|berger/i, second: /merci/i },
];

for (const c of CASES) {
  test(`traduction réelle : ${c.srt.slice(0, 20)}`, async ({ page }) => {
    test.setTimeout(400_000);
    await newProjectWithVideo(page);
    await page.getByRole('button', { name: 'Sous-titres', exact: true }).click();
    const srt = c.srt.split('|').map((t, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i},900\n${t}\n`).join('\n');
    await page.getByTestId('srt-input').setInputFiles({ name: 'a.srt', mimeType: 'text/plain', buffer: Buffer.from(srt) });
    await expect(page.getByTestId('cue').first()).toBeVisible();
    await page.getByTestId('translate-subs').click();
    const fields = page.getByLabel('Traduction du sous-titre');
    await expect(fields.first()).toHaveValue(/\w/, { timeout: 360_000 });
    const all = (await fields.evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value))).join(' | ');
    console.log(all);
    expect(all).toMatch(c.expected);
    expect(all).toMatch(c.second);
    await page.getByTestId('cue').first().getByRole('button', { name: 'Aller' }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: 'test-results/screens/traduction.png' });
  });
}
