// Local browser smoke test for the Model Builder ↔ Fine-Tune handoff. Login responses are mocked; no
// real credentials are used.
//
// A person with no project folder trains a small classifier in the Model Builder. The run says what it
// kept and where; from there they go on to Fine-Tune with that model already chosen, tune it, and
// come back to the design it was trained from. Deployment opens with the model chosen too.
//
//   node scripts/builder-handoff-smoke.mjs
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
await page.addInitScript(mode => { window.showDirectoryPicker = async () => { throw new DOMException('Test uses browser storage', 'AbortError'); }; try { localStorage.setItem('theme', mode); } catch { /* storage may be unavailable */ } }, theme);
await page.route('**/api/auth/**', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ authenticated: false, error: 'signed out' }) }));
await page.route('**/api/user/me', route => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
const failures = [];
page.on('pageerror', error => failures.push(error.message));
page.on('console', message => { if (message.type() === 'error' && !/401|Unauthorized|Failed to load resource/.test(message.text())) console.log('Browser console: ' + message.text().slice(0, 300)); });

const shot = name => page.screenshot({ path: `.research-validation/builder-handoff-${name}${theme === 'dark' ? '-dark' : ''}.png` });
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const dialog = () => page.getByRole('dialog');
const dock = () => page.getByRole('tabpanel', { name: /^(Run|Resources|Problems|Code)$/ });
const layer = title => page.locator('.react-flow__node', { hasText: title });
const nl = String.fromCharCode(10);

/** Three classes with a clear signal, shuffled so that any hold-out sees every class. */
function irisLikeCsv() {
  const rows = ['sepal_length,sepal_width,petal_length,petal_width,species'];
  const classes = [['setosa', [5.0, 3.4, 1.5, 0.2]], ['versicolor', [5.9, 2.8, 4.3, 1.3]], ['virginica', [6.6, 3.0, 5.6, 2.0]]];
  let seed = 11;
  const noise = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed / 2147483648 - 0.5) * 0.6; };
  for (let i = 0; i < 120; i++) { const [name, means] = classes[i % 3]; rows.push([...means.map(mean => (mean + noise()).toFixed(2)), name].join(',')); }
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

  // ── Data, then a model drawn and trained, with no project folder ──────────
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
  await page.getByLabel('Model name', { exact: true }).fill('handoff-net');
  await page.getByRole('button', { name: 'Training', exact: true }).click();
  await dialog().getByLabel('Epochs', { exact: true }).fill('10');
  await dialog().getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  if (await dialog().getByRole('button', { name: 'Train anyway', exact: true }).count()) await dialog().getByRole('button', { name: 'Train anyway', exact: true }).click();
  await dock().getByRole('log').getByText(/Run complete/).waitFor({ timeout: 180000 });

  // ── The run says what it kept, and offers the next steps ──────────────────
  const kept = page.getByRole('status', { name: 'Kept model' });
  await kept.waitFor({ timeout: 15000 });
  const keptText = await kept.innerText();
  expectThat(/handoff-net/.test(keptText) && /in this browser/.test(keptText), 'The strip should name the model and where it is: ' + keptText);
  for (const name of ['Fine-tune', 'Deploy']) expectThat(await kept.getByRole('button', { name, exact: true }).count() === 1, `The strip should offer "${name}".`);
  expectThat(await kept.getByRole('button', { name: /pipeline/i }).count() >= 1, 'The strip should offer "Add to pipeline".');
  await page.getByText(/run complete .* kept handoff-net in this browser/).first().waitFor({ timeout: 5000 });
  await shot('kept');

  // ── Fine-tune: Fine-Tune opens with this model chosen ─────────────────────
  await kept.getByRole('button', { name: 'Fine-tune', exact: true }).click();
  await page.getByRole('heading', { name: 'Fine-Tune', exact: true }).waitFor({ timeout: 30000 });
  const models = page.getByRole('list', { name: 'Trained models' });
  await models.getByRole('button', { name: /^handoff-net/ }).waitFor({ timeout: 15000 });
  await page.getByText('Runs in this browser', { exact: true }).waitFor({ timeout: 30000 });
  await page.getByText(/Trained from the model graph/).waitFor({ timeout: 10000 });
  const options = await page.getByLabel('Dataset', { exact: true }).locator('option').allInnerTexts();
  await page.getByLabel('Dataset', { exact: true }).selectOption({ label: options.find(text => /iris_like/.test(text)) });
  await page.getByLabel('Epochs (at most)', { exact: true }).fill('3');
  await page.getByLabel('Name of the tuned model', { exact: true }).fill('handoff-net-tuned');
  await page.getByRole('button', { name: 'Start fine-tuning', exact: true }).click();
  await page.getByRole('heading', { name: 'handoff-net-tuned', exact: true }).waitFor({ timeout: 30000 });
  await page.getByText('finished', { exact: true }).waitFor({ timeout: 180000 });
  await page.getByText(/was saved as a new model/).waitFor();
  await shot('tuned');

  // ── From the tuned model, back to the design it began from ────────────────
  await page.getByRole('button', { name: 'Open its design', exact: true }).click();
  await page.getByRole('heading', { name: 'Model Builder', exact: true }).waitFor({ timeout: 30000 });
  await layer('3 · softmax').waitFor({ timeout: 15000 });
  expectThat((await page.getByLabel('Model name', { exact: true }).inputValue()) === 'handoff-net', 'The builder should show the graph the model was trained from.');

  // ── Deploy: Deployment opens with the model chosen ────────────────────────
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).click();
  await page.getByRole('button', { name: 'Use in Deployment', exact: true }).click();
  await page.getByRole('heading', { name: /Deployment/ }).first().waitFor({ timeout: 30000 }).catch(() => {});
  await page.getByText('Modality', { exact: true }).waitFor({ timeout: 30000 });
  await page.getByText('handoff-net-tuned', { exact: false }).first().waitFor({ timeout: 15000 });
  const opened = await page.locator('main, body').first().innerText();
  expectThat(/handoff-net-tuned/.test(opened), 'Deployment should show the tuned model.');

  // ── The design link on a trained model in Deployment ──────────────────────
  await page.getByText('Open its design', { exact: false }).first().waitFor({ timeout: 10000 });

  // ── Reload: the way back to the design survives it ────────────────────────
  await page.waitForTimeout(1200);
  await page.goto(new URL('/studio/fine-tune', origin).href);
  await page.getByRole('heading', { name: 'Fine-Tune', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('list', { name: 'Trained models' }).getByRole('button', { name: /^handoff-net-tuned/ }).click();
  await page.getByText(/Tuned from a model trained from the model graph/).waitFor({ timeout: 15000 });


  // ── Tune it as a graph: the design opens with the model as its starting weights ─
  await page.getByRole('list', { name: 'Trained models' }).getByRole('button', { name: /^handoff-net(?!-)/ }).click();
  await page.getByRole('button', { name: 'Tune it as a graph', exact: true }).click();
  await page.getByRole('heading', { name: 'Model Builder', exact: true }).waitFor({ timeout: 30000 });
  await layer('3 · softmax').waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Training', exact: true }).click();
  const startFrom = dialog().getByLabel('Start from', { exact: true });
  await startFrom.waitFor({ timeout: 15000 });
  await page.waitForFunction(() => /handoff-net/.test(document.querySelector('[role="dialog"] select[aria-label="Start from"]')?.selectedOptions?.[0]?.textContent ?? ''), null, { timeout: 15000 }).catch(async error => { await shot('debug-start'); console.log('SELECT: ' + (await page.evaluate(() => document.querySelector('[role="dialog"] select[aria-label="Start from"]')?.outerHTML?.slice(0, 600)))); throw error; });
  const which = dialog().getByRole('group', { name: 'Which layers take the weights' });
  await which.waitFor({ timeout: 15000 });
  const whichText = await which.innerText();
  expectThat(/2 take its weights · 0 start fresh/.test(whichText), 'Both layers should take the weights: ' + whichText);
  await shot('start-from');
  await dialog().getByRole('button', { name: 'Done', exact: true }).click();

  // Freeze the first layer; the card shows a lock and the header splits the parameters.
  await layer('relu').click();
  await page.getByRole('button', { name: 'Freeze everything above here', exact: true }).click();
  await layer('relu').getByLabel('Frozen', { exact: true }).waitFor({ timeout: 5000 });
  await page.getByText(/params · .* trainable/).first().waitFor({ timeout: 5000 });
  await shot('frozen');

  // Train from the weights: the run says what it took, and the Resources tab says which layers did.
  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  if (await dialog().getByRole('button', { name: 'Train anyway', exact: true }).count()) await dialog().getByRole('button', { name: 'Train anyway', exact: true }).click();
  await dock().getByRole('log').getByText(/Run complete/).waitFor({ timeout: 180000 });
  const runLog = await dock().innerText();
  expectThat(/Starting from "handoff-net": 2 layer\(s\) take its weights, 0 start fresh/.test(runLog), 'The run should say it started from the saved model: ' + runLog.slice(-700));
  await page.getByRole('status', { name: 'Kept model' }).waitFor({ timeout: 15000 });
  await page.getByRole('tab', { name: 'Resources', exact: true }).click();
  await dock().getByText('weights', { exact: true }).first().waitFor({ timeout: 5000 });
  await shot('graph-run');

  console.log('Builder handoff: train → kept (named, where) → Fine-tune with the model chosen → tuned → its design → Deployment with the model chosen → reload → tune as a graph (start from, freeze, train from the weights) passed.');
} finally {
  await browser.close();
  console.log('Page errors:', JSON.stringify([...new Set(failures)]));
}
