// Local browser smoke test for the check that scores a bundle on rows the model did not learn from. Login responses are mocked; no real credentials are used.
//
// A person with no project folder uploads a table that has a "split" column (train, val, test rows), draws and trains a small classifier in the Model Builder on it (which scores the model
// on each part, as an Evaluate step does), and presses Deploy. The Checks section reads the test rows back from the Data Hub through DuckDB-WASM in the tab, gives them to the page's own
// model one at a time, and says that the page scores what the evaluation recorded. When the evaluation is taken away, the check says why it was skipped instead.
//
//   node scripts/deploy-heldout-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the other smoke tests; RESEARCH_THEME=dark runs it in the dark theme.
// Screenshots land in .research-validation/.
import { openSmoke } from './smoke-helpers.mjs';

const smoke = await openSmoke({ prefix: 'deploy-heldout' });
const { page, shot, expectThat } = smoke;

const dialog = () => page.getByRole('dialog');
const dock = () => page.getByRole('tabpanel', { name: /^(Run|Resources|Problems|Code)$/ });
const layer = title => page.locator('.react-flow__node', { hasText: title });
const nl = String.fromCharCode(10);

/** Three classes with a clear signal, and a column saying which rows were held out: seven in ten train, one validation, two test. */
function irisLikeCsv() {
  const rows = ['sepal_length,sepal_width,petal_length,petal_width,species,split'];
  const classes = [['setosa', [5.0, 3.4, 1.5, 0.2]], ['versicolor', [5.9, 2.8, 4.3, 1.3]], ['virginica', [6.6, 3.0, 5.6, 2.0]]];
  let seed = 11;
  const noise = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed / 2147483648 - 0.5) * 0.6; };
  for (let i = 0; i < 300; i++) {
    const [name, means] = classes[i % 3];
    const part = i % 10 < 7 ? 'train' : i % 10 === 7 ? 'val' : 'test';
    rows.push([...means.map(mean => (mean + noise()).toFixed(2)), name, part].join(','));
  }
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

await smoke.run(async () => {
  await smoke.goto();
  await smoke.newEmptyProject();

  // ── Data with a split, and a model trained on it ──────────────────────────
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
  await page.getByLabel('Model name', { exact: true }).fill('split-net');
  await page.getByRole('button', { name: 'Training', exact: true }).click();
  await dialog().getByLabel('Epochs', { exact: true }).fill('150');
  await dialog().getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  if (await dialog().getByRole('button', { name: 'Train anyway', exact: true }).count()) await dialog().getByRole('button', { name: 'Train anyway', exact: true }).click();
  await dock().getByRole('log').getByText(/Run complete/).waitFor({ timeout: 180000 });
  const kept = page.getByRole('status', { name: 'Kept model' });
  await kept.waitFor({ timeout: 15000 });
  await shot('trained');

  // ── Deploy: the Checks section scores the page on the test rows ───────────
  await kept.getByRole('button', { name: 'Deploy', exact: true }).click();
  await page.getByRole('tab', { name: 'Inputs and outputs' }).waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: /^Checks/ }).click();
  const heldOut = page.getByText(/Scores like its evaluation/).first();
  await heldOut.waitFor({ timeout: 120000 });
  // The row is a status, a title and a sentence; the sentence arrives with it.
  await page.getByText(/test rows, as the numbers the model reads: accuracy/).first().waitFor({ timeout: 30000 });
  const sentence = await page.getByText(/test rows, as the numbers the model reads: accuracy/).first().innerText();
  console.log('  ' + sentence);
  const scored = /Scored (all )?([\d,]+)( of the [\d,]+)? test rows.*accuracy ([\d.]+)%, against ([\d.]+)% recorded/.exec(sentence);
  expectThat(!!scored, 'The check should say how many test rows it scored and both accuracies: ' + sentence);
  expectThat(Number(scored[2].replace(',', '')) === 60, `The 60 test rows should all be scored, not ${scored[2]}.`);
  expectThat(Number(scored[5]) > 60, `The model should have learned something (the evaluation recorded ${scored[5]}%), or agreeing with it says little.`);
  expectThat(Math.abs(Number(scored[4]) - Number(scored[5])) <= 2, `The page should score within two points of the evaluation: ${scored[4]}% against ${scored[5]}%.`);
  await shot('checks');

  console.log('Held-out scoring: upload a table with a split → train in Model Builder (scored on each part) → Deploy → Checks scores the page on the 60 test rows through DuckDB-WASM in the tab and finds the recorded accuracy.');
  console.log('Page errors: ' + JSON.stringify(smoke.failures));
  if (smoke.failures.length) throw new Error(smoke.failures.join('\n'));
}, { dumpPage: true });
