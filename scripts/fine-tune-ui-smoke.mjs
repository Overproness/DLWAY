// Local browser smoke test for Fine-Tune. Login responses are mocked; no real credentials are used.
//
// A person with no project folder trains a small classifier in the Model Builder; Fine-Tune lists it
// (the model is kept in the browser); they pick a dataset, read the checks, fine-tune it, watch the
// epochs, see the tuned model set against the base, reload, and find both the run and the tuned model
// again — in Fine-Tune and in Deployment. It also tries the Hugging Face side with the Hub stubbed.
//
//   node scripts/fine-tune-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the other
// smoke tests; RESEARCH_THEME=dark runs it in the dark theme. Screenshots land in .research-validation/.
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const origin = new URL(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio/projects').origin;
const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const theme = process.env.RESEARCH_THEME === 'dark' ? 'dark' : 'light';
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: theme });
await context.addCookies([{ name: 'dlway_refresh', value: 'local-ui-test', domain: 'localhost', path: '/' }]);
const page = await context.newPage();
await page.addInitScript(mode => { window.showDirectoryPicker = async () => { throw new DOMException('Test uses browser storage', 'AbortError'); }; try { localStorage.setItem('theme', mode); } catch {} }, theme);
// Signed out: the Hub's own search is used. Answer it from here so the test does not depend on the network.
await page.route('**/api/auth/**', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ authenticated: false, error: 'signed out' }) }));
await page.route('**/api/user/me', route => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
await page.route('https://huggingface.co/api/models**', route => route.fulfill({
  status: 200,
  contentType: 'application/json',
  headers: { 'access-control-allow-origin': '*' },
  body: JSON.stringify([
    { id: 'distilbert/distilbert-base-uncased-finetuned-sst-2-english', pipeline_tag: 'text-classification', downloads: 4200000, likes: 800, tags: [], gated: false },
    { id: 'someone/odd-vision-model', pipeline_tag: 'image-classification', downloads: 1200, likes: 3, tags: [], gated: false },
  ]),
}));
await page.route('https://huggingface.co/api/models/distilbert/**', route => route.fulfill({
  status: 200,
  contentType: 'application/json',
  headers: { 'access-control-allow-origin': '*' },
  body: JSON.stringify({ id: 'distilbert/distilbert-base-uncased-finetuned-sst-2-english', pipeline_tag: 'text-classification', tags: ['transformers', 'license:apache-2.0'], safetensors: { total: 66955010 }, config: { model_type: 'distilbert' }, gated: false }),
}));
const failures = [];
page.on('pageerror', error => failures.push(error.message));
page.on('console', message => { if (message.type() === 'error' && !/401|Unauthorized|Failed to load resource/.test(message.text())) console.log('Browser console: ' + message.text().slice(0, 300)); });

const shot = name => page.screenshot({ path: `.research-validation/fine-tune-${name}${theme === 'dark' ? '-dark' : ''}.png` });
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const dialog = () => page.getByRole('dialog');
const dock = () => page.getByRole('tabpanel', { name: /^(Run|Resources|Problems|Code)$/ });
const layer = title => page.locator('.react-flow__node', { hasText: title });
const nl = String.fromCharCode(10);

/** A three-class table with a clear signal: 90 rows, sorted by class the way a CSV usually arrives. */
function irisLikeCsv() {
  const rows = ['sepal_length,sepal_width,petal_length,petal_width,species'];
  const classes = [['setosa', [5.0, 3.4, 1.5, 0.2]], ['versicolor', [5.9, 2.8, 4.3, 1.3]], ['virginica', [6.6, 3.0, 5.6, 2.0]]];
  let seed = 7;
  const noise = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed / 2147483648 - 0.5) * 0.6; };
  for (const [name, means] of classes) for (let i = 0; i < 30; i++) rows.push([...means.map(mean => (mean + noise()).toFixed(2)), name].join(','));
  return rows.join(nl);
}
/** About 3 MB of rows — past the size the Data Hub keeps in memory, so it is read in pages. */
function bigCsv() {
  const rows = ['sepal_length,sepal_width,petal_length,petal_width,species'];
  const classes = [['setosa', [5.0, 3.4, 1.5, 0.2]], ['versicolor', [5.9, 2.8, 4.3, 1.3]], ['virginica', [6.6, 3.0, 5.6, 2.0]]];
  for (let i = 0; i < 90000; i++) { const [name, means] = classes[i % 3]; rows.push([...means.map((mean, k) => (mean + ((i * (k + 3)) % 7) / 20).toFixed(2)), name].join(',')); }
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

try {
  await page.goto(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio/projects');
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await page.getByRole('dialog').getByRole('button').filter({ hasText: /empty|blank/i }).first().click();
  await page.getByRole('button', { name: 'Model Builder', exact: true }).waitFor({ timeout: 60000 });

  // ── Nothing to tune yet: the screen says what it needs ────────────────────
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).click();
  await page.getByRole('heading', { name: 'Fine-Tune', exact: true }).waitFor({ timeout: 60000 });
  await page.getByText(/No trained models in this project yet/).waitFor();
  await page.getByText(/Nothing has been fine-tuned in this project yet/).waitFor();

  // ── Train a model in the Model Builder, with no project folder ────────────
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.locator('input[type="file"][multiple][accept]:not([webkitdirectory])').first().setInputFiles({ name: 'iris_like.csv', mimeType: 'text/csv', buffer: Buffer.from(irisLikeCsv()) });
  await page.getByText('iris_like', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);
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
  await dialog().getByLabel('Epochs', { exact: true }).fill('12');
  await dialog().getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  if (await dialog().getByRole('button', { name: 'Train anyway', exact: true }).count()) await dialog().getByRole('button', { name: 'Train anyway', exact: true }).click();
  await dock().getByRole('log').getByText(/Run complete/).waitFor({ timeout: 180000 });
  await page.getByText(/kept in this browser/).first().waitFor({ timeout: 15000 });
  const trainLog = await dock().innerText();
  expectThat(!/skipped — no project folder/.test(trainLog), 'The run should not say that it skipped saving the model.');

  // ── Fine-Tune lists it ────────────────────────────────────────────────────
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).click();
  const models = page.getByRole('list', { name: 'Trained models' });
  await models.getByRole('button', { name: /my-model/ }).waitFor({ timeout: 15000 });
  await models.getByRole('button', { name: /my-model/ }).click();
  await page.getByText('Runs in this browser', { exact: true }).waitFor();

  // The table is offered, with its row count. (Which datasets are hidden, and why, is covered by unit tests.)
  const options = await page.getByLabel('Dataset', { exact: true }).locator('option').allInnerTexts();
  expectThat(options.some(text => /iris_like\.csv · 90 rows/.test(text)), 'The table should be offered with its rows: ' + options.join(' | '));
  await page.getByLabel('Dataset', { exact: true }).selectOption({ label: options.find(text => /iris_like/.test(text)) });

  // ── The checks say how the rows are used, before anything runs ────────────
  const checks = page.getByRole('list', { name: 'Checks' });
  await checks.getByText(/held out at random from every class/).waitFor();
  const start = page.getByRole('button', { name: 'Start fine-tuning', exact: true });
  expectThat(await start.isEnabled(), 'Start should be on once a model and a dataset fit.');
  await shot('setup');

  await page.getByLabel('Epochs (at most)', { exact: true }).fill('6');
  await page.getByLabel('Name of the tuned model', { exact: true }).fill('my-model-tuned');

  // ── Fine-tune it ──────────────────────────────────────────────────────────
  await start.click();
  await page.getByRole('heading', { name: 'my-model-tuned', exact: true }).waitFor({ timeout: 30000 });
  await page.getByText('finished', { exact: true }).waitFor({ timeout: 180000 });
  const result = page.getByRole('heading', { name: 'Result', exact: true });
  await result.waitFor();
  await page.getByText('Validation loss', { exact: true }).waitFor();
  await page.getByText(/was saved as a new model/).waitFor();
  await page.setViewportSize({ width: 1440, height: 1700 });
  await page.waitForTimeout(400);
  await shot('result');
  await page.setViewportSize({ width: 1440, height: 1000 });
  const table = await page.locator('table:visible').first().innerText();
  expectThat(/epoch/i.test(table), 'The epochs should be listed.');
  const confusion = await page.getByRole('table', { name: /Tuned model on the validation rows/ }).innerText();
  expectThat(/setosa/.test(confusion) && /virginica/.test(confusion), 'The confusion matrix should name the classes: ' + confusion);

  // The base model is untouched and the tuned one is a second model.
  await page.getByRole('button', { name: 'New fine-tune', exact: true }).first().click();
  const modelNames = await models.getByRole('button').allInnerTexts();
  expectThat(modelNames.filter(text => /my-model/.test(text)).length === 2, 'Two models should be listed now: ' + modelNames.join(' | '));
  const rail = page.getByRole('navigation', { name: 'Fine-tuning runs' });
  await rail.getByRole('button', { name: /^my-model-tuned/ }).waitFor();

  // ── A dataset too large to hold in memory is read when it is chosen ──────
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.locator('input[type="file"][multiple][accept]:not([webkitdirectory])').first().setInputFiles({ name: 'big_iris.csv', mimeType: 'text/csv', buffer: Buffer.from(bigCsv()) });
  await page.getByText('big_iris', { exact: false }).first().waitFor({ timeout: 90000 });
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).click();
  await page.getByRole('navigation', { name: 'Fine-tuning runs' }).getByRole('button', { name: 'New fine-tune', exact: true }).click();
  await models.getByRole('button', { name: /^my-model(?!-)/ }).first().click();
  const withBig = await page.getByLabel('Dataset', { exact: true }).locator('option').allInnerTexts();
  const bigOption = withBig.find(text => /big_iris/.test(text));
  expectThat(!!bigOption && /loads on demand/.test(bigOption), 'The large table should be offered, to be read on demand: ' + withBig.join(' | '));
  await page.getByLabel('Dataset', { exact: true }).selectOption({ label: bigOption });
  await checks.getByText(/rows train, .* validate/).waitFor({ timeout: 90000 });
  const bigChecks = await checks.innerText();
  expectThat(/\b(9\d|7\d|8\d),\d{3} rows train/.test(bigChecks), 'The large table should be read in full: ' + bigChecks);
  await page.getByLabel('Epochs (at most)', { exact: true }).fill('1');
  await page.getByLabel('Batch size', { exact: true }).fill('2048');
  await page.getByLabel('Name of the tuned model', { exact: true }).fill('my-model-big');
  await page.getByRole('button', { name: 'Start fine-tuning', exact: true }).click();
  await page.getByRole('heading', { name: 'my-model-big', exact: true }).waitFor({ timeout: 30000 });
  await page.getByText('finished', { exact: true }).waitFor({ timeout: 240000 });

  // ── Reload: the run, and the tuned model, are still there ────────────────
  await page.waitForTimeout(1200);
  await page.goto(new URL('/studio/fine-tune', origin).href);
  await page.getByRole('heading', { name: 'Fine-Tune', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('navigation', { name: 'Fine-tuning runs' }).getByRole('button', { name: /^my-model-tuned/ }).waitFor({ timeout: 30000 });
  await page.getByRole('list', { name: 'Trained models' }).getByRole('button', { name: /^my-model-tuned/ }).waitFor({ timeout: 30000 });
  await page.getByRole('navigation', { name: 'Fine-tuning runs' }).getByRole('button', { name: /^my-model-tuned/ }).click();
  await page.getByRole('heading', { name: 'Result', exact: true }).waitFor();
  await page.getByText('Validation loss', { exact: true }).waitFor();

  // …and in Deployment.
  await page.getByRole('button', { name: 'Use in Deployment', exact: true }).click();
  await page.getByText('my-model-tuned', { exact: false }).first().waitFor({ timeout: 30000 });

  // ── The Hugging Face side, signed out: the Hub is asked directly ──────────
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).click();
  await page.getByRole('navigation', { name: 'Fine-tuning runs' }).getByRole('button', { name: 'New fine-tune', exact: true }).click();
  await page.getByRole('tab', { name: 'Hugging Face Hub', exact: true }).click();
  await page.getByPlaceholder('Search Hugging Face models…').fill('distilbert');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByText('distilbert-base-uncased-finetuned-sst-2-english').first().waitFor({ timeout: 15000 });
  expectThat(!(await page.getByText(/Sign in is required/).count()), 'A signed-out search should not ask for a sign-in.');
  await page.getByRole('button', { name: /distilbert-base-uncased-finetuned/ }).click();
  await page.getByText('Exported, not run', { exact: true }).waitFor();
  // What the Hub says about the model is shown beside it.
  await page.getByTitle('Licence', { exact: true }).getByText('apache-2.0').waitFor({ timeout: 15000 });
  await page.getByTitle('Architecture', { exact: true }).getByText('distilbert').waitFor();
  await page.getByTitle(/Total parameters/).getByText(/67M parameters/).waitFor();
  await page.getByLabel('Dataset', { exact: true }).selectOption({ label: options.find(text => /iris_like/.test(text)) });
  await page.getByRole('heading', { name: 'Script settings', exact: true }).waitFor();
  // Picking the label column "None" is possible, and a task without labels hides it.
  await page.getByLabel('Task', { exact: true }).selectOption('text-generation');
  expectThat((await page.getByLabel('Label column', { exact: true }).count()) === 0, 'Text generation has no label column.');
  await page.getByLabel('Task', { exact: true }).selectOption('text-classification');
  await page.getByLabel('Label column', { exact: true }).selectOption('');
  await page.getByText(/Choose the column that holds the labels/).waitFor();
  await page.getByLabel('Label column', { exact: true }).selectOption('species');
  const script = await page.locator('pre code').first().innerText();
  expectThat(/MODEL_ID = "distilbert\/distilbert-base-uncased-finetuned-sst-2-english"/.test(script) && /LABEL_COLUMN = "species"/.test(script), 'The script should name the model and the label column.');
  expectThat(/target_modules=\["q_lin","v_lin"\]/.test(script), 'LoRA should adapt the distilbert attention layers.');
  // Previewing records nothing; exporting does.
  const before = await page.getByRole('navigation', { name: 'Fine-tuning runs' }).getByRole('button').count();
  await page.getByRole('button', { name: 'Add to project', exact: true }).click();
  await page.getByText('Fine-tuning bundle added to the project').waitFor();
  await page.waitForTimeout(500);
  const after = await page.getByRole('navigation', { name: 'Fine-tuning runs' }).getByRole('button').count();
  expectThat(after === before + 1, `Exporting should add one run to the list (${before} → ${after}).`);
  await shot('hub');
  // The notebook is a download of the same script.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Notebook (.ipynb)', exact: true }).click()]);
  expectThat(/\.ipynb$/.test(download.suggestedFilename()), 'The notebook should be an .ipynb file: ' + download.suggestedFilename());
  const notebook = JSON.parse(await (await import('node:fs/promises')).readFile(await download.path(), 'utf8'));
  expectThat(notebook.nbformat === 4 && notebook.cells.length === 4, 'The notebook should have four cells.');
  expectThat(notebook.cells[3].source.join('').includes('MODEL_ID = "distilbert/distilbert-base-uncased-finetuned-sst-2-english"'), 'The notebook should carry the script.');
  await page.waitForTimeout(500);
  const afterNotebook = await page.getByRole('navigation', { name: 'Fine-tuning runs' }).getByRole('button').count();
  expectThat(afterNotebook === after, 'Exporting the same script again should not add another run (' + after + ' → ' + afterNotebook + ').');

  console.log('Fine-Tune: nothing to tune → kept model listed → checks → fine-tune → result → reload → Deployment → Hugging Face script (signed out) passed.');
} finally {
  await browser.close();
  console.log('Page errors:', JSON.stringify([...new Set(failures)]));
}
