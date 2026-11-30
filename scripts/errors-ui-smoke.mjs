// Browser smoke for error analysis (module plan M13): a two-class model trained in the Model Builder is analysed by itself, and the Errors tab shows
// its overview, its mistakes, its hardest rows, its calibration with the threshold explorer, and the slices where it errs most. The cut-off chosen in
// the explorer is kept on the model ("Use … in Deployment") and Deployment says it uses it; the rows of a section open in a grid; the analysis is added
// to a dashboard. Login responses are mocked; no real credentials are used.
//
//   node scripts/errors-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser; screenshots land in .research-validation/errors-*.png.
import { openSmoke } from './smoke-helpers.mjs';

const smoke = await openSmoke({ prefix: 'errors', signedIn: true });
const { page, shot, expectThat } = smoke;
const layer = title => page.locator('.react-flow__node', { hasText: title });
const dockTab = name => page.getByRole('tablist', { name: 'Dock' }).getByRole('tab', { name });
const dialog = () => page.getByRole('dialog');

/**
 * Customers who stay or leave: `usage` and `tenure` say who leaves, and in `region = north` the label is a coin toss, so a model errs there more than anywhere
 * else (a failure slice to find). 1,500 rows, seeded.
 */
function churnCsv() {
  const rows = ['usage,tenure,north,age,left'];
  let seed = 11;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 1500; i++) {
    const usage = random() * 10;
    const tenure = random() * 10;
    const north = random() < 0.25 ? 1 : 0;
    // A column about people: left out of the slices until the project allows it, and offered for comparing groups.
    const age = Math.round(18 + random() * 60);
    const leaves = north ? random() < 0.5 : usage + tenure + (random() - 0.5) * 3 < 10;
    rows.push([usage.toFixed(2), tenure.toFixed(2), north, age, leaves ? 'yes' : 'no'].join(','));
  }
  return rows.join('\n');
}

/** Input(4) → Dense(8) → Dense(2): the Output head on `left` asks for one sigmoid unit, and the Problems tab repairs it. */
const model = JSON.stringify({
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

await smoke.run(async () => {
  await smoke.goto();
  await smoke.newEmptyProject();

  // ── Data and a model ─────────────────────────────────────────────────────
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.locator('input[type="file"][multiple][accept]:not([webkitdirectory])').first().setInputFiles({ name: 'churn.csv', mimeType: 'text/csv', buffer: Buffer.from(churnCsv()) });
  await page.getByText('churn', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Model Builder', exact: true }).click();
  await page.getByRole('button', { name: /^Dataset: churn/ }).waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Model JSON', exact: true }).click();
  await dialog().getByRole('tab', { name: 'Import', exact: true }).click();
  await dialog().getByLabel('Model JSON to import', { exact: true }).fill(model);
  await dialog().getByRole('button', { name: 'Load model', exact: true }).click();
  await layer('2 · softmax').click();
  // Quick add (Ctrl+K is the Studio's own search while the canvas has no focus).
  await page.locator('button:visible', { hasText: 'Quick add' }).first().click();
  await dialog().getByPlaceholder(/Add layer|Search/).fill('output');
  await page.keyboard.press('Enter');
  await page.getByRole('complementary', { name: /^Output/ }).getByLabel('Target column', { exact: true }).selectOption('left');
  await dockTab(/Problems/).click();
  // A two-valued target is a yes/no question: one sigmoid unit. Each repair the Problems tab offers is taken until none is left.
  for (let i = 0; i < 4 && !(await page.getByText('no problems', { exact: true }).isVisible().catch(() => false)); i++) {
    const fix = page.getByRole('tabpanel', { name: /^Problems/ }).getByRole('button', { name: /^(Set units to|Use )/ }).first();
    if (!(await fix.isVisible().catch(() => false))) break;
    await fix.click();
    await page.waitForTimeout(500);
  }
  await page.getByText('no problems', { exact: true }).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Training', exact: true }).click();
  await dialog().getByLabel('Epochs', { exact: true }).fill('25');
  await dialog().getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  await page.getByRole('tabpanel', { name: 'Run' }).getByRole('log').getByText(/Run complete/).waitFor({ timeout: 180000 });

  // ── The analysis made on its own after the run: the run says what is worth a look ──
  await dockTab(/^Runs/).click();
  const badge = page.locator('button[title^="Found on its own after the evaluation"]').first();
  await badge.waitFor({ timeout: 90000 });
  const worth = await badge.innerText();
  await shot('run-badge');

  // ── The Errors tab ───────────────────────────────────────────────────────
  await badge.click();
  const errors = page.getByRole('tabpanel', { name: /^Errors/ });
  // The evaluation is recorded a moment after the run, and analysed when it is opened.
  await errors.getByRole('tab', { name: 'Calibration', exact: true }).waitFor({ timeout: 60000 });
  const overview = await errors.innerText();
  expectThat(/accuracy/i.test(overview), 'The overview should give the accuracy.');
  await shot('overview');

  // The sections are a segmented control: tabs.
  const section = name => errors.getByRole('tab', typeof name === 'string' ? { name, exact: true } : { name }).first();
  await section('Hardest rows').click();
  await errors.getByText(/Confident mistakes|confident mistakes/).first().waitFor();
  await shot('hardest');

  await section('Calibration').click();
  await errors.getByText(/Threshold for “(yes|no)”/).waitFor();
  await errors.getByRole('button', { name: /^Best F1/ }).click();
  const use = errors.getByRole('button', { name: /^Use \d\.\d\d in Deployment$/ });
  const chosen = (await use.innerText()).match(/\d\.\d\d/)[0];
  await use.click();
  await errors.getByText(new RegExp(`Deployment uses ${chosen.replace('.', '\\.')} for “(yes|no)” \\(the best F1`)).waitFor();
  await shot('threshold');

  await section(/^Slices/).click();
  // `north` is a coin toss, so the slice there errs about four times as often as the rest and is found.
  await errors.getByText('north = 1', { exact: true }).waitFor({ timeout: 30000 });
  await shot('slices');

  // `age` describes people: left out of the slices by default, and said so.
  await errors.getByText(/Left out of the slices by this project's setting, because they describe people: age \(age\)/).waitFor();
  // The comparison of groups is made only when a column is chosen.
  await errors.getByLabel('Compare groups by a column').selectOption('age');
  const groups = errors.getByRole('region', { name: 'Groups of age' });
  await groups.waitFor();
  expectThat((await groups.locator('tbody tr').count()) === 4, 'A number column should be cut into four groups.');
  expectThat(/not a verdict on whether the model is fair/.test(await groups.innerText()), 'The comparison should say it is not a verdict.');
  await shot('groups');
  await errors.getByRole('button', { name: 'Look through them too' }).click();
  await errors.getByText(/This project lets slices look through columns about people: age/).waitFor({ timeout: 60000 });
  await errors.getByRole('button', { name: 'Leave them out' }).click();
  await errors.getByText(/Left out of the slices by this project's setting/).waitFor({ timeout: 60000 });

  // Its rows, then in a grid with the model's answer.
  await errors.getByText('north = 1', { exact: true }).click();
  const openGrid = errors.getByRole('button', { name: /Open in a grid/ }).first();
  await openGrid.waitFor({ timeout: 15000 });
  await openGrid.click();
  await dialog().getByRole('table').or(dialog().getByRole('grid')).first().waitFor({ timeout: 15000 });
  await shot('grid');
  await page.keyboard.press('Escape');

  // ── Groups by what the model learned inside, on a map, and rows drawn round on it ──
  await section('Clusters').click();
  await errors.getByRole('tab', { name: 'By what the model learned' }).click();
  await errors.getByRole('button', { name: 'Find groups' }).click();
  await errors.getByText(/From the layer “/).waitFor({ timeout: 120000 });
  const map = errors.getByRole('img', { name: /^Map of [\d,]+ rows by group/ });
  await map.waitFor();
  await map.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const box = await map.boundingBox();
  await page.mouse.move(box.x + box.width * 0.05, box.y + box.height * 0.05);
  await page.mouse.down();
  for (const [fx, fy] of [[0.95, 0.05], [0.95, 0.95], [0.05, 0.95], [0.05, 0.07]]) await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy, { steps: 10 });
  await page.mouse.up();
  const picked = errors.getByText(/^[\d,]+ rows? selected, [\d,]+ wrong/);
  await picked.waitFor({ timeout: 10000 });
  const lasso = await picked.innerText();
  await errors.getByRole('button', { name: 'Open rows', exact: true }).last().click();
  await errors.getByText(/rows drawn round on the map/).first().waitFor();
  await shot('map');

  // ── Deployment uses the cut-off: it is said among what the Inputs tab knows about the model ──
  await page.getByRole('button', { name: 'Deployment', exact: true }).click();
  await smoke.settle();
  const deploy = page.getByRole('button', { name: /^Deploy my-model/ }).first();
  await deploy.waitFor({ timeout: 60000 });
  await deploy.click();
  await page.getByRole('tab', { name: /^Inputs/ }).first().click();
  await page.getByText(new RegExp(`Uses the cut-off ${chosen.replace('.', '\\.')}`)).first().waitFor({ timeout: 60000 });
  await shot('deployment');

  console.log(`Run badge ("${worth}"), Errors tab: overview, hardest rows, calibration (cut-off ${chosen} kept on the model), the planted slice and its rows in a grid, age left out of the slices and compared by group on request, groups by the model's last hidden layer with a map (${lasso}), and Deployment uses the cut-off: passed.`);
  console.log('Page errors: ' + JSON.stringify(smoke.failures));
  if (smoke.failures.length) throw new Error(smoke.failures.join('\n'));
}, { dumpPage: true });
