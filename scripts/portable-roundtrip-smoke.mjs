// Browser smoke test for reading a native run back: a project folder that the Python runner trained in comes into a real Studio page as a run with a
// model, and that model is what Deployment offers.
//
// The folder is a real one: it is made by the runner. Make it, then run this:
//
//   DLWAY_PYTHON=<python with torch> DLWAY_ROUNDTRIP_KEEP=.research-validation/portable-roundtrip npx vitest run __tests__/portable/roundTrip.test.ts
//   node scripts/portable-roundtrip-smoke.mjs
//
// A headless browser cannot answer showDirectoryPicker, so the folder is put in the page's own private file system (OPFS), whose handle is a
// FileSystemDirectoryHandle like the one a picker returns, and given to the project as its folder (see the shim below for how). From there everything
// is the Studio's own code: the folder service reads it, the run is imported, the model is built with TensorFlow.js on the page's backend and kept in the
// page's model store.
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser; DLWAY_ROUNDTRIP_PROJECT the folder; screenshots land in
// .research-validation/.
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { openSmoke } from './smoke-helpers.mjs';

const projectDir = resolve(process.env.DLWAY_ROUNDTRIP_PROJECT ?? '.research-validation/portable-roundtrip');

/** Every file of the folder as { path, base64 }, with "/" in the paths. */
async function collect(dir, prefix = '') {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await collect(join(dir, entry.name), path)));
    else out.push({ path, base64: (await readFile(join(dir, entry.name))).toString('base64') });
  }
  return out;
}

// Nothing here needs the network (no model is trained in the page), so everything that is not the Studio itself is refused at once: a page that waits for
// a font or a CDN script to answer does not finish loading where those are unreachable.
const offline = async page => { await page.route(url => !['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol.startsWith('http'), route => route.abort()); };
const smoke = await openSmoke({ prefix: 'portable-roundtrip', signedIn: true, routes: offline });
const { page, shot, expectThat } = smoke;
// The first visit to a screen compiles it under `next dev`, which can take a minute.
page.setDefaultTimeout(Number(process.env.SMOKE_TIMEOUT ?? 150000));
const dockTab = name => page.getByRole('tablist', { name: 'Dock' }).getByRole('tab', { name });

// A private-file-system handle cannot be kept in IndexedDB: some Chromium builds crash their whole browser process the moment one that was read back is
// used, and a headless browser has no folder picker to give a real one. So the Studio is handed the live handle in the one place it reads it from: the
// folder is stored as a plain marker, and the marker is read back as the handle held in the page. Everything above that, the folder service, the import,
// TensorFlow.js and the model store, is the Studio's own code. (A live handle is granted, so the permission question is answered by the browser itself.)
await page.addInitScript(() => {
  window.__heldHandles = new Map();
  const result = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'result');
  Object.defineProperty(IDBRequest.prototype, 'result', {
    ...result,
    get() {
      const row = result.get.call(this);
      return row && typeof row === 'object' && row.value && row.value.heldHandle ? { ...row, value: window.__heldHandles.get(row.value.heldHandle) } : row;
    },
  });
});

await smoke.run(async () => {
  const files = await collect(projectDir);
  expectThat(files.some(file => file.path === 'dlway.json'), `${projectDir} has no dlway.json: make it with the command at the top of this file.`);
  expectThat(files.some(file => /^dlway\/runs\/[^/]+\/run\.json$/.test(file.path)), `${projectDir} has no finished run: was the runner's training skipped?`);

  await smoke.goto();
  await smoke.newEmptyProject();

  // The project's folder: the files in OPFS, and the handle stored where the folder service looks for it.
  const projectId = await page.evaluate(async files => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry('portable-roundtrip', { recursive: true }).catch(() => {});
    const folder = await root.getDirectoryHandle('portable-roundtrip', { create: true });
    for (const { path, base64 } of files) {
      const parts = path.split('/');
      let at = folder;
      for (const part of parts.slice(0, -1)) at = await at.getDirectoryHandle(part, { create: true });
      const writable = await (await at.getFileHandle(parts[parts.length - 1], { create: true })).createWritable();
      await writable.write(Uint8Array.from(atob(base64), c => c.charCodeAt(0)));
      await writable.close();
    }
    const id = localStorage.getItem('studio:activeProjectId');
    window.__heldHandles.set('portable-roundtrip', folder);
    const db = await new Promise((resolve, reject) => { const open = indexedDB.open('dlway-studio', 4); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
    await new Promise((resolve, reject) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put({ key: `diskHandle:${id}`, value: { heldHandle: 'portable-roundtrip' } }); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
    db.close();
    return id;
  }, files);
  expectThat(!!projectId, 'The Studio did not say which project is open.');

  // Opening the Runs tab looks in the folder, quietly, and imports the finished run.
  await page.getByRole('button', { name: 'Model Builder', exact: true }).click();
  await dockTab(/Runs/).click();
  const row = page.locator('li button', { hasText: 'native-model' });
  await row.first().waitFor({ timeout: 90000 });
  await shot('imported');
  expectThat((await row.count()) === 1, `Expected one run, found ${await row.count()}.`);
  expectThat(await page.getByText('CPU · Python runner').first().isVisible(), 'The run does not say it was made by the Python runner on the CPU.');
  const badge = await page.locator('span[title^="Trained with PyTorch"]').first().getAttribute('title');
  expectThat(/seed \d+/.test(badge ?? ''), `The place badge does not carry the seed: ${badge}`);
  expectThat(!(await page.getByText('No model was added from this run').count()), 'The run was imported without a model.');

  // Looking again changes nothing.
  await page.getByRole('button', { name: /Check for new runs/ }).click();
  await page.getByText('No new runs in the project folder.').first().waitFor({ timeout: 30000 });
  expectThat((await row.count()) === 1, 'Looking again added the run a second time.');

  // Compare lists what has been scored: the import scored its model on the folder's own data and split, so it is there with the models trained here.
  await dockTab(/Compare/).click();
  await smoke.visibleText('native-model').waitFor({ timeout: 60000 });
  await page.waitForTimeout(2500); // the charts animate in
  await shot('compare');
  // Explain offers every model of the project, the imported one included.
  await dockTab(/Explain/).click();
  await page.waitForTimeout(1500);
  await shot('explain');
  expectThat((await page.locator('select option', { hasText: 'native-model' }).count()) > 0, 'Explain does not offer the imported model.');
  await dockTab(/Runs/).click();

  // Removing the run removes it, and looking again does not bring it back; the tab says so and offers to.
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByRole('button', { name: 'Remove it', exact: true }).click();
  await page.getByText('No runs kept yet').first().waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: /Check for new runs/ }).click();
  await page.getByText(/1 run you removed is still in the project folder/).first().waitFor({ timeout: 30000 });
  expectThat((await row.count()) === 0, 'Looking again brought the removed run back.');
  await shot('removed');
  await page.getByRole('button', { name: /bring it back/ }).click();
  await row.first().waitFor({ timeout: 60000 });
  expectThat((await row.count()) === 1, `Expected the run to come back once, found ${await row.count()}.`);
  await shot('brought-back');

  // The model it made is the model Deployment offers.
  await page.getByRole('button', { name: 'Deploy', exact: true }).click();
  await smoke.visibleText('native-model').waitFor({ timeout: 60000 });
  await shot('deploy');
  console.log('Portable round trip smoke passed: the native run was imported with its model and Deployment offers it.');
}, { dumpPage: true });
