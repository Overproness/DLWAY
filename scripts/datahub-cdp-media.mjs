// Generate files with datahub-qa-fixtures.mjs --coco8 --media, then run through
// research-cdp-driver.mjs. Imports only into the existing isolated Data Hub QA project.
import assert from 'node:assert/strict';

export default async function dataHubMedia(page, { shot }) {
  page.setDefaultTimeout(20000);
  await page.reload();
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click({ timeout: 60000 });
  assert((await page.locator('body').innerText()).slice(0, 600).includes('Data Hub live QA 2026-10-04'));
  await page.getByRole('button', { name: 'Actions for Iris local QA', exact: true }).waitFor({ timeout: 60000 });
  const screen = () => page.locator('div.absolute.inset-0.z-30').last();
  await page.getByRole('button', { name: /Add data/ }).click();
  await screen().getByRole('button', { name: /My computer/ }).first().click();
  const chooser = page.waitForEvent('filechooser');
  await screen().getByRole('button', { name: 'browse files', exact: true }).click();
  await (await chooser).setFiles([
    '.research-validation/datahub-fixtures/viper-actual.mp3',
    '.research-validation/datahub-fixtures/flower-actual.mp4',
    '.research-validation/datahub-fixtures/coco8/README.md',
    'public/samples/research/acceptance-main.pdf',
  ]);
  // Each file must finish import or reach the real duplicate-choice screen.
  await page.waitForFunction(() => {
    const overlays = document.querySelectorAll('div.absolute.inset-0.z-30');
    const text = overlays[overlays.length - 1]?.innerText ?? '';
    return (text.match(/done ✓/g) ?? []).length + (text.match(/\nduplicate\n/g) ?? []).length === 4;
  }, undefined, { timeout: 90000 });
  while (await screen().getByRole('button', { name: 'Keep copy', exact: true }).count()) {
    await screen().getByRole('button', { name: 'Keep copy', exact: true }).first().click();
  }
  await screen().getByText(/4 items.*4 ready/).waitFor({ timeout: 90000 });
  await screen().getByRole('button', { name: /Continue to confirm/ }).click();
  const fields = screen().getByRole('textbox', { name: 'Dataset name', exact: true });
  assert.equal(await fields.count(), 4);
  const originals = await fields.evaluateAll(nodes => nodes.map(n => n.value));
  const expected = ['viper-actual.mp3', 'flower-actual.mp4', 'README.md', 'acceptance-main.pdf'];
  assert.deepEqual([...originals].sort(), [...expected].sort());
  const suffix = ' QA ' + Date.now();
  for (let i = 0; i < originals.length; i++) {
    await fields.nth(i).fill(originals[i] + suffix);
    await fields.nth(i).blur();
  }
  await screen().getByRole('button', { name: 'Done', exact: true }).click();
  for (const [original, columns] of [[expected[0], 12], [expected[1], 12], [expected[2], 6], [expected[3], 7]]) {
    await page.getByRole('button', { name: 'Actions for ' + original + suffix, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Open', exact: true }).click();
    await screen().getByText(/first 1 rows of 1/).waitFor({ timeout: 60000 });
    const content = await screen().innerText();
    assert(content.includes('upload · v1'));
    assert(content.includes(columns + ' columns'));
    if (original.endsWith('.mp3')) {
      assert(content.includes('40.93387755102041'));
      assert(content.includes('44100'));
      assert(content.includes('MPEG 1 Layer 3'));
    }
    if (original.endsWith('.mp4')) {
      assert(content.includes('5.056'));
      assert(content.includes('48000'));
      assert(content.includes('MPEG-4/AAC'));
    }
    if (original === 'README.md') assert(/COCO8/i.test(content));
    if (original.endsWith('.pdf')) {
      assert(content.includes('A small reproducible classifier'));
      assert(content.includes('needs_ocr'));
    }
    await shot('actual-' + original.split('.')[0] + '-preview');
    console.log('PASS ' + original + ': populated v1, 1 × ' + columns + ', checked actual content');
    await screen().getByRole('button', { name: 'Back to DataHub', exact: true }).click();
  }
}
