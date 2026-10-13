// Local browser smoke test for Deployment. Login responses are mocked; no real credentials are used.
//
// A person with no project folder trains three small models in the Explorer (a two-class model with ONE sigmoid output
// and two class names, a three-class model, and a model with two outputs), opens Deployment, checks each one, tries it
// in the playground, exports its page, and opens that page in a browser of its own. The page has to give the same answer
// the Studio did, with the same class names.
//
//   node scripts/deploy-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the other smoke tests;
// RESEARCH_THEME=dark runs it in the dark theme. Screenshots land in .research-validation/.
//
// The exported page loads TensorFlow.js from jsDelivr, with its integrity hash, so this test needs the network.
import { readFile } from 'node:fs/promises';
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const BASE = new URL(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio/projects');
const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const theme = process.env.RESEARCH_THEME === 'dark' ? 'dark' : 'light';
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: theme, acceptDownloads: true });
await context.addCookies([{ name: 'dlway_refresh', value: 'local-ui-test', domain: BASE.hostname, path: '/' }]);
const page = await context.newPage();
// Projects stay in the browser: the folder prompt is answered with "cancel".
await page.addInitScript(mode => {
  window.showDirectoryPicker = async () => { throw new DOMException('Test uses browser storage', 'AbortError'); };
  try { localStorage.setItem('theme', mode); } catch { /* storage may be unavailable */ }
}, theme);
await page.route('**/api/auth/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: { id: 'local-ui-test', email: 'test@example.invalid', name: 'Local Test' }, authenticated: true, accessToken: 'test.' + Buffer.from(JSON.stringify({ sub: 'local-ui-test', email: 'test@example.invalid', name: 'Local Test', plan: 'free', exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url') + '.mock', expiresAt: Date.now() + 900000 }) }));
await page.route('**/api/user/me', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'local-ui-test', name: 'Local Test', email: 'test@example.invalid', plan: 'free' }) }));
const failures = [];
page.on('pageerror', error => {
  if (error.message === 'Canceled' && /monaco-editor/.test(error.stack ?? '')) return;
  failures.push(error.message);
  console.log(`  page error: ${error.message}`);
});
page.on('console', message => { if (message.type() === 'error' && !/WebGPU|webgl|favicon|Failed to load resource/i.test(message.text())) console.log('Browser console: ' + message.text().slice(0, 300)); });

const shot = name => page.screenshot({ path: `.research-validation/deploy-${name}${theme === 'dark' ? '-dark' : ''}.png` });
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const step = name => console.log(`· ${name}`);
const tabs = () => page.getByRole('tablist', { name: 'Open files', exact: true });
const row = name => page.getByRole('tree', { name: 'Project files' }).locator(`[data-tree-row][data-path="${name}"]`);
/** Puts text into an open file the way typing would: through its Monaco model, which the editor listens to. */
const setFileText = (path, text) => page.evaluate(([file, value]) => {
  const model = (window.monaco?.editor?.getModels?.() ?? []).find(m => m.uri.path.replace(/^\//, '') === file);
  if (!model) throw new Error(`No editor model for ${file}`);
  model.setValue(value);
}, [path, text]);

// The three models. The data is made up and tiny; what matters is the SHAPE of each model's answer and what it records about itself.
const TRAIN = `const tf = require('@tensorflow/tfjs');
const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const xs = tf.tensor2d(rows(60, i => [((i * 37) % 100) / 100, ((i * 53) % 100) / 100]));
const bin = tf.tensor2d(rows(60, i => [((i * 37) % 100) / 100 > 0.5 ? 1 : 0]));
const cls = tf.oneHot(tf.tensor1d(rows(60, i => Math.floor((((i * 37) % 100) / 100) * 2.99)), 'int32'), 3);
const reg = tf.tensor2d(rows(60, i => [((i * 37) % 100) / 50 + ((i * 53) % 100) / 100]));
const tabular = { input: 'tabular', output: 'classification' };

const binary = tf.sequential({ layers: [tf.layers.dense({ inputShape: [2], units: 6, activation: 'relu' }), tf.layers.dense({ units: 1, activation: 'sigmoid' })] });
binary.compile({ optimizer: tf.train.adam(0.1), loss: 'binaryCrossentropy' });
await binary.fit(xs, bin, { epochs: 12, verbose: 0 });
await dlway.saveModel(binary, 'smoke-binary', tabular, { featureNames: ['x', 'y'], classNames: ['no', 'yes'] });

const softmax = tf.sequential({ layers: [tf.layers.dense({ inputShape: [2], units: 6, activation: 'relu' }), tf.layers.dense({ units: 3, activation: 'softmax' })] });
softmax.compile({ optimizer: tf.train.adam(0.1), loss: 'categoricalCrossentropy' });
await softmax.fit(xs, cls, { epochs: 12, verbose: 0 });
await dlway.saveModel(softmax, 'smoke-softmax', tabular, { featureNames: ['x', 'y'], classNames: ['low', 'mid', 'high'] });

const input = tf.input({ shape: [2] });
const trunk = tf.layers.dense({ units: 6, activation: 'relu' }).apply(input);
const species = tf.layers.dense({ units: 3, activation: 'softmax', name: 'species' }).apply(trunk);
const total = tf.layers.dense({ units: 1, name: 'total' }).apply(trunk);
const multi = tf.model({ inputs: input, outputs: [species, total] });
multi.compile({ optimizer: tf.train.adam(0.1), loss: ['categoricalCrossentropy', 'meanSquaredError'] });
await multi.fit(xs, [cls, reg], { epochs: 12, verbose: 0 });
await dlway.saveModel(multi, 'smoke-multi', { input: 'tabular', output: 'unknown' }, {
  featureNames: ['x', 'y'],
  heads: [
    { name: 'species', targetColumn: 'band', taskType: 'classification', classNames: ['low', 'mid', 'high'] },
    { name: 'total', targetColumn: 'total', taskType: 'regression' },
  ],
});
console.log('ALL' + ' MODELS SAVED');
`;

/** Percent lines such as "no\n75.0%" in a block of text, as [label, percent] pairs. The Studio capitalises a label with CSS, so labels are compared in lower case. */
const scoresIn = text => [...text.matchAll(/^\s*([A-Za-z_0-9 ]+?)\s*[:\n]\s*(\d+(?:\.\d+)?)%/gm)].map(m => [m[1].trim().toLowerCase(), Number(m[2])]);
const sameScores = (a, b) => a.length === b.length && a.every(([label, pct], i) => label === b[i][0] && Math.abs(pct - b[i][1]) <= 0.2);

try {
  await page.goto(BASE.href);

  // ── Three models, trained in the Explorer and kept in the browser ───────
  step('train three models');
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await page.getByRole('dialog').getByRole('button').filter({ hasText: /TensorFlow\.js/ }).first().click();
  await page.waitForURL(/\/studio\/explorer/, { timeout: 60000 });
  await page.getByRole('heading', { name: 'Explorer', exact: true }).waitFor({ timeout: 60000 });
  await page.locator('.monaco-editor:visible').first().waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'New file', exact: true }).first().click();
  await page.getByLabel(/^File name/).fill('smoke-models.js');
  await page.keyboard.press('Enter');
  await row('smoke-models.js').waitFor();
  await page.waitForTimeout(300);
  await setFileText('smoke-models.js', TRAIN);
  await page.keyboard.press('Control+s');
  await page.getByRole('button', { name: /^Runtime for the open file: TF\.js.*, ready$/ }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await page.getByText(/run complete · node smoke-models\.js/).waitFor({ timeout: 180000 });

  // ── Deployment lists them ───────────────────────────────────────────────
  step('open Deployment');
  await page.getByRole('button', { name: /^Deployment/ }).click();
  await page.mouse.move(820, 420);
  await page.getByRole('heading', { name: /Deployment/ }).first().waitFor({ timeout: 30000 }).catch(() => {});
  for (const name of ['smoke-binary', 'smoke-softmax', 'smoke-multi']) await page.getByText(name, { exact: true }).first().waitFor({ timeout: 30000 });
  await shot('models');

  const pick = async name => {
    await page.getByText(name, { exact: true }).first().click();
    await page.getByRole('button', { name: 'Check model', exact: true }).waitFor({ timeout: 60000 });
  };
  const check = async () => {
    await page.getByRole('button', { name: 'Check model', exact: true }).click();
    await page.getByText('Checked', { exact: true }).waitFor({ timeout: 30000 });
  };
  const fillFeatures = async values => {
    const inputs = page.locator('input[type=number]:visible');
    for (let i = 0; i < values.length; i++) await inputs.nth(i).fill(String(values[i]));
  };
  const runPlayground = async () => {
    await page.getByRole('button', { name: 'Run Inference', exact: true }).click();
    await page.getByText('Result', { exact: true }).waitFor({ timeout: 30000 });
    return page.getByText('Result', { exact: true }).locator('xpath=..').innerText();
  };
  const exportPage = async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export Standalone Playground' }).click()]);
    return readFile(await download.path(), 'utf8');
  };
  /** Opens an exported page as a site of its own, so TF.js loads from the CDN under its integrity hash. */
  const openExported = async (html, values) => {
    await context.route('https://export.test/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
    const exported = await context.newPage();
    const errors = [];
    exported.on('pageerror', error => errors.push(error.message));
    exported.on('console', message => { if (message.type() === 'error' && !/WebGPU|webgl|favicon/i.test(message.text())) errors.push(message.text()); });
    await exported.goto('https://export.test/model.html');
    await exported.waitForFunction(() => /Model ready/.test(document.getElementById('output')?.textContent ?? ''), null, { timeout: 90000 });
    const inputs = exported.locator('input[data-feature]');
    for (let i = 0; i < values.length; i++) await inputs.nth(i).fill(String(values[i]));
    await exported.getByRole('button', { name: 'Run Inference' }).click();
    await exported.waitForFunction(() => !/^(Running|Model ready)/.test(document.getElementById('output')?.textContent ?? ''), null, { timeout: 30000 });
    const answer = await exported.locator('#output').innerText();
    return { exported, answer, errors };
  };

  // ── A two-class model with ONE sigmoid output: this is the case that could not be deployed ──
  step('binary model: check, try, export');
  await pick('smoke-binary');
  await check();
  const checkMessage = await page.locator('body').innerText();
  expectThat(!/Expected 2 class scores/.test(checkMessage), 'A binary model with one sigmoid output and two class names should pass the check.');
  expectThat(!/\bLive\b/.test(checkMessage), 'Passing the check should not call a model "Live": nothing has been published.');
  await fillFeatures([0.9, 0.2]);
  const studioBinary = await runPlayground();
  const binaryScores = scoresIn(studioBinary);
  console.log('  Studio answer: ' + JSON.stringify(binaryScores));
  expectThat(binaryScores.length === 2 && binaryScores.every(([label]) => label === 'no' || label === 'yes'), `A binary model should answer with its class names, got ${JSON.stringify(binaryScores)}.`);
  expectThat(!/class_\d/.test(studioBinary), 'A binary model should not show class_0 / class_1.');
  expectThat(Math.abs(binaryScores[0][1] + binaryScores[1][1] - 100) <= 0.2, 'The two probabilities should add up to 100%.');
  await shot('binary');
  const binaryHtml = await exportPage();
  expectThat(/integrity="sha384-/.test(binaryHtml) && !binaryHtml.includes('innerHTML'), 'The exported page should carry the TF.js integrity hash and build its form with DOM calls.');
  const asPage = await openExported(binaryHtml, [0.9, 0.2]);
  console.log('  Page answer:   ' + JSON.stringify(scoresIn(asPage.answer)));
  expectThat(sameScores(scoresIn(asPage.answer), binaryScores), `The exported page should give the Studio's answer.\nStudio: ${JSON.stringify(binaryScores)}\nPage: ${asPage.answer}`);
  expectThat(asPage.errors.length === 0, `The exported page raised errors (an integrity mismatch shows up here): ${asPage.errors.join(' | ')}`);
  await asPage.exported.close();

  // ── A three-class model ─────────────────────────────────────────────────
  step('three-class model');
  await pick('smoke-softmax');
  await check();
  await fillFeatures([0.1, 0.8]);
  const softmaxScores = scoresIn(await runPlayground());
  expectThat(softmaxScores.length === 3 && softmaxScores.every(([label]) => ['low', 'mid', 'high'].includes(label)), `A three-class model should answer with its class names, got ${JSON.stringify(softmaxScores)}.`);
  const softmaxPage = await openExported(await exportPage(), [0.1, 0.8]);
  expectThat(sameScores(scoresIn(softmaxPage.answer), softmaxScores), `The exported page should give the Studio's answer.\nStudio: ${JSON.stringify(softmaxScores)}\nPage: ${softmaxPage.answer}`);
  await softmaxPage.exported.close();

  // ── A model with two outputs: both are shown ────────────────────────────
  step('model with two outputs');
  await pick('smoke-multi');
  // There is no single output kind to choose, so the check is open to it without one.
  await page.getByText(/This model has 2 outputs \(species, total\)/).waitFor({ timeout: 10000 });
  await check();
  await fillFeatures([0.7, 0.3]);
  const multiText = await runPlayground();
  expectThat(/species/.test(multiText) && /total/.test(multiText), `Both outputs should be shown, got: ${multiText}`);
  expectThat(scoresIn(multiText).length === 3, 'The classification output should list its three classes.');
  await shot('multi');
  const multiPage = await openExported(await exportPage(), [0.7, 0.3]);
  expectThat(/species \(band\)/.test(multiPage.answer) && /total \(total\)/.test(multiPage.answer) && /Predicted value:/.test(multiPage.answer), `The page should show both outputs, got: ${multiPage.answer}`);
  await multiPage.exported.close();

  // ── Hugging Face tasks that need more than one input are listed but cannot be chosen ──
  step('Hugging Face tasks that need more than one input');
  await page.getByRole('tab', { name: /Pretrained Hugging Face Model/ }).click();
  await page.getByRole('combobox').filter({ hasText: /Classification|Text/ }).first().click();
  const zeroShot = page.getByRole('option', { name: /Zero-Shot Text Classification/ });
  await zeroShot.waitFor();
  expectThat((await zeroShot.getAttribute('aria-disabled')) === 'true' || (await zeroShot.getAttribute('data-disabled')) !== null, 'Zero-shot classification needs candidate labels, so it should not be selectable yet.');
  expectThat(/candidate labels/.test(await zeroShot.innerText()), 'The reason should be stated next to the task.');
  await shot('hub-tasks');
  await page.keyboard.press('Escape');

  console.log('Deployment: three models trained → listed → checked (binary, three-class, two outputs) → tried in the playground → exported → each exported page, opened on its own, gives the Studio\'s answer → blocked Hub tasks say why.');
  console.log('Page errors: ' + JSON.stringify(failures));
  if (failures.length) throw new Error(failures.join('\n'));
} catch (error) {
  console.log((await page.locator('body').innerText().catch(() => '')).slice(-3000));
  await shot('failure').catch(() => {});
  throw error;
} finally {
  await browser.close();
}
