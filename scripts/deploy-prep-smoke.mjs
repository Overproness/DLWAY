// Local browser smoke test for a model whose preparation travels with it. Login responses are mocked; nothing is sent anywhere.
//
// A model is trained in the Explorer on nine numbers (the columns a preparation made: a standardised age and income, a yes/no, a column of 0 and 1 for each plan, the year and month of
// a date), and saved with the preparation it was trained behind (the fitted pipeline, written by __tests__/deploy/prepBundle.test.ts). In Deployment, the page asks for the values as
// they are in the person's data (age, income, plan, member, joined), a blank age is filled as in training, a blank income is refused by name, and the answer is the same number as
// the nine prepared numbers give when they are typed in by hand. Choosing "the numbers the model reads" brings the nine fields back. The check that compares the program with the real
// preparation passes.
//
//   node scripts/deploy-prep-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser; RESEARCH_THEME=dark runs it in the dark theme. Screenshots land in .research-validation/.
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const BASE = new URL(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio/projects');
const theme = process.env.RESEARCH_THEME === 'dark' ? 'dark' : 'light';
const FIXTURE = '.research-validation/prepflow-fixture.json';

// The preparation, made by the real code of the Studio.
const made = spawnSync(process.platform === 'win32' ? 'node_modules\\.bin\\vitest.cmd' : 'node_modules/.bin/vitest', ['run', '__tests__/deploy/prepBundle.test.ts'], { env: { ...process.env, DLWAY_PREPFLOW_FIXTURE: FIXTURE }, encoding: 'utf8', shell: process.platform === 'win32' });
if (made.status !== 0) { console.log(made.stdout, made.stderr); throw new Error('Could not write the preparation fixture.'); }
const { artifact, features } = JSON.parse(await readFile(FIXTURE, 'utf8'));
const states = Object.fromEntries(Object.values(artifact.pipeline.fittedStates).map(s => [s.transformId, s.state]));

/** What the preparation makes of one raw row, worked out here from the fitted numbers (the same arithmetic, written again, so that a mistake in either shows). */
function prepared(row) {
  const z = states['z-score-standardization'].params;
  const age = row.age === '' ? states['impute-statistic'].fillValues.age : Number(row.age);
  const scale = (name, value) => (value - z[name].mean) / z[name].std;
  const plans = states['one-hot-encode'].categories.plan;
  const [y, m] = row.joined.split('-').map(Number);
  return [scale('age', age), scale('income', Number(row.income)), row.member ? 1 : 0, ...plans.map(p => (p === row.plan ? 1 : 0)), y, m];
}

const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, colorScheme: theme });
await context.addCookies([{ name: 'dlway_refresh', value: 'local-ui-test', domain: BASE.hostname, path: '/' }]);
await context.addInitScript(mode => {
  window.showDirectoryPicker = async () => { throw new DOMException('Test uses browser storage', 'AbortError'); };
  try { localStorage.setItem('theme', mode); } catch { /* storage may be unavailable */ }
}, theme);
await context.route('**/api/auth/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: { id: 'local-ui-test', email: 'test@example.invalid', name: 'Local Test' }, authenticated: true, accessToken: 'test.' + Buffer.from(JSON.stringify({ sub: 'local-ui-test', email: 'test@example.invalid', name: 'Local Test', plan: 'free', exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url') + '.mock', expiresAt: Date.now() + 900000 }) }));
await context.route('**/api/user/me', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'local-ui-test', name: 'Local Test', email: 'test@example.invalid', plan: 'free' }) }));
const page = await context.newPage();
const failures = [];
page.on('pageerror', error => {
  if (error.message === 'Canceled' && /monaco-editor/.test(error.stack ?? '')) return;
  failures.push(error.message);
  console.log(`  page error: ${error.message}`);
});
page.on('console', message => { if (message.type() === 'error' && !/WebGPU|webgl|favicon|Failed to load resource|Permissions policy violation/i.test(message.text())) console.log('Browser console: ' + message.text().slice(0, 300)); });
const shot = async name => {
  for (let attempt = 1; ; attempt++) {
    try { return await page.screenshot({ path: `.research-validation/prep-${name}${theme === 'dark' ? '-dark' : ''}.png`, timeout: 30000 }); } catch (error) { if (attempt === 3) throw error; await page.waitForTimeout(1000); }
  }
};
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const step = name => console.log(`· ${name}`);
const row = name => page.getByRole('tree', { name: 'Project files' }).locator(`[data-tree-row][data-path="${name}"]`);
const setFileText = (path, text) => page.evaluate(([file, value]) => {
  const model = (window.monaco?.editor?.getModels?.() ?? []).find(m => m.uri.path.replace(/^\//, '') === file);
  if (!model) throw new Error(`No editor model for ${file}`);
  model.setValue(value);
}, [path, text]);
const frameOf = () => page.frameLocator('iframe[title="Preview of the web app"]');

const TRAIN = `const tf = require('@tensorflow/tfjs');
const model = tf.sequential({ layers: [tf.layers.dense({ inputShape: [${features.length}], units: 6, activation: 'relu' }), tf.layers.dense({ units: 1 })] });
await dlway.saveModel(model, 'customers', { input: 'tabular', output: 'regression' }, { featureNames: ${JSON.stringify(features)}, prepFlow: ${JSON.stringify(artifact)} });
console.log('ALL' + ' MODELS SAVED');
`;

try {
  await page.goto(BASE.href);
  step('save a model with the preparation it was trained behind');
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await page.getByRole('dialog').getByRole('button').filter({ hasText: /TensorFlow\.js/ }).first().click();
  await page.waitForURL(/\/studio\/explorer/, { timeout: 60000 });
  await page.getByRole('heading', { name: 'Explorer', exact: true }).waitFor({ timeout: 60000 });
  await page.locator('.monaco-editor:visible').first().waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'New file', exact: true }).first().click();
  await page.getByLabel(/^File name/).fill('customers.js');
  await page.keyboard.press('Enter');
  await row('customers.js').waitFor();
  await page.waitForTimeout(300);
  await setFileText('customers.js', TRAIN);
  await page.keyboard.press('Control+s');
  await page.getByRole('button', { name: /^Runtime for the open file: TF\.js.*, ready$/ }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await page.getByText(/run complete · node customers\.js/).waitFor({ state: 'attached', timeout: 180000 });

  step('deploy it: the page asks for the values as they are in the data');
  await page.getByRole('button', { name: /^Deployment/ }).click();
  await page.mouse.move(820, 420);
  await page.getByRole('button', { name: /^Deploy customers/ }).click({ timeout: 120000 });
  await frameOf().locator('h1').waitFor({ timeout: 90000 });
  for (const field of ['age', 'income', 'plan', 'member', 'joined']) await frameOf().locator(`[data-field=${field}]`).waitFor({ timeout: 30000 });
  expectThat(await frameOf().locator('[data-field]').count() === 5, 'The page should ask for the five raw columns, not the nine prepared numbers.');
  expectThat((await frameOf().locator('select[data-field=plan] option').allInnerTexts()).filter(t => t !== 'Choose…').join() === 'basic,free,pro,team', 'The plan should be chosen from the plans the model has seen.');
  expectThat(await frameOf().locator('input[data-field=joined]').getAttribute('type') === 'date', 'A date should be chosen from a date control.');
  expectThat(await frameOf().locator('input[data-field=member]').getAttribute('role') === 'switch', 'A yes/no should be a switch.');
  await shot('raw-form');

  step('the Inputs section says what visitors enter, and why');
  await page.getByRole('tab', { name: 'Inputs and outputs' }).click();
  await page.getByRole('heading', { name: 'What visitors enter' }).waitFor({ timeout: 15000 });
  expectThat(await page.getByRole('tab', { name: 'The values in your data' }).getAttribute('aria-selected') === 'true', 'Raw values should be the choice when the preparation can go with the model.');
  expectThat(/fill what is missing/.test(await page.locator('body').innerText()) && /scale a number/.test(await page.locator('body').innerText()), 'The preparation should be described in words.');
  await shot('inputs-raw');

  step('an answer from the raw values equals the answer from the nine prepared numbers');
  const given = { age: '41', income: '64000', plan: 'pro', member: true, joined: '2021-03-05' };
  const enter = async values => {
    await frameOf().locator('[data-field=age]').fill(values.age);
    await frameOf().locator('[data-field=income]').fill(values.income);
    await frameOf().locator('[data-field=plan]').selectOption(values.plan);
    await frameOf().locator('[data-field=joined]').fill(values.joined);
    if ((await frameOf().locator('[data-field=member]').isChecked()) !== values.member) await frameOf().locator('[data-field=member]').click();
  };
  await enter(given);
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('.result .big').waitFor({ timeout: 30000 });
  const rawAnswer = await frameOf().locator('.result .big').innerText();
  console.log('  raw answer: ' + rawAnswer);

  step('a blank age is filled as in training, and a blank income is refused by name');
  await frameOf().locator('[data-field=age]').fill('');
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('.result .big').waitFor({ timeout: 30000 });
  const blankAge = await frameOf().locator('.result .big').innerText();
  const median = states['impute-statistic'].fillValues.age;
  await frameOf().locator('[data-field=age]').fill(String(median));
  await frameOf().locator('[data-action=run]').click();
  await page.waitForTimeout(500);
  expectThat((await frameOf().locator('.result .big').innerText()) === blankAge, `A blank age should give the answer the median (${median}) gives, got ${blankAge}.`);
  await frameOf().locator('[data-field=income]').fill('');
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('.error').waitFor({ timeout: 15000 });
  expectThat(/Enter a value for Income\./.test(await frameOf().locator('.error').innerText()), 'A blank income should be named.');
  await frameOf().locator('[data-field=income]').fill('64000');
  await frameOf().locator('[data-field=age]').fill('41');

  step('the numbers the model reads: the nine fields come back, and give the same answer');
  await page.getByRole('tab', { name: 'The numbers the model reads' }).click();
  await frameOf().locator('[data-field=plan_pro]').waitFor({ timeout: 60000 });
  expectThat(await frameOf().locator('[data-field]').count() === features.length, `The page should ask for the ${features.length} prepared numbers.`);
  const numbers = prepared({ age: '41', income: '64000', plan: 'pro', member: true, joined: '2021-03-05' });
  for (const [i, name] of features.entries()) await frameOf().locator(`[data-field="${name}"]`).fill(String(numbers[i]));
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('.result .big').waitFor({ timeout: 30000 });
  const featureAnswer = await frameOf().locator('.result .big').innerText();
  expectThat(featureAnswer === rawAnswer, `The raw values and the prepared numbers should give the same answer.\nRaw: ${rawAnswer}\nPrepared: ${featureAnswer}`);
  await shot('features-form');

  step('back to raw values, and the checks agree with the real preparation');
  await page.getByRole('tab', { name: 'The values in your data' }).click();
  await frameOf().locator('[data-field=plan]').waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: /^Checks/ }).click();
  await page.locator('[data-check-status=passed]').filter({ hasText: "Raw values give the preprocessing's numbers" }).waitFor({ timeout: 60000 });
  await page.locator('[data-check-status=passed]').filter({ hasText: "Reproduces the Studio's answers" }).waitFor({ timeout: 30000 });
  await shot('checks');

  console.log('Preparation: a model saved with its fitted preprocessing → the page asks for the five columns of the data (a plan from the plans it has seen, a date, a switch) → the Inputs section says what the preparation does → raw values and the nine prepared numbers give the same answer → a blank age is filled as in training, a blank income is named → the check against the real preprocessing passes.');
  console.log('Page errors: ' + JSON.stringify(failures));
  if (failures.length) throw new Error(failures.join('\n'));
} catch (error) {
  console.log((await page.locator('body').innerText().catch(() => '')).slice(-3500));
  await shot('failure').catch(() => {});
  throw error;
} finally {
  await browser.close();
}
