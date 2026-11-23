// Local browser smoke test for the Projects storage manager. Login responses are mocked; no real credentials are used.
//
// A person with no project folder adds two tables with the same file and trains a model, opens Projects, then Storage, and sees
// which modules hold the space and what each item holds and would free. They delete the model (its bytes go), then one of the
// two tables (the file the other still uses stays), and the numbers on screen follow.
//
//   node scripts/storage-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the other smoke tests;
// RESEARCH_THEME=dark runs it in the dark theme. Screenshots land in .research-validation/.
import { openSmoke } from './smoke-helpers.mjs';

// The Studio sends signed-out visitors to the login page, and since the workspace AI policy (lib/ai/policy-client.ts) a request to another site (the
// TF.js script the model trains with) waits for the policy to load. So the smoke signs in and answers the settings route with the default policy.
const normalPolicy = { mode: 'normal', off: [], providerOrigins: [], networkOrigins: [], models: [], gatewayOrigin: null, dailyRequests: 200, dailyTokens: 2000000, revision: 0, version: 1, organizationId: null, role: null, restrictions: { off: [], projects: {} }, controls: { maxRequests: 50, maxTokens: 250000, repairAttempts: 2, sampleRows: 20, sampleBytes: 32768, shareSamples: false, excludedColumns: [], historyDays: 30, memory: false, dailyRequests: 200, dailyTokens: 2000000, disabledDomains: [] }, lockedOff: [], policyVersion: 'smoke' };
const smoke = await openSmoke({
  prefix: 'storage',
  signedIn: true,
  routes: page => page.route('**/api/studio/ai/settings', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ policy: normalPolicy, usage: { requests: 0, tokens: 0, surfaces: {}, costUsd: null } }) })),
});
const { page, theme, shot, expectThat } = smoke;


const dialog = () => page.getByRole('dialog');
const confirm = () => page.getByRole('alertdialog');
const dock = () => page.getByRole('tabpanel', { name: /^(Run|Resources|Problems|Code)$/ });
const layer = title => page.locator('.react-flow__node', { hasText: title });
const nl = String.fromCharCode(10);

function irisLikeCsv() {
  const rows = ['sepal_length,sepal_width,petal_length,petal_width,species'];
  const classes = [['setosa', [5.0, 3.4, 1.5, 0.2]], ['versicolor', [5.9, 2.8, 4.3, 1.3]], ['virginica', [6.6, 3.0, 5.6, 2.0]]];
  let seed = 7;
  const noise = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed / 2147483648 - 0.5) * 0.6; };
  for (const [name, means] of classes) for (let i = 0; i < 30; i++) rows.push([...means.map(mean => (mean + noise()).toFixed(2)), name].join(','));
  return rows.join(nl);
}
const flatModel = JSON.stringify({
  version: '1.0',
  nodes: [
    { id: 'in', type: 'input', x: 400, y: 40, config: { shape: '4' } },
    { id: 'hidden', type: 'dense', x: 400, y: 120, config: { units: 8, activation: 'relu', use_bias: 'true' } },
    { id: 'out', type: 'dense', x: 400, y: 200, config: { units: 3, activation: 'softmax', use_bias: 'true' } },
  ],
  connections: [
    { id: 'c1', fromNode: 'in', fromPort: 0, toNode: 'hidden', toPort: 0 },
    { id: 'c2', fromNode: 'hidden', fromPort: 0, toNode: 'out', toPort: 0 },
  ],
});
const upload = async (name, text) => {
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.locator('input[type="file"][multiple][accept]:not([webkitdirectory])').first().setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
  await page.getByText(name.replace(/\.csv$/, ''), { exact: false }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);
};
/** The rows of the items list, as text, keyed by what is in them. */
const itemRow = (title, kind) => page.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) }).filter(kind ? { hasText: kind } : {}).first();

await smoke.run(async () => {
  await smoke.goto();
  await smoke.newEmptyProject();

  // ── Two tables with the same file, and a trained model ───────────────────
  await upload('iris_like.csv', irisLikeCsv());
  await upload('iris_copy.csv', irisLikeCsv());
  await page.getByRole('button', { name: 'Model Builder', exact: true }).click();
  await page.getByRole('heading', { name: 'Model Builder', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: /Import JSON/ }).first().click();
  await dialog().getByLabel('Model JSON to import', { exact: true }).fill(flatModel);
  await dialog().getByRole('button', { name: 'Load model', exact: true }).click();
  await layer('3 · softmax').waitFor();
  await layer('3 · softmax').click();
  await page.keyboard.press('Control+k');
  await dialog().getByPlaceholder(/Add layer/).fill('output');
  await page.keyboard.press('Enter');
  await page.getByRole('complementary', { name: /^Output/ }).getByLabel('Target column', { exact: true }).selectOption('species');
  await page.getByRole('button', { name: 'Training', exact: true }).click();
  await dialog().getByLabel('Epochs', { exact: true }).fill('4');
  await dialog().getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  if (await dialog().getByRole('button', { name: 'Train anyway', exact: true }).count()) await dialog().getByRole('button', { name: 'Train anyway', exact: true }).click();
  await dock().getByRole('log').getByText(/Run complete/).waitFor({ timeout: 180000 });
  await page.getByText(/^Kept my-model/).first().waitFor({ timeout: 15000 });

  // ── Projects → Storage ────────────────────────────────────────────────────
  await page.getByRole('button', { name: 'Projects', exact: true }).first().click();
  await page.getByRole('tab', { name: 'Storage', exact: true }).click();
  await page.getByRole('heading', { name: 'Where the space goes', exact: true }).waitFor({ timeout: 30000 });
  const modules = page.getByRole('button', { name: /^(Data Hub|Model Builder)/ });
  expectThat(await modules.count() >= 2, 'The modules holding space should be listed.');
  await shot('overview');

  const browserMeter = page.getByRole('meter', { name: 'Browser storage used' });
  if (await browserMeter.count()) expectThat(/used/.test(await browserMeter.innerText()), 'The browser meter should say how much is used.');

  // The two tables hold the same file: each says so, and deleting one frees less than it holds.
  const iris = itemRow('iris_like.csv');
  await iris.waitFor();
  const irisText = await iris.innerText();
  expectThat(/shares files with iris_copy\.csv/.test(irisText), 'The table should say it shares files with its copy: ' + irisText);
  expectThat(/frees/.test(irisText), 'The row should say what deleting it frees: ' + irisText);

  // ── Delete the model ──────────────────────────────────────────────────────
  const model = itemRow('my-model', 'Model artifact'); // the project also has the model's graph, which stays
  await model.waitFor();
  await model.getByRole('button', { name: 'Delete my-model', exact: true }).click();
  await confirm().getByText(/gives back about/).waitFor();
  await shot('confirm-model');
  await confirm().getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByText(/Deleted 1 item/).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(800);
  expectThat(await itemRow('my-model', 'Model artifact').count() === 0, 'The deleted model should be gone from the list.');
  expectThat(await itemRow('my-model', 'Model graph').count() === 1, 'The model graph is a separate item and stays.');

  // ── Delete one of the two tables: the file the other uses stays ──────────
  await itemRow('iris_like.csv').getByRole('button', { name: 'Delete iris_like.csv', exact: true }).click();
  await confirm().getByText(/Files that another item also uses stay/).waitFor();
  await confirm().getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByText(/Deleted 1 item/).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(800);
  expectThat(await itemRow('iris_like.csv').count() === 0, 'The deleted table should be gone from the list.');
  const copyText = await itemRow('iris_copy.csv').innerText();
  expectThat(!/shares files with/.test(copyText), 'The copy should no longer share files with anything: ' + copyText);
  await shot('after');

  // ── A pipeline's package, from Deployment: the link opens the Storage tab on it, and a delete says what it leaves alone ──
  // A package is made by a pipeline run; here the project is given one the way a finished run leaves it (its asset in the project's saved
  // record), so the check is of what Deployment and the manager do with it. Its files are not stored, which the manager says too.
  await page.waitForTimeout(2500); // the project's own writes have landed
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => { const open = indexedDB.open('dlway-studio'); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
    const id = localStorage.getItem('studio:activeProjectId');
    const tx = db.transaction('projects', 'readwrite');
    const project = await new Promise(resolve => { const get = tx.objectStore('projects').get(id); get.onsuccess = () => resolve(get.result); });
    const hash = n => String(n).repeat(64).slice(0, 64);
    const files = [
      { name: 'weekly-playground.html', role: 'browserDemo', hash: hash(1), size: 41000, contentType: 'text/html' },
      { name: 'weekly.dlway-model.json', role: 'modelFile', hash: hash(2), size: 9000, contentType: 'application/json' },
      { name: 'manifest.json', role: 'manifest', hash: hash(3), size: 800, contentType: 'application/json' },
    ];
    project.assets['deployment-config-seeded'] = {
      id: 'deployment-config-seeded', type: 'deploymentConfig', name: 'weekly, package', createdAt: Date.now(), updatedAt: Date.now(), version: 1, status: 'ready', module: 'deployment', inputs: [], outputs: [],
      metadata: { source: 'pipeline', packageHash: hash(3), packageName: 'weekly', targets: ['browserDemo', 'modelFile'], files, modelName: 'my-model', smokeCheck: { status: 'passed', message: 'ok' }, generatedAt: Date.now() },
    };
    tx.objectStore('projects').put(project);
    await new Promise(resolve => { tx.oncomplete = resolve; });
  });
  await page.reload();
  await page.getByRole('button', { name: 'Deployment', exact: true }).waitFor({ timeout: 60000 });
  await smoke.settle(900, 600);
  await page.getByRole('button', { name: 'Deployment', exact: true }).click();
  await smoke.settle(900, 600); // the sidebar widens over the screen's own list while the pointer is on it
  await page.getByRole('button', { name: /^weekly, package\b/ }).click();
  await page.getByRole('heading', { name: 'weekly, package' }).waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: /Manage storage/ }).click();
  await page.getByRole('tab', { name: 'Storage', exact: true }).waitFor({ timeout: 30000 });
  await page.getByText(/^Show \d+ small items? under/).click(); // this one has no files stored, so it is under 1 KB, which the list folds away
  const packageRow = itemRow('weekly, package');
  await page.getByRole('button', { name: /^Deployment\s.*\bitems?$/ }).click(); // the bars list what is in a module when chosen; the package is small
  await packageRow.waitFor({ timeout: 60000 });
  const packageText = await packageRow.innerText();
  expectThat(/Package/.test(packageText) && /browser demo \+ model file/.test(packageText) && /built from my-model/.test(packageText), 'The package should be listed with its targets and its model: ' + packageText);
  await shot('package');
  await packageRow.getByRole('button', { name: 'Delete weekly, package', exact: true }).click();
  await confirm().getByText(/already downloaded from this package/).waitFor();
  await shot('confirm-package');
  await confirm().getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByText(/Deleted 1 item/).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(800);
  expectThat(await itemRow('weekly, package').count() === 0, 'The deleted package should be gone from the list.');

  // The unused-file clean-up (what the Data Hub's old storage dialog did): it asks first, and with nothing left behind says so.
  await page.getByRole('button', { name: 'Clean up unused files', exact: true }).click();
  await confirm().getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Clean up unused files', exact: true }).click();
  await confirm().getByRole('button', { name: 'Clean up', exact: true }).click();
  await page.getByText(/Nothing to clean up|Removed d+ unused file/).first().waitFor({ timeout: 30000 });
  await shot('cleaned-up');

  // Back to Projects and on: the switch is a tab, and the project list is still there.
  await page.getByRole('tab', { name: 'Projects', exact: true }).click();
  await page.getByText(/saved$/).first().waitFor();

  expectThat(smoke.failures.length === 0, 'The page raised errors: ' + smoke.failures.join(' | '));
  console.log('Storage smoke test passed (' + theme + ').');
});
