// Actual Iris observations, a string-only semicolon import, then a transformed
// current version and a reloaded Link-it action against the original v1 bytes.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

export default async function dataHubHistoricalLink(page, { artifactDir, shot }) {
  page.setDefaultTimeout(20000);
  const screen = () => page.locator('div.absolute.inset-0.z-30').last();
  await page.reload();
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click({ timeout: 60000 });
  await page.getByRole('button', { name: 'Actions for Iris local QA', exact: true }).waitFor({ timeout: 60000 });
  assert((await page.locator('body').innerText()).slice(0, 600).includes('Data Hub live QA 2026-10-04'));
  const stamp = Date.now();
  const name = 'Iris historical link QA ' + stamp;
  const file = path.join(artifactDir, 'iris-historical-qa.csv');
  const lines = (await fs.readFile('public/samples/iris.csv', 'utf8')).trim().split(/\r?\n/);
  // Vary only line endings, so this run's raw bytes are unique without changing
  // any observations or relying on another dataset's current matching content.
  const csv = lines.map((line, i) => line.split(',').map(value => '"' + value.replaceAll('"', '""') + '"').join(';') + ((BigInt(stamp) >> BigInt(i)) & 1n ? '\r\n' : '\n')).join('');
  await fs.writeFile(file, csv);
  async function upload() {
    await page.getByRole('button', { name: /Add data/ }).click();
    await screen().getByRole('button', { name: /My computer/ }).first().click();
    const chooser = page.waitForEvent('filechooser');
    await screen().getByRole('button', { name: 'browse files', exact: true }).click();
    await (await chooser).setFiles(file);
  }
  async function confirm(title) {
    await screen().getByText(/1 item.*1 ready/).waitFor({ timeout: 60000 });
    await screen().getByRole('button', { name: /Continue to confirm/ }).click();
    const input = screen().locator('input:not([type=file]):visible').first();
    await input.fill(title);
    await input.blur();
    await screen().getByRole('button', { name: /Open dataset/ }).click();
    await screen().getByText('150 rows', { exact: true }).waitFor();
  }
  await upload();
  await screen().getByRole('button', { name: /Import with these settings/ }).waitFor();
  await screen().getByRole('button', { name: /^;/ }).click();
  const infer = screen().getByRole('switch', { name: 'Infer column types' });
  if (await infer.getAttribute('aria-checked') === 'true') await infer.click();
  await screen().getByRole('button', { name: /Import with these settings/ }).click();
  await confirm(name);
  await screen().getByRole('button', { name: 'Open in Transform', exact: true }).click();
  await screen().getByRole('button', { name: 'Record Deduplication', exact: true }).click();
  await screen().getByRole('tab', { name: 'full', exact: true }).click();
  await screen().getByText('preview is all 147 rows', { exact: false }).waitFor({ timeout: 30000 });
  await screen().getByRole('button', { name: 'Apply & save → v2', exact: true }).click();
  await page.getByText('Transform applied', { exact: true }).waitFor({ timeout: 60000 });
  await screen().getByRole('button', { name: 'Back to DataHub', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click({ timeout: 60000 });
  await page.getByRole('button', { name: 'Actions for ' + name, exact: true }).waitFor({ timeout: 60000 });
  await upload();
  await screen().getByRole('button', { name: 'Link it', exact: true }).click();
  const linkedName = name + ' linked v1';
  await confirm(linkedName);
  await screen().getByRole('button', { name: 'Lineage', exact: true }).click();
  const lineage = await screen().innerText();
  assert(lineage.includes('— v1') && !lineage.includes('— v2'));
  const result = await page.evaluate(async ({ sourceName, linkedName }) => {
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('dlway-studio'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const read = store => new Promise((resolve, reject) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    try {
      const datasets = await read('datasets');
      const versions = await read('versions');
      const trees = await read('trees');
      const source = datasets.find(d => d.name === sourceName);
      const linked = datasets.find(d => d.name === linkedName);
      const initial = versions.find(v => v.datasetId === source.id && v.versionNumber === 1);
      const current = versions.find(v => v.id === source.currentVersionId);
      const copy = versions.find(v => v.id === linked.currentVersionId);
      const asset = v => trees.find(a => a.treeId === v.treeId && a.path === v.primaryAssetPath);
      return { current: current.stats, linked: copy.stats, versionNumber: copy.versionNumber, originalParsedHash: asset(initial)?.parsedTable?.hash, linkedParsedHash: asset(copy)?.parsedTable?.hash };
    } finally { db.close(); }
  }, { sourceName: name, linkedName });
  assert.equal(result.current.rowCount, 147);
  assert.equal(result.linked.rowCount, 150);
  assert.equal(result.linked.columnCount, 5);
  assert.equal(result.versionNumber, 1);
  assert(result.originalParsedHash);
  assert.equal(result.linkedParsedHash, result.originalParsedHash);
  await shot('datahub-historical-link-preserves-v1');
  await screen().getByRole('button', { name: 'Back to DataHub', exact: true }).click();
  console.log('PASS actual Iris string-only semicolon v1 → dedup 147-row v2 → reload → Link original bytes: 150 × 5 at v1 with original parsed content.');
}
