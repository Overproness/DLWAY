// Local browser smoke test for Model Builder. Login responses are mocked; no real credentials are used.
//
// It builds a model the way a person would — template, a box selection copied and pasted, inspector,
// quick add, undo, JSON — reloads, trains it in the browser's TF.js runtime from a page on which the
// Code editor was never mounted,
// stops a run, binds an uploaded dataset, repairs what validation finds, trains on the data, and
// reloads again to see the graph, its name and its settings come back.
//
//   node scripts/model-builder-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the
// Research smoke tests; screenshots land in .research-validation/.
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await context.addCookies([{ name: 'dlway_refresh', value: 'local-ui-test', domain: 'localhost', path: '/' }]);
// The test reads back what a copy put on the clipboard.
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000').origin });
const page = await context.newPage();
await page.addInitScript(() => { window.showDirectoryPicker = async () => { throw new DOMException('Test uses browser storage', 'AbortError'); }; });
await page.route('**/api/auth/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: { id: 'local-ui-test', email: 'test@example.invalid', name: 'Local Test' }, authenticated: true, accessToken: 'test.' + Buffer.from(JSON.stringify({ sub: 'local-ui-test', email: 'test@example.invalid', name: 'Local Test', plan: 'free', exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url') + '.mock', expiresAt: Date.now() + 900000 }) }));
await page.route('**/api/user/me', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'local-ui-test', name: 'Local Test', email: 'test@example.invalid', plan: 'free' }) }));
const failures = [];
page.on('pageerror', error => failures.push(error.message));
page.on('console', message => { if (message.type() === 'error') console.log('Browser console: ' + message.text().slice(0, 300)); });

const shot = name => page.screenshot({ path: `.research-validation/model-builder-${name}.png` });
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const layer = title => page.locator('.react-flow__node', { hasText: title });
const dockTab = name => page.getByRole('tablist', { name: 'Dock' }).getByRole('tab', { name });
const dock = () => page.getByRole('tabpanel', { name: /^(Run|Resources|Problems|Code)$/ });
const dialog = () => page.getByRole('dialog');
const count = async (locator, expected, what) => {
  await page.waitForFunction(([selector, n]) => document.querySelectorAll(selector).length === n, [locator, expected], { timeout: 8000 }).catch(() => {});
  const found = await page.locator(locator).count();
  expectThat(found === expected, `${what}: expected ${expected}, found ${found}.`);
};

/** A small three-class table with a clear signal, so a tiny model learns it in a few epochs. */
function irisLikeCsv() {
  const rows = ['sepal_length,sepal_width,petal_length,petal_width,species'];
  const classes = [['setosa', [5.0, 3.4, 1.5, 0.2]], ['versicolor', [5.9, 2.8, 4.3, 1.3]], ['virginica', [6.6, 3.0, 5.6, 2.0]]];
  let seed = 7;
  const noise = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed / 2147483648 - 0.5) * 0.6; };
  for (let i = 0; i < 150; i++) {
    const [name, means] = classes[i % 3];
    rows.push([...means.map(mean => (mean + noise()).toFixed(2)), name].join(','));
  }
  return rows.join('\n');
}

/** Input(4) → Dense(8) → Dense(2): the smallest model the no-dataset demo run can fit. */
const flatModel = JSON.stringify({
  version: '1.0',
  nodes: [
    { id: 'in', type: 'input', x: 400, y: 40, config: { shape: '4' } },
    { id: 'hidden', type: 'dense', x: 400, y: 120, config: { units: 8, activation: 'relu', use_bias: 'true' } },
    { id: 'out', type: 'dense', x: 400, y: 200, config: { units: 2, activation: 'softmax', use_bias: 'true' } },
  ],
  connections: [
    { id: 'c1', fromNode: 'in', fromPort: 0, toNode: 'hidden', toPort: 0 },
    { id: 'c2', fromNode: 'hidden', fromPort: 0, toNode: 'out', toPort: 0 },
  ],
});

/** Drags across the canvas from its top right to its bottom left, clear of what floats over it and
 *  of its edges (where a selection box starts moving the canvas). */
async function dragAcrossCanvas() {
  const box = await page.locator('.react-flow__pane').boundingBox();
  await page.mouse.move(box.x + box.width - 60, box.y + 46);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 160, box.y + 120, { steps: 4 });
  await page.mouse.move(box.x + 60, box.y + box.height - 60, { steps: 14 });
  await page.mouse.up();
}
const viewportTransform = () => page.locator('.react-flow__viewport').evaluate(element => element.style.transform);
const toolIsOn = async name => (await page.getByRole('button', { name, exact: true }).getAttribute('aria-pressed')) === 'true';

/** Makes an empty project. The Code editor creates projects, and it loads in the background after
 *  the Studio opens; on a dev server that is still compiling it, a request can go unheard. So the
 *  project is asked for until it is open, which is when the sidebar's views unlock. */
async function newEmptyProject() {
  for (let attempt = 1; ; attempt++) {
    await page.getByRole('button', { name: 'New Project', exact: true }).click();
    await page.getByRole('dialog').getByRole('button').filter({ hasText: /empty|blank/i }).first().click();
    if (await page.getByRole('button', { name: 'Model Builder', exact: true }).waitFor({ timeout: 6000 }).then(() => true, () => false)) return;
    expectThat(attempt < 6, 'A new project should open.');
  }
}

async function trainAnyway() {
  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  await dialog().getByRole('button', { name: 'Train anyway', exact: true }).click();
}

try {
  await page.goto(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio');
  await newEmptyProject();
  await page.getByRole('button', { name: 'Model Builder', exact: true }).click();
  await page.getByRole('heading', { name: 'Model Builder', exact: true }).waitFor({ timeout: 30000 });

  // ── An empty canvas, then a template ────────────────────────────────────
  await page.getByRole('heading', { name: 'Design your first model', exact: true }).waitFor();
  expectThat(await page.getByRole('button', { name: 'Generate Code', exact: true }).isDisabled(), 'Generate Code should be off on an empty canvas.');
  await page.getByRole('button', { name: /^Simple CNN/ }).first().click();
  await count('.react-flow__node', 10, 'Template layers');
  await count('.react-flow__edge', 9, 'Template connections');
  await page.getByText('no problems', { exact: true }).waitFor();
  await shot('template');

  // ── Undo and redo ───────────────────────────────────────────────────────
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await count('.react-flow__node', 0, 'Layers after undo');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await count('.react-flow__node', 10, 'Layers after redo');

  // ── The select tool: a box drawn on empty canvas selects; copy and paste carry the layers as JSON ──
  expectThat(await toolIsOn('Select tool'), 'The select tool should be the one a new browser starts with.');
  const restingView = await viewportTransform();
  await dragAcrossCanvas();
  await count('.react-flow__node.selected', 10, 'Layers the selection box touched');
  expectThat((await viewportTransform()) === restingView, 'Drawing a selection box should not move the canvas.');
  await page.getByRole('complementary', { name: 'Selection' }).getByText('10 selected', { exact: true }).waitFor();
  await shot('selection');
  await page.keyboard.press('Control+c');
  await page.getByText(/^Copied 10 layers as JSON/).first().waitFor();
  const copied = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  expectThat(copied.nodes.length === 10 && copied.connections.length === 9, 'A copy should be the selected layers and the connections between them, as model JSON.');
  await page.keyboard.press('Control+v');
  await count('.react-flow__node', 20, 'Layers after a paste');
  await count('.react-flow__edge', 18, 'Connections after a paste');
  await count('.react-flow__node.selected', 10, 'Pasted layers, selected');
  await page.keyboard.press('Control+z');
  await count('.react-flow__node', 10, 'Layers after undoing the paste');
  await count('.react-flow__edge', 9, 'Connections after undoing the paste');
  // A click on one layer of a box selection picks that layer out of it.
  await dragAcrossCanvas();
  await count('.react-flow__node.selected', 10, 'Layers selected again');
  await layer('Flatten').click();
  await count('.react-flow__node.selected', 1, 'Layers selected after a click on one of them');
  await page.getByRole('complementary', { name: 'Flatten properties' }).waitFor();
  await page.getByRole('button', { name: 'Close the inspector', exact: true }).click();
  // The hand moves the canvas instead, and V brings the select tool back.
  await page.keyboard.press('h');
  expectThat(await toolIsOn('Hand tool'), 'H should pick the hand tool.');
  await dragAcrossCanvas();
  expectThat((await viewportTransform()) !== restingView, 'Dragging with the hand should move the canvas.');
  await count('.react-flow__node.selected', 0, 'Layers selected by a drag with the hand');
  await page.keyboard.press('v');
  expectThat(await toolIsOn('Select tool'), 'V should pick the select tool.');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await page.waitForTimeout(400);

  // ── The inspector edits the selected layer; the canvas and the estimate follow ──
  await layer('Conv2D').first().click();
  const inspector = page.getByRole('complementary', { name: 'Conv2D properties' });
  await inspector.waitFor();
  await inspector.getByLabel('Filters', { exact: true }).fill('16');
  await layer('16 · 3×3 · relu').waitFor();
  await inspector.getByRole('radio', { name: 'GELU', exact: true }).click();
  await layer('16 · 3×3 · gelu').waitFor();
  await dockTab(/Resources/).click();
  expectThat((await dock().innerText()).includes('16 · 3×3') === false, 'The resources table lists layers, not their settings.');
  expectThat(/Conv2D/.test(await dock().innerText()) && /Parameters/i.test(await dock().innerText()), 'The resources tab should list layers and the parameter total.');
  await shot('inspector');

  // ── Quick add attaches after the selected layer; Delete removes it; undo restores it ──
  await page.keyboard.press('Control+k');
  await dialog().getByPlaceholder(/Add layer/).fill('batchnorm');
  await dialog().getByText('Connects after Conv2D', { exact: true }).waitFor();
  await page.keyboard.press('Enter');
  await count('.react-flow__node', 11, 'Layers after quick add');
  await count('.react-flow__edge', 10, 'Connections after quick add');
  await page.getByRole('complementary', { name: 'BatchNorm properties' }).waitFor();
  await page.locator('.react-flow__pane').focus().catch(() => {});
  await layer('BatchNorm').click();
  await page.keyboard.press('Delete');
  await count('.react-flow__node', 10, 'Layers after Delete');
  await count('.react-flow__edge', 9, 'Connections after Delete');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await count('.react-flow__node', 11, 'Layers after undoing the delete');
  await count('.react-flow__edge', 10, 'Connections after undoing the delete');

  // ── JSON out and in ─────────────────────────────────────────────────────
  await page.getByRole('button', { name: 'Model JSON', exact: true }).click();
  const exported = JSON.parse(await dialog().getByLabel('Model JSON', { exact: true }).inputValue());
  expectThat(exported.nodes.length === 11 && exported.connections.length === 10, 'The exported JSON should hold the model on the canvas.');
  await dialog().getByRole('tab', { name: 'Import', exact: true }).click();
  await dialog().getByLabel('Model JSON to import', { exact: true }).fill('{ not json');
  await dialog().getByRole('button', { name: 'Load model', exact: true }).click();
  await dialog().getByRole('alert').waitFor();
  await dialog().getByLabel('Model JSON to import', { exact: true }).fill(flatModel);
  await dialog().getByRole('button', { name: 'Load model', exact: true }).click();
  await count('.react-flow__node', 3, 'Layers after import');

  // ── Generated code ──────────────────────────────────────────────────────
  await page.getByRole('button', { name: 'Generate Code', exact: true }).click();
  await dock().getByText('generated_model.js', { exact: true }).waitFor();
  expectThat((await dock().innerText()).includes('tf.layers.dense({ units: 8'), 'The Code tab should show the generated TF.js for the graph.');

  // ── A fresh page load on the builder: the Code editor, which owns the runtimes, is not mounted ──
  await page.waitForTimeout(900);
  await page.reload();
  await page.getByRole('heading', { name: 'Model Builder', exact: true }).waitFor({ timeout: 30000 });
  await count('.react-flow__node', 3, 'Layers restored after a reload');
  expectThat(await page.locator('.monaco-editor').count() === 0, 'The Code editor should not be mounted before the first run.');

  // ── Train with nothing bound: asked first, then run on the editor's runtime, mounted for it ──
  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  await dialog().getByRole('heading', { name: 'No dataset is bound', exact: true }).waitFor();
  await dialog().getByRole('button', { name: 'Train anyway', exact: true }).click();
  await dock().getByRole('log').getByText(/Run complete/).waitFor({ timeout: 120000 });
  const firstRun = await dock().innerText();
  expectThat(/Epoch 10/.test(firstRun), 'The run output should show all ten epochs.');
  expectThat(await dock().getByRole('region', { name: 'Loss' }).locator('svg path').count() > 0, 'The loss curve should be drawn from the run.');
  await page.getByText(/^run complete/).waitFor();
  await shot('run');

  // ── A long run can be stopped ───────────────────────────────────────────
  await page.getByRole('button', { name: 'Training', exact: true }).click();
  await dialog().getByLabel('Epochs', { exact: true }).fill('400');
  await dialog().getByRole('button', { name: 'Done', exact: true }).click();
  await trainAnyway();
  await dock().getByRole('log').getByText(/Epoch 3/).waitFor({ timeout: 120000 });
  await page.getByText('The canvas is locked while this model trains.', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Stop', exact: true }).first().click();
  await dock().getByRole('log').getByText(/Stopped by user/).first().waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: 'Train', exact: true }).first().waitFor();
  await page.getByText(/^stopped/).waitFor();
  await page.getByRole('button', { name: 'Training', exact: true }).click();
  await dialog().getByLabel('Epochs', { exact: true }).fill('12');
  await dialog().getByRole('button', { name: 'Done', exact: true }).click();

  // ── A dataset from the Data Hub ─────────────────────────────────────────
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.locator('input[type="file"][multiple][accept]:not([webkitdirectory])').first().setInputFiles({ name: 'iris_like.csv', mimeType: 'text/csv', buffer: Buffer.from(irisLikeCsv()) });
  await page.getByText('iris_like', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Model Builder', exact: true }).click();
  // An upload becomes the active dataset; the header's menu unbinds and binds it.
  const datasetMenu = page.getByRole('dialog').filter({ hasText: 'Open Data Hub' });
  await page.getByRole('button', { name: /^Dataset: iris_like/ }).click();
  await datasetMenu.getByRole('button', { name: 'Use no dataset', exact: true }).click();
  await page.getByRole('button', { name: 'Dataset: none', exact: true }).waitFor();
  // The choice holds through the project saves an edit causes.
  await page.getByLabel('Model name', { exact: true }).fill('renamed');
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Dataset: none', exact: true }).click();
  await datasetMenu.getByRole('button', { name: /iris_like/ }).click();
  await page.getByRole('button', { name: /^Dataset: iris_like/ }).waitFor();
  await page.getByLabel('Model name', { exact: true }).fill('my-model');
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: /^Dataset: iris_like/ }).waitFor();

  // An Output head on the label column: the final layer no longer fits, and says so with a repair.
  await layer('2 · softmax').click();
  await page.keyboard.press('Control+k');
  await dialog().getByPlaceholder(/Add layer/).fill('output');
  await page.keyboard.press('Enter');
  const head = page.getByRole('complementary', { name: /^Output/ });
  await head.getByLabel('Target column', { exact: true }).selectOption('species');
  await layer('Output · species').getByText(/multi-class/).waitFor();
  await dockTab(/Problems/).click();
  await dock().getByText(/has 2 units, but target “species” needs 3/).waitFor();
  await shot('problems');
  await dock().getByRole('button', { name: 'Set units to 3', exact: true }).click();
  await layer('3 · softmax').waitFor();
  await page.getByText('no problems', { exact: true }).waitFor();

  // ── Train on the data: per-epoch metrics arrive as data, with a validation line ──
  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  await dock().getByRole('log').getByText(/Run complete/).waitFor({ timeout: 180000 });
  const dataRun = await dock().innerText();
  expectThat(/hubData|iris_like/.test(dataRun) || /Epoch 12/.test(dataRun), 'The run should have trained on the bound dataset.');
  expectThat(/Epoch 12/.test(dataRun), 'The dataset run should reach its last epoch.');
  await dock().getByRole('region', { name: 'Accuracy' }).waitFor();
  const lossLegend = await dock().getByRole('region', { name: 'Loss' }).innerText();
  expectThat(/train/.test(lossLegend) && /validation/.test(lossLegend), 'The loss chart should name a train and a validation line.');
  await shot('trained');

  // ── The graph, its name and its settings come back after a reload ────────
  await page.getByLabel('Model name', { exact: true }).fill('iris-mlp');
  await page.waitForTimeout(900);
  await page.reload();
  await page.getByRole('button', { name: 'Model Builder', exact: true }).click();
  await page.getByRole('heading', { name: 'Model Builder', exact: true }).waitFor({ timeout: 30000 });
  await count('.react-flow__node', 4, 'Layers after reload');
  expectThat(await page.getByLabel('Model name', { exact: true }).inputValue() === 'iris-mlp', 'The model name was not restored.');
  await layer('3 · softmax').waitFor();
  await page.getByRole('button', { name: 'Training', exact: true }).click();
  expectThat(await dialog().getByLabel('Epochs', { exact: true }).inputValue() === '12', 'The training settings were not restored.');
  await dialog().getByRole('button', { name: 'Done', exact: true }).click();

  // ── With the Input gone, the dataset suggests one as wide as its feature columns ──
  await layer('Input').first().click();
  await page.keyboard.press('Delete');
  await count('.react-flow__node', 3, 'Layers after deleting the Input');
  await page.getByText(/^Suggested from iris_like/).waitFor();
  await page.getByText('Input · 4', { exact: true }).waitFor();
  await page.getByRole('listitem').filter({ hasText: 'Input · 4' }).getByRole('button', { name: 'Add Input', exact: true }).click();
  await count('.react-flow__node', 4, 'Layers after adding the suggested Input');
  await layer('Input').first().getByText('4', { exact: true }).first().waitFor();
  await shot('suggestion');

  // ── The Code editor, which trained hidden, shows the generated file when opened ──
  await page.getByRole('button', { name: /^Explorer/ }).click();
  await page.getByText('generated_model.js').first().waitFor({ timeout: 30000 });

  console.log('Model Builder template → box selection → copy and paste → hand tool → edit → quick add → undo → JSON → generate → reload → train with the editor never mounted → stop → dataset choice → validation repair → train on data → durable reload passed.');
  console.log('Page errors: ' + JSON.stringify(failures));
  if (failures.length) throw new Error(failures.join('\n'));
} catch (error) {
  console.log((await page.locator('body').innerText()).slice(-5000));
  await shot('failure');
  throw error;
} finally { await browser.close(); }
