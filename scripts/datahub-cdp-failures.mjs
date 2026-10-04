// Run through research-cdp-driver.mjs with the isolated Data Hub live QA project.
// Requires its Iris local QA dataset with the checked 150-row v1 and 48-row v2.
// Exercises real errors and queue actions; cleanup is confined to this QA project.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { zipSync, strToU8 } from 'fflate';

export default async function dataHubFailures(page, { shot }) {
  page.setDefaultTimeout(20000);
  await page.reload();
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click({ timeout: 60000 });
  assert((await page.locator('body').innerText()).slice(0, 600).includes('Data Hub live QA'));
  await page.getByRole('button', { name: 'Actions for Iris local QA', exact: true }).waitFor({ timeout: 60000 });
  const screen = () => page.locator('div.absolute.inset-0.z-30').last();
  await page.getByRole('button', { name: /Add data/ }).click();
  await screen().getByRole('button', { name: /From URL/ }).first().click();
  const url = screen().locator('input[type=url]');
  await url.fill('not-a-url');
  await screen().getByRole('button', { name: 'Fetch', exact: true }).click();
  await screen().getByText("That doesn't look like a valid URL.", { exact: true }).waitFor();
  await url.fill('file:///unavailable.csv');
  await screen().getByRole('button', { name: 'Fetch', exact: true }).click();
  await screen().getByText('Only http:// and https:// links are supported.', { exact: true }).waitFor();
  await url.fill('http://localhost:3000/datahub-qa-missing.csv');
  await screen().getByRole('button', { name: 'Fetch', exact: true }).click();
  await screen().getByText(/The server answered 404/).waitFor();
  assert(await screen().getByRole('button', { name: /Continue to confirm/ }).isDisabled());
  console.log('PASS invalid URL, unsupported protocol and real HTTP 404 produce actionable errors without an import');
  await screen().getByRole('button', { name: /^Close —/ }).click();

  const failedName = 'damaged-qa-' + Date.now() + '.dlway';
  await page.getByRole('button', { name: /Add data/ }).click();
  await screen().getByRole('button', { name: /My computer/ }).first().click();
  const failedFile = '.research-validation/datahub-fixtures/' + failedName;
  await fs.writeFile(failedFile, zipSync({ 'manifest.json': strToU8(JSON.stringify({ format: 'wrong-format', formatVersion: 1 })) }, { level: 0 }));
  const failedChooser = page.waitForEvent('filechooser');
  await screen().getByRole('button', { name: 'browse files', exact: true }).click();
  await (await failedChooser).setFiles(failedFile);
  await screen().getByText(/The bundle couldn't be imported/).waitFor();
  await screen().getByRole('button', { name: /^Close —/ }).click();

  await page.getByRole('button', { name: 'Jobs', exact: true }).click();
  await screen().getByText('nothing in flight', { exact: true }).waitFor();
  const failed = screen().locator('div.border-b').filter({ has: page.locator('span[title="' + failedName + '"]') });
  await failed.getByRole('button', { name: 'Retry', exact: true }).click();
  await failed.getByText(/failed · 2 attempts/).waitFor();
  await failed.getByText(/isn't a DLWAY bundle/).first().waitFor();
  console.log('PASS a damaged bundle fails with details and a retry updates the attempt count');
  await screen().getByRole('button', { name: 'Pause queue', exact: true }).click();
  try {
    await screen().getByRole('button', { name: 'Back to DataHub', exact: true }).click();
    await page.getByRole('button', { name: /Add data/ }).click();
    await screen().getByRole('button', { name: /My computer/ }).first().click();
    const filename = 'queued-qa-' + Date.now() + '.dlway';
    const file = '.research-validation/datahub-fixtures/' + filename;
    await fs.writeFile(file, zipSync({ 'manifest.json': strToU8(JSON.stringify({ format: 'wrong-format', formatVersion: 1 })) }));
    const chooser = page.waitForEvent('filechooser');
    await screen().getByRole('button', { name: 'browse files', exact: true }).click();
    await (await chooser).setFiles(file);
    await screen().getByText(filename, { exact: true }).first().waitFor();
    await screen().getByRole('button', { name: /^Close —/ }).click();
    await page.getByRole('button', { name: 'Jobs', exact: true }).click();
    const row = screen().locator('div.border-b').filter({ has: page.locator('span[title="' + filename + '"]') });
    await row.getByRole('button', { name: 'Prioritise', exact: true }).click();
    await row.getByRole('button', { name: 'Remove', exact: true }).click();
    await row.waitFor({ state: 'detached' });
    console.log('PASS pause, prioritise and remove a queued import');
  } finally {
    const resume = screen().getByRole('button', { name: 'Resume queue', exact: true });
    if (await resume.isVisible()) await resume.click();
  }
  await screen().getByRole('button', { name: 'Back to DataHub', exact: true }).click();
  await page.getByRole('button', { name: /^storage/ }).click();
  const storage = page.locator('div.fixed.inset-0.z-50');
  await storage.getByText(/stored for imported datasets/).waitFor();
  await storage.getByRole('button', { name: 'Clean up orphaned files', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await storage.getByRole('button', { name: 'Clean up transform storage', exact: true }).click();
  await storage.getByRole('button', { name: 'View job history', exact: true }).click();
  const gc = screen().locator('div.border-b').filter({ has: page.locator('span[title="Clean up transform storage"]') }).first();
  await gc.getByText(/done ·/).waitFor({ timeout: 60000 });
  await shot('datahub-project-storage-gc');
  console.log('PASS storage usage, cancel global cleanup, complete QA-project transform garbage collection');
  await screen().getByRole('button', { name: 'Back to DataHub', exact: true }).click();
  await page.getByRole('button', { name: 'Actions for Iris local QA', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Profile · columns', exact: true }).click();
  await screen().getByText('48 rows', { exact: true }).waitFor();
  await screen().getByRole('button', { name: 'Versions', exact: true }).click();
  await screen().getByRole('button', { name: 'Compare to v1', exact: true }).waitFor();
  await screen().getByRole('button', { name: 'Compare to v2', exact: true }).waitFor();
  console.log('PASS referenced current and historical transform content remains readable after GC');
  await screen().getByRole('button', { name: 'Back to DataHub', exact: true }).click();
}
