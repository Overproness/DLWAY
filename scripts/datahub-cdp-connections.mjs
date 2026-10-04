// Read-only regression against the existing isolated live QA project and its
// saved PostgreSQL imports. Never imports a table or submits a database write.
import assert from 'node:assert/strict';

export default async function dataHubConnections(page, { shot }) {
  page.setDefaultTimeout(20000);
  const screen = () => page.locator('div.absolute.inset-0.z-30').last();
  await page.reload();
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click({ timeout: 60000 });
  await page.getByRole('button', { name: 'Actions for Iris local QA', exact: true }).waitFor({ timeout: 60000 });
  assert((await page.locator('body').innerText()).slice(0, 600).includes('Data Hub live QA 2026-10-04'));
  const imports = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('dlway-studio');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const read = store => new Promise((resolve, reject) => {
      const req = db.transaction(store).objectStore(store).getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      const projects = await read('projects');
      const project = projects.find(p => p.name === 'Data Hub live QA 2026-10-04');
      if (!project) throw new Error('The isolated QA project is required.');
      const versions = new Map((await read('versions')).map(v => [v.id, v]));
      return (await read('datasets')).filter(d => d.projectId === project.id && !d.deletedAt).flatMap(d => {
        const ref = versions.get(d.currentVersionId)?.databaseRef;
        return ref?.tableRef && (ref.mode === 'live' || ref.mode === 'snapshot') ? [ref] : [];
      });
    } finally { db.close(); }
  });
  const bindings = [...new Map(imports.map(ref => [JSON.stringify([ref.connectionId, ref.tableRef.engine, ref.tableRef.kind, ref.tableRef.database ?? null, ref.tableRef.schema ?? null, ref.tableRef.name, ref.mode]), ref])).values()];
  const gapminder = bindings.filter(ref => ref.tableRef.name === 'gapminder');
  assert(gapminder.some(ref => ref.mode === 'live') && gapminder.some(ref => ref.mode === 'snapshot'), 'Saved actual Gapminder live and snapshot imports are required.');
  const pgId = gapminder[0].connectionId;
  const expected = bindings.filter(ref => ref.connectionId === pgId).length;
  const card = () => screen().getByText('PostgreSQL · Data Hub QA PostgreSQL', { exact: true }).locator('xpath=../../..');
  async function checkCard() {
    await screen().getByText('PostgreSQL · Data Hub QA PostgreSQL', { exact: true }).waitFor();
    const stat = card().getByText('imported here', { exact: true }).locator('..');
    await page.waitForFunction(({ count }) => [...document.querySelectorAll('span')].some(node => node.children.length === 2 && node.textContent.replace(/\s/g, '').toLowerCase() === count + 'importedhere'), { count: String(expected) });
    assert.equal((await stat.innerText()).replace(/\s/g, '').toLowerCase(), expected + 'importedhere');
  }
  await page.getByRole('button', { name: 'Connections', exact: true }).first().click();
  await checkCard();
  await shot('datahub-connection-import-count-after-reload');
  await card().getByRole('button', { name: 'Browse tables →', exact: true }).click();
  await screen().getByRole('button', { name: /^gapminder\s+table/ }).click();
  await screen().getByText('✓ imported', { exact: true }).waitFor();
  await screen().getByRole('button', { name: 'snapshot', exact: true }).click();
  await screen().getByText('✓ imported', { exact: true }).waitFor();
  assert.equal(await screen().getByRole('button', { name: /^Import as (live|snapshot) dataset$/ }).count(), 0);
  await shot('datahub-connection-saved-snapshot-flag');
  await screen().getByRole('button', { name: 'Back to DataHub', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Connections', exact: true }).first().click({ timeout: 60000 });
  await checkCard();
  await screen().getByRole('button', { name: 'Back to DataHub', exact: true }).click();
  console.log(`PASS saved QA PostgreSQL import count ${expected}, live/snapshot flags and two reloads; no imports or writes submitted.`);
}
