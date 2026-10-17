// Local browser smoke test for Deployment. Login responses are mocked; no real credentials are used.
//
// A person with no project folder trains models in the Explorer (a two-class model with ONE sigmoid output, a three-class model, a model with two
// outputs, and a small picture model), opens Deployment, presses Deploy, and gets a page that works in the preview without touching a setting.
// They change the page and watch the preview follow, download the site, and the downloaded site, served from somewhere else, gives the same answers.
// The picture model takes a photo through the Studio's camera dialog (the sandboxed preview has no camera of its own). The deployment's builds show
// in the Projects storage manager, and a build that would not fit is refused with a reason.
//
//   node scripts/deploy-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the other smoke tests;
// RESEARCH_THEME=dark runs it in the dark theme. Screenshots land in .research-validation/.
//
// The downloaded pages load TensorFlow.js from jsDelivr, with its integrity hash, so this test needs the network.
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { unzipSync } from 'fflate';
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const BASE = new URL(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio/projects');
const theme = process.env.RESEARCH_THEME === 'dark' ? 'dark' : 'light';
// The fake camera and microphone stand in for hardware; the permission is the Studio page's to ask for, and is granted to it here.
const browser = await chromium.launch({
  executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: theme, acceptDownloads: true, permissions: ['camera'] });
await context.addCookies([{ name: 'dlway_refresh', value: 'local-ui-test', domain: BASE.hostname, path: '/' }]);
const page = await context.newPage();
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
page.on('console', message => { if (message.type() === 'error' && !/WebGPU|webgl|favicon|Failed to load resource|Permissions policy violation: camera/i.test(message.text())) console.log('Browser console: ' + message.text().slice(0, 300)); });

// A screenshot can time out while the page is busy (the camera's video, a model on the graphics card): try again before giving up.
const shot = async name => {
  for (let attempt = 1; ; attempt++) {
    try { return await page.screenshot({ path: `.research-validation/deploy-${name}${theme === 'dark' ? '-dark' : ''}.png`, timeout: 30000 }); } catch (error) { if (attempt === 3) throw error; await page.waitForTimeout(1000); }
  }
};
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const step = name => console.log(`· ${name}`);
const row = name => page.getByRole('tree', { name: 'Project files' }).locator(`[data-tree-row][data-path="${name}"]`);
/** Puts text into an open file the way typing would: through its Monaco model, which the editor listens to. */
const setFileText = (path, text) => page.evaluate(([file, value]) => {
  const model = (window.monaco?.editor?.getModels?.() ?? []).find(m => m.uri.path.replace(/^\//, '') === file);
  if (!model) throw new Error(`No editor model for ${file}`);
  model.setValue(value);
}, [path, text]);

// The models. The data is made up and tiny; what matters is the SHAPE of each model's answer and what it records about itself.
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

const pixels = tf.sequential({ layers: [tf.layers.flatten({ inputShape: [8, 8, 3] }), tf.layers.dense({ units: 3, activation: 'softmax' })] });
pixels.compile({ optimizer: tf.train.adam(0.1), loss: 'categoricalCrossentropy' });
await pixels.fit(tf.randomUniform([30, 8, 8, 3]), tf.oneHot(tf.tensor1d(rows(30, i => i % 3), 'int32'), 3), { epochs: 3, verbose: 0 });
await dlway.saveModel(pixels, 'smoke-pixels', { input: 'image', output: 'classification' }, { classNames: ['red', 'green', 'blue'] });
console.log('ALL' + ' MODELS SAVED');
`;

// What a downloaded folder's host does: a plain static file server.
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.md': 'text/markdown', '.bin': 'application/octet-stream', '.svg': 'image/svg+xml', '.ts': 'text/plain' };
async function serve(files) {
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, 'http://x').pathname).replace(/^\//, '') || 'index.html';
    const key = files[path] ? path : files[`${path.replace(/\/$/, '')}/index.html`] ? `${path.replace(/\/$/, '')}/index.html` : null;
    if (!key) return void response.writeHead(404).end('not found');
    response.writeHead(200, { 'content-type': TYPES[extname(key)] ?? 'application/octet-stream' }).end(Buffer.from(files[key]));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

const frameOf = () => page.frameLocator('iframe[title="Preview of the web app"]');
/** The preview frame's own page, for what a locator cannot do (read a global). */
const previewPage = () => page.frames().find(f => f.url().endsWith('/deploy-runtime/preview.html'));

try {
  await page.goto(BASE.href);

  // ── Models, trained in the Explorer and kept in the browser ─────────────
  step('train four models');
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
  // The status line is visually hidden when the Explorer is narrow, and is still the line that says the run ended.
  await page.getByText(/run complete · node smoke-models\.js/).waitFor({ state: 'attached', timeout: 180000 });

  // ── The start screen: each model says whether it can be deployed ────────
  step('open Deployment: the start screen');
  await page.getByRole('button', { name: /^Deployment/ }).click();
  await page.mouse.move(820, 420);
  await page.getByRole('heading', { name: 'Put a model in front of people' }).waitFor({ timeout: 60000 });
  for (const name of ['smoke-binary', 'smoke-softmax', 'smoke-multi', 'smoke-pixels']) await page.getByText(name, { exact: true }).first().waitFor({ timeout: 30000 });
  // Each model is read in the background, one at a time; wait until all four have been.
  await page.waitForFunction(() => (document.body.innerText.match(/Ready to deploy/g) ?? []).length >= 4, null, { timeout: 120000 });
  const start = await page.locator('body').innerText();
  expectThat(/Table → no \/ yes/.test(start), 'A binary model should be described as "Table → no / yes".');
  expectThat(/Picture → 3 classes/.test(start), 'A picture model should be described as "Picture → 3 classes".');
  expectThat(/2 outputs/.test(start), 'A model with two outputs should say so.');
  await shot('start');

  // ── Deploy: a working page in the preview, with no setting touched ──────
  step('deploy the binary model');
  await page.getByRole('button', { name: /^Deploy smoke-binary/ }).click();
  await page.getByRole('tab', { name: 'Inputs and outputs' }).waitFor({ timeout: 60000 });
  expectThat((await page.getByLabel('Deployment name').inputValue()) === 'smoke-binary', 'The deployment should be named for its model.');
  await frameOf().locator('h1').waitFor({ timeout: 90000 });
  expectThat((await frameOf().locator('h1').innerText()) === 'smoke-binary', 'The preview should show the page, titled with the model.');
  expectThat(/Runs on your device/.test(await frameOf().locator('.privacy').innerText()), 'The page should say it runs on the visitor\'s device.');
  // "Automatic" in the preview follows the Studio's own theme, as a visitor's page follows theirs.
  const pageBackground = await previewPage().evaluate(() => getComputedStyle(document.querySelector('.dlway-app')).backgroundColor);
  const [red, green, blue] = pageBackground.match(/\d+/g).map(Number);
  const dark = (red + green + blue) / 3 < 100;
  expectThat(dark === (theme === 'dark'), `The preview page should follow the ${theme} theme, its background is ${pageBackground}.`);
  await shot('deployed');

  // The binary model's one sigmoid unit is understood: two class names, not "class_0".
  await page.getByText('One sigmoid unit: the probability of the second label.').waitFor();
  expectThat(await page.getByLabel('Name of class 1').inputValue() === 'no' && await page.getByLabel('Name of class 2').inputValue() === 'yes', 'The binary model should list its two class names.');

  // No dataset profile, so no starting values: a blank form says what is missing instead of answering with a hidden 0.
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('.error').waitFor({ timeout: 15000 });
  expectThat(/Enter a value for X\./.test(await frameOf().locator('.error').innerText()), 'A blank required field should be named, not read as 0.');
  await frameOf().locator('[data-field=x]').fill('0.9');
  await frameOf().locator('[data-field=y]').fill('0.2');
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('.result .big').waitFor({ timeout: 15000 });
  const previewAnswer = await frameOf().locator('.result').innerText();
  const labels = [...previewAnswer.matchAll(/^\s*(no|yes)\s*$/gm)].map(m => m[1]);
  expectThat(labels.length >= 2 && !/class_\d/.test(previewAnswer), `The preview should answer with the class names, got: ${previewAnswer}`);
  const percent = [...previewAnswer.matchAll(/(\d+(?:\.\d+)?)%\s*$/gm)].map(m => Number(m[1])).slice(-2);
  expectThat(Math.abs(percent[0] + percent[1] - 100) <= 0.2, 'The two probabilities should add up to 100%.');
  console.log('  preview answer: ' + previewAnswer.replace(/\s+/g, ' '));

  // ── Checks: loads, answers, reproduces the Studio's answers (also in the preview) ──
  step('checks');
  await page.getByRole('tab', { name: /^Checks/ }).click();
  await page.getByText('Runs in the preview').waitFor({ timeout: 60000 });
  await page.locator('[data-check-status=passed]').filter({ hasText: 'Runs in the preview' }).waitFor({ timeout: 60000 });
  for (const title of ['Inputs and outputs', 'Loads in the runtime', 'Answers in the right form', "Reproduces the Studio's answers"]) {
    await page.locator('[data-check-status=passed]').filter({ hasText: title }).waitFor({ timeout: 15000 });
  }
  await page.getByText('Per prediction', { exact: true }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('span')].some(s => /^(\d+(\.\d+)? ms|\d+(\.\d+)? s)$/.test(s.textContent ?? '')), null, { timeout: 60000 });
  await shot('checks');
  expectThat(await page.getByText("The model card has no licence yet.").count() === 1, 'A model card with no licence should be said to have none.');

  // ── App: the page follows the edits, and the model is not loaded again ──
  step('app: edit the page');
  await page.getByRole('tab', { name: 'App' }).click();
  await previewPage().evaluate(() => { window.__same = window.dlwayModel; });
  await page.getByLabel('Title', { exact: true }).fill('Churn smoke');
  await page.getByLabel('Tagline', { exact: true }).fill('Will they stay?');
  await frameOf().locator('h1', { hasText: 'Churn smoke' }).waitFor({ timeout: 10000 });
  expectThat((await frameOf().locator('.tagline').innerText()) === 'Will they stay?', 'The tagline should follow the edit.');
  await page.getByLabel('Accent colour').fill('#e11d48');
  await page.getByRole('tab', { name: 'Round' }).click();
  const sameModel = await previewPage().evaluate(() => window.__same === window.dlwayModel);
  expectThat(sameModel, 'Editing the page should redraw it, not load the model again.');
  // What was typed and answered stays through the redraw.
  expectThat((await frameOf().locator('[data-field=x]').inputValue()) === '0.9', 'What was typed should stay through a redraw.');
  expectThat(await frameOf().locator('.result .big').count() === 1, 'The answer should stay through a redraw.');
  const css = await previewPage().evaluate(() => document.getElementById('dlway-app-styles').textContent);
  expectThat(css.includes('--accent:#e11d48') && css.includes('--radius:16px'), 'The accent and the corners should be in the page\'s style.');

  // An example from the current values, which a visitor can click.
  await page.getByLabel('Name of the new example').fill('Loyal customer');
  await page.getByRole('button', { name: '+ Add the current values' }).click();
  await frameOf().locator('[data-example="Loyal customer"]').waitFor({ timeout: 10000 });
  await frameOf().locator('[data-field=x]').fill('0.1');
  await frameOf().locator('[data-example="Loyal customer"]').click();
  await frameOf().locator('.result .big').waitFor();
  // The form is filled when the chip is clicked; the page may be drawn again by then (a rebuild finishing), so the value is waited for a moment.
  for (let tries = 0; tries < 20 && (await frameOf().locator('[data-field=x]').inputValue()) !== '0.9'; tries++) await page.waitForTimeout(250);
  expectThat((await frameOf().locator('[data-field=x]').inputValue()) === '0.9', `Clicking an example should fill the form, x is ${await frameOf().locator('[data-field=x]').inputValue()}.`);

  // Batch scoring from a CSV, in the page.
  await page.getByRole('switch', { name: 'Show Batch scoring from a CSV' }).click();
  await frameOf().locator('input[data-input=csv]').waitFor({ timeout: 10000 });
  await frameOf().locator('input[data-input=csv]').setInputFiles({ name: 'rows.csv', mimeType: 'text/csv', buffer: Buffer.from('x,y\n0.9,0.2\n0.1,0.8\n0.5,oops\n') });
  await frameOf().getByText(/Scored 3 rows \(1 could not be scored\)\./).waitFor({ timeout: 30000 });
  const [csvDownload] = await Promise.all([page.waitForEvent('download'), frameOf().getByRole('button', { name: 'Download the results' }).click()]);
  const csvText = await readFile(await csvDownload.path(), 'utf8');
  expectThat(/prediction/.test(csvText.split('\n')[0]) && csvText.trim().split('\n').length === 4, `The scored CSV should have a header and three rows, got: ${csvText}`);
  // Works offline: the page keeps itself in the browser after the first visit (checked below, on the downloaded site).
  await page.getByRole('switch', { name: 'Works offline and can be installed' }).click();
  await shot('app');

  // ── Targets: every target is made from the same bundle ──────────────────
  step('targets');
  await page.getByRole('tab', { name: 'Targets' }).click();
  for (const label of ['Single HTML file', 'Widget', 'JavaScript module', 'Model files']) await page.getByLabel(label, { exact: false }).first().check();
  await page.getByLabel('Streamlit app', { exact: false }).first().waitFor();
  await page.getByRole('tab', { name: 'index.html' }).click();
  expectThat(/DLWAY\.mountApp/.test(await page.locator('pre:visible').first().innerText()), 'The generated index.html should be readable in place.');
  await shot('targets');

  // ── Download the site, serve it from somewhere else, and ask the same question ──
  step('download the web app and serve it elsewhere');
  const download = async card => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator('li', { has: page.getByLabel(card, { exact: false }) }).getByRole('button', { name: 'Download' }).click()]);
    return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
  };
  const web = await download('Web app');
  expectThat(web.name === 'smoke-binary.zip', `The web app should download as smoke-binary.zip, got ${web.name}`);
  const unzipped = unzipSync(new Uint8Array(web.bytes));
  const folder = Object.fromEntries(Object.entries(unzipped).map(([path, bytes]) => [path.replace(/^smoke-binary\//, ''), bytes]));
  for (const path of ['index.html', 'app.json', 'dlway.json', 'tests.json', 'README.md', 'model/model.json', 'runtime/dlway-runtime.js', 'runtime/dlway-widget.js', 'runtime/dlway-runtime.mjs']) expectThat(path in folder, `The download should hold ${path}.`);
  expectThat(JSON.parse(Buffer.from(folder['app.json']).toString()).page.title === 'Churn smoke', 'The download should carry the page as it was edited.');
  const { server, origin } = await serve(folder);
  const site = await context.newPage();
  const siteErrors = [];
  site.on('pageerror', error => siteErrors.push(error.message));
  site.on('console', message => { if (message.type() === 'error' && !/WebGPU|webgl|favicon|Failed to load resource/i.test(message.text())) siteErrors.push(message.text()); });
  await site.goto(origin);
  await site.locator('h1', { hasText: 'Churn smoke' }).waitFor({ timeout: 90000 });
  const report = await site.evaluate(() => window.dlwayModel.runTests());
  expectThat(report.failures.length === 0 && report.total > 0, `The downloaded site's own test cases should pass: ${JSON.stringify(report)}`);
  await site.locator('[data-field=x]').fill('0.9');
  await site.locator('[data-field=y]').fill('0.2');
  await site.locator('[data-action=run]').click();
  await site.locator('.result .big').waitFor({ timeout: 15000 });
  const siteAnswer = await site.locator('.result').innerText();
  expectThat(siteAnswer === previewAnswer, `The downloaded site should give the preview's answer.\nPreview: ${previewAnswer}\nSite: ${siteAnswer}`);
  expectThat(siteErrors.length === 0, `The downloaded site raised errors: ${siteErrors.join(' | ')}`);

  // Offline: after its first visit the page works with no network, and can be installed.
  step('the downloaded site works offline');
  expectThat(await site.locator('link[rel=manifest]').count() === 1 && 'sw.js' in folder && 'manifest.webmanifest' in folder, 'A page set to work offline should carry a manifest and a service worker.');
  await site.evaluate(async () => { await navigator.serviceWorker.ready; });
  await site.waitForFunction(async () => (await caches.keys()).some(k => k.startsWith('dlway-')) && (await (await caches.open((await caches.keys()).find(k => k.startsWith('dlway-')))).keys()).length >= 8, null, { timeout: 60000 });
  await context.setOffline(true);
  try {
    await site.reload();
    await site.locator('h1', { hasText: 'Churn smoke' }).waitFor({ timeout: 60000 });
    await site.locator('[data-field=x]').fill('0.9');
    await site.locator('[data-field=y]').fill('0.2');
    await site.locator('[data-action=run]').click();
    await site.locator('.result .big').waitFor({ timeout: 30000 });
    expectThat((await site.locator('.result').innerText()) === previewAnswer, 'The page, opened with no network, should give the same answer.');
  } finally {
    await context.setOffline(false);
  }
  await site.close();
  server.close();

  // The widget: a published model as an element in someone else's page. The widget target's own example page shows it from the same folder.
  step('the widget target: <dlway-model> and the iframe');
  const widget = await download('Widget');
  expectThat(widget.name === 'smoke-binary-widget.zip', `The widget target should download as smoke-binary-widget.zip, got ${widget.name}`);
  const widgetFolder = Object.fromEntries(Object.entries(unzipSync(new Uint8Array(widget.bytes))).map(([path, bytes]) => [path.replace(/^smoke-binary\//, ''), bytes]));
  expectThat('embed.html' in widgetFolder, 'The widget target should carry an example page.');
  const widgetSite = await serve(widgetFolder);
  const embed = await context.newPage();
  const embedErrors = [];
  embed.on('pageerror', error => embedErrors.push(error.message));
  embed.on('console', message => { if (message.type() === 'error' && !/WebGPU|webgl|favicon|Failed to load resource/i.test(message.text())) embedErrors.push(message.text()); });
  await embed.goto(`${widgetSite.origin}/embed.html`);
  // As a web component: its page lives in a shadow root, apart from the page's own styles.
  await embed.waitForFunction(() => document.querySelector('dlway-model')?.shadowRoot?.querySelector('h1')?.textContent === 'Churn smoke', null, { timeout: 90000 });
  expectThat(await embed.evaluate(() => !document.getElementById('dlway-app-styles') && !!document.querySelector('dlway-model').shadowRoot.getElementById('dlway-app-styles')), "The widget should keep the page's styles inside its shadow root.");
  await embed.evaluate(() => { const root = document.querySelector('dlway-model').shadowRoot; root.querySelector('[data-field=x]').value = '0.9'; root.querySelector('[data-field=y]').value = '0.2'; root.querySelector('[data-action=run]').click(); });
  await embed.waitForFunction(() => document.querySelector('dlway-model').shadowRoot.querySelector('.result .big'), null, { timeout: 30000 });
  // As an iframe: the page tells the frame how tall it is, and the embedding page sizes the frame to it.
  const frame = embed.frameLocator('iframe#dlway-model');
  await frame.locator('h1', { hasText: 'Churn smoke' }).waitFor({ timeout: 60000 });
  await embed.waitForFunction(() => parseInt(document.getElementById('dlway-model').style.height, 10) !== 520, null, { timeout: 15000 });
  expectThat(embedErrors.length === 0, `The embed page raised errors: ${embedErrors.join(' | ')}`);
  await embed.close();
  widgetSite.server.close();

  step('download the single file and open it from disk');
  const single = await download('Single HTML file');
  expectThat(single.name === 'smoke-binary.html', `The single file should be smoke-binary.html, got ${single.name}`);
  const dir = await mkdtemp(join(tmpdir(), 'dlway-deploy-'));
  await writeFile(join(dir, single.name), single.bytes);
  const disk = await context.newPage();
  const diskErrors = [];
  disk.on('pageerror', error => diskErrors.push(error.message));
  await disk.goto(pathToFileURL(join(dir, single.name)).href);
  await disk.locator('h1', { hasText: 'Churn smoke' }).waitFor({ timeout: 90000 });
  await disk.locator('[data-field=x]').fill('0.9');
  await disk.locator('[data-field=y]').fill('0.2');
  await disk.locator('[data-action=run]').click();
  await disk.locator('.result .big').waitFor({ timeout: 15000 });
  expectThat((await disk.locator('.result').innerText()) === previewAnswer, 'The single file, opened from disk, should give the preview\'s answer.');
  expectThat(diskErrors.length === 0, `The single file raised errors: ${diskErrors.join(' | ')}`);
  await disk.close();

  step('download the JavaScript module and the model files');
  const mod = await download('JavaScript module');
  const moduleFiles = unzipSync(new Uint8Array(mod.bytes));
  expectThat('smoke-binary/dlway-model.d.ts' in moduleFiles && 'smoke-binary/runtime/dlway-runtime.mjs' in moduleFiles, 'The module should carry its types and the runtime as an ES module.');
  expectThat(/"no" \| "yes"/.test(Buffer.from(moduleFiles['smoke-binary/dlway-model.d.ts']).toString()), 'The types should know the model\'s classes.');
  const modelOnly = await download('Model files');
  expectThat('smoke-binary/MODEL_CARD.md' in unzipSync(new Uint8Array(modelOnly.bytes)), 'The model files should carry a model card.');

  // The Python targets: the same bundle as a Streamlit app, a Gradio app, an API and a notebook (their running is scripts/deploy-python-smoke.mjs's).
  step('download a Python target');
  await page.getByLabel('Streamlit app', { exact: false }).first().check();
  const streamlit = await download('Streamlit app');
  expectThat(streamlit.name === 'smoke-binary-streamlit.zip', `The Streamlit target should download as smoke-binary-streamlit.zip, got ${streamlit.name}`);
  const streamlitFolder = Object.keys(unzipSync(new Uint8Array(streamlit.bytes))).map(path => path.replace(/^smoke-binary\//, ''));
  for (const path of ['streamlit_app.py', 'dlway_runtime.py', 'dlway_app.py', 'selftest.py', 'requirements.txt', 'Dockerfile', 'dlway.json', 'app.json', 'tests.json']) expectThat(streamlitFolder.includes(path), `The Streamlit download should hold ${path}, it holds ${streamlitFolder.join(', ')}`);
  expectThat(!streamlitFolder.includes('index.html') && !streamlitFolder.some(p => p.startsWith('runtime/')), 'A Python app should not carry the web page or its runtime.');
  // The export to ONNX has been held to TensorFlow.js's numbers by now (scripts/deploy-onnx-smoke.mjs shows how), so the Python app runs on ONNX Runtime and needs no TensorFlow.
  expectThat(streamlitFolder.includes('model/model.onnx') && !streamlitFolder.includes('model/model.json'), `The Python app should hold the ONNX file and not the TensorFlow.js files, it holds ${streamlitFolder.join(', ')}`);
  expectThat(/Python: runs the model on (Keras|ONNX Runtime)/i.test(await page.locator('body').innerText()), 'The Targets section should name the Python targets.');
  await shot('python-targets');

  // ── Publish: the releases are kept, and the one before is one click away ──
  step('publish: releases');
  await page.getByRole('tab', { name: 'Publish' }).click();
  await page.getByRole('heading', { name: 'Releases' }).waitFor();
  expectThat((await page.getByRole('listitem').filter({ hasText: /Unpublished build|Downloaded/ }).count()) >= 2, 'A build and its downloads should be listed as releases.');
  await shot('publish');

  // ── Storage: the deployment's bundles are in the Projects storage manager ──
  step('storage manager');
  expectThat(/This project's deployments use [\d.]+ (KB|MB)/.test(await page.locator('aside[aria-label="Deployments"]').innerText()), 'The list should say what the deployments hold.');
  await page.getByRole('button', { name: /Manage storage/ }).first().click();
  await page.getByRole('tab', { name: 'Storage', exact: true }).waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: /^Deployment\s.*\bitems?$/ }).click();
  const bundleRow = page.getByRole('listitem').filter({ has: page.getByText('smoke-binary', { exact: true }) }).filter({ hasText: /Current release|Unpublished build|Previous release/ }).first();
  await bundleRow.waitFor({ timeout: 60000 });
  expectThat(/\d+ files/.test(await bundleRow.innerText()), 'A bundle should be listed with its files: ' + await bundleRow.innerText());
  await shot('storage');
  await page.getByRole('tab', { name: 'Projects', exact: true }).click();
  await page.getByRole('button', { name: /^Deployment/ }).click();
  await page.mouse.move(820, 420);

  // ── The picture model: the camera goes through the Studio, not the frame ──
  step('picture model with the camera');
  await page.getByRole('button', { name: '+ New' }).click();
  await page.getByRole('button', { name: /^Deploy smoke-pixels/ }).click();
  await frameOf().locator('.drop').waitFor({ timeout: 90000 });
  await frameOf().getByRole('button', { name: 'Use the camera' }).click();
  await page.getByRole('dialog', { name: 'Take a photo' }).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Take photo', exact: true }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(800);
  await shot('camera');
  await page.getByRole('button', { name: 'Take photo', exact: true }).click();
  await frameOf().locator('img.preview').waitFor({ timeout: 15000 });
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('.result .big').waitFor({ timeout: 30000 });
  expectThat(['red', 'green', 'blue'].includes(await frameOf().locator('.result .big').innerText()), 'The photo should be classified with the model\'s class names.');
  // The frame itself is not given the camera.
  const frameCamera = await previewPage().evaluate(async () => { try { await navigator.mediaDevices.getUserMedia({ video: true }); return 'granted'; } catch (e) { return e.name; } });
  expectThat(frameCamera !== 'granted', 'The sandboxed preview frame must not be given the camera.');
  const policy = await page.evaluate(async () => (await fetch('/studio/projects', { method: 'HEAD' })).headers.get('permissions-policy'));
  expectThat(policy === 'camera=(self), microphone=(self), geolocation=()', `The Studio's header should allow the camera for itself only, got ${policy}`);
  await shot('picture');

  // ── A model with two outputs: each is shown ─────────────────────────────
  step('model with two outputs');
  await page.getByRole('button', { name: '+ New' }).click();
  await page.getByRole('button', { name: /^Deploy smoke-multi/ }).click();
  await frameOf().locator('[data-field=x]').waitFor({ timeout: 90000 });
  await frameOf().locator('[data-field=x]').fill('0.7');
  await frameOf().locator('[data-field=y]').fill('0.3');
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('.result').nth(1).waitFor({ timeout: 15000 });
  expectThat((await frameOf().locator('.result h3.name').allInnerTexts()).join().toLowerCase() === 'species,total', 'Both outputs should be shown, each with its name.');

  // ── Hugging Face models: every task has a page (scripts/deploy-hub-ui-smoke.mjs runs one end to end) ──
  step('Hugging Face tasks: each has a page, and its Python app is a download');
  await page.getByRole('button', { name: '+ New' }).click();
  await page.getByRole('tab', { name: 'A Hugging Face model' }).click();
  for (const task of ['Zero-shot text classification', 'Question answering', 'Object detection', 'Speech to text', 'Chat and text generation']) await page.getByRole('button', { name: task, exact: true }).waitFor();
  expectThat(!/not available yet/.test(await page.locator('body').innerText()), 'No Hugging Face task should be marked as not available.');
  await shot('hub-tasks');
  // A small text model, set up (nothing is downloaded: the page asks first), and its Python app, made from the same deployment: files for a person to run (that they run is
  // scripts/deploy-python-smoke.mjs's).
  await page.getByLabel('Model id').fill('Xenova/distilbert-base-uncased-finetuned-sst-2-english');
  await page.getByRole('button', { name: 'Look it up' }).click();
  await page.getByText('Runs in a browser', { exact: true }).waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Set up the page' }).click();
  await page.getByRole('tab', { name: 'Targets' }).click();
  await page.getByLabel('Streamlit app', { exact: false }).first().waitFor();
  const [hubZip] = await Promise.all([page.waitForEvent('download'), page.locator('li', { has: page.getByLabel('Streamlit app', { exact: false }) }).getByRole('button', { name: 'Download' }).click()]);
  const hubFiles = Object.keys(unzipSync(new Uint8Array(await readFile(await hubZip.path())))).map(path => path.replace(/^[^/]+\//, ''));
  for (const path of ['streamlit_app.py', 'hub_model.py', 'requirements.txt', 'README.md']) expectThat(hubFiles.includes(path), `The Hugging Face app should hold ${path}, it holds ${hubFiles.join(', ')}`);
  expectThat(/streamlit\.zip$/.test(hubZip.suggestedFilename()), `The download should be named for the app, got ${hubZip.suggestedFilename()}`);

  // ── A build that would not fit is refused up front, with a reason, and nothing is stored for it ──
  step('a build with no room is refused');
  await page.locator('aside[aria-label="Deployments"]').getByRole('button', { name: /^smoke-binary/ }).click();
  await page.getByRole('tab', { name: 'App' }).click();
  await page.evaluate(() => { navigator.storage.estimate = async () => ({ quota: 400000, usage: 390000 }); });
  await page.getByLabel('Title', { exact: true }).fill('Churn smoke, no room');
  await page.getByText('There is no room in this browser to build this.').waitFor({ timeout: 30000 });
  expectThat(/needs about [\d.]+ (KB|MB) and [\d.]+ (KB|B) is free/.test(await page.locator('body').innerText()), 'The refusal should say what the build needs and what is free.');
  await shot('refused');
  await page.evaluate(() => { delete navigator.storage.estimate; });
  await page.getByLabel('Title', { exact: true }).fill('Churn smoke');
  await page.getByText('There is no room in this browser to build this.').waitFor({ state: 'detached', timeout: 30000 });

  // ── A narrow window: the preview moves behind a button instead of squeezing the sections ──
  step('narrow window');
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.locator('aside[aria-label="Deployments"]').getByRole('button', { name: /^smoke-binary/ }).click();
  await page.getByRole('tab', { name: 'Inputs and outputs' }).waitFor();
  expectThat(!(await page.locator('aside[aria-label="Preview"]').isVisible()), 'The preview should not take its own column in a narrow window.');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await page.locator('aside[aria-label="Preview"]').waitFor({ state: 'visible' });
  await shot('narrow');
  await page.setViewportSize({ width: 1440, height: 1000 });
  expectThat(await page.locator('aside[aria-label="Preview"]').isVisible(), 'The preview should have its own column again in a wide window.');

  console.log('Deployment: four models trained → listed with what each is → deployed with one click → page works in the sandboxed preview → checks pass in the frame → edits redraw without reloading the model → example, batch CSV → every target downloads → the downloaded site and the single file give the preview\'s answer → releases kept and listed in the storage manager → camera through the Studio, not the frame → two outputs → every Hugging Face task has a page, and its Python app downloads → a build with no room is refused with a reason → a narrow window puts the preview behind a button.');
  console.log('Page errors: ' + JSON.stringify(failures));
  if (failures.length) throw new Error(failures.join('\n'));
} catch (error) {
  console.log((await page.locator('body').innerText().catch(() => '')).slice(-3500));
  await shot('failure').catch(() => {});
  throw error;
} finally {
  await browser.close();
}
