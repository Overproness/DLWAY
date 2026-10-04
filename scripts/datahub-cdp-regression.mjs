// Run with scripts/research-cdp-driver.mjs against an existing logged-in browser.
// Creates a uniquely named dataset only in a project whose name includes QA.
// Does not reset storage, mock network responses, or read credentials.
import assert from 'node:assert/strict';

export default async function dataHubRegression(page, { shot }) {
  page.setDefaultTimeout(15000);
  await page.reload();
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click({ timeout: 60000 });
  const body = await page.locator('body').innerText();
  assert(/\n[^\n]*\bQA\b[^\n]*\n/.test(body.slice(0, 600)), 'Select an isolated QA project before running this regression.');
  const screen = () => page.locator('div.absolute.inset-0.z-30').last();
  const name = 'Iris regression QA ' + Date.now();
  await page.getByRole('button', { name: /Add data/ }).click();
  await screen().getByRole('button', { name: /My computer/ }).first().click({ timeout: 60000 });
  const chooser = page.waitForEvent('filechooser');
  await screen().getByRole('button', { name: 'browse files', exact: true }).click();
  await (await chooser).setFiles('public/samples/iris.csv');
  await screen().getByText('iris.csv', { exact: true }).first().waitFor();
  // A fresh source waits for parse choices; an existing source offers duplication choices.
  await Promise.race([
    screen().getByRole('button', { name: 'Keep copy', exact: true }).waitFor(),
    screen().getByRole('button', { name: /Import with these settings/ }).waitFor(),
  ]);
  if (await screen().getByRole('button', { name: 'Keep copy', exact: true }).isVisible()) {
    await screen().getByRole('button', { name: 'Keep copy', exact: true }).click();
  } else {
    await screen().getByRole('button', { name: /^,/ }).click();
    await screen().getByLabel('header row').selectOption('1');
    await screen().getByLabel('encoding').selectOption('utf-8');
    const infer = screen().getByRole('switch', { name: 'Infer column types' });
    if (await infer.getAttribute('aria-checked') === 'false') await infer.click();
    await screen().getByRole('button', { name: /Import with these settings/ }).click();
  }
  await screen().getByText(/1 item.*1 ready/).waitFor({ timeout: 60000 });
  await screen().getByRole('button', { name: /Continue to confirm/ }).click();
  const title = screen().locator('input:not([type=file]):visible').first();
  await title.fill(name);
  await title.blur();
  await screen().getByRole('button', { name: /Open dataset/ }).click();
  await screen().getByText('150 rows', { exact: true }).waitFor();
  await screen().getByRole('button', { name: 'Lineage', exact: true }).click();
  const lineage = await screen().innerText();
  assert(lineage.includes('— v1'), 'Imported contents must be the first version.');
  assert(!lineage.includes('— v2'), 'Import must not create a phantom second version.');
  await shot('datahub-import-v1-lineage');
  await screen().getByRole('button', { name: 'Preview', exact: true }).click();
  await screen().getByRole('button', { name: 'Profile dataset', exact: true }).first().click();
  await screen().getByText(/3 duplicate rows/).waitFor({ timeout: 60000 });
  assert((await screen().innerText()).includes('5 columns'));
  console.log('PASS actual Iris import, populated v1 lineage, 150 × 5, three duplicates');
  await screen().getByRole('button', { name: 'Open in Transform', exact: true }).click();
  await screen().getByRole('button', { name: 'Filter Rows', exact: true }).click();
  await screen().getByRole('button', { name: 'Add condition', exact: true }).click();
  await screen().getByRole('combobox').nth(0).click();
  await page.getByRole('option', { name: 'species', exact: true }).click();
  await screen().getByPlaceholder('value', { exact: true }).fill('setosa');
  await screen().getByRole('button', { name: 'Record Deduplication', exact: true }).click();
  await screen().getByRole('tab', { name: 'full', exact: true }).click();
  await screen().getByText('preview is all 48 rows', { exact: false }).waitFor({ timeout: 30000 });
  await screen().getByRole('button', { name: 'Apply & save → v2', exact: true }).click();
  await page.getByText('Transform applied', { exact: true }).waitFor({ timeout: 60000 });
  await screen().getByRole('button', { name: 'Back to DataHub', exact: true }).click();
  await page.getByRole('button', { name: 'Actions for ' + name, exact: true }).click();
  await page.getByRole('menuitem', { name: 'Profile · columns', exact: true }).click();
  await screen().getByText('48 rows', { exact: true }).waitFor();
  await screen().getByRole('button', { name: 'Versions', exact: true }).click();
  await screen().getByRole('button', { name: 'Compare to v1', exact: true }).waitFor();
  await screen().getByRole('button', { name: 'Compare to v2', exact: true }).waitFor();
  await shot('datahub-transform-v2-history');
  console.log('PASS filter + dedup saves exactly 48 rows as v2 and retains v1');
  await screen().getByRole('button', { name: 'Back to DataHub', exact: true }).click();
}
