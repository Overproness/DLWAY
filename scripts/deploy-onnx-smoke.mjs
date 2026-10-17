// Local browser smoke test for the ONNX side of Deployment (deployment_module_plan.md, phase 7). Login responses are mocked; no real credentials are used.
//
// A person trains a table model and a small convolutional picture model in the Explorer, opens Deployment and the Targets section, and watches the ONNX export be offered only after ONNX
// Runtime Web (running in a sandboxed frame) has given TensorFlow.js's numbers. They run the page on ONNX Runtime in the preview, get the same answers as on TensorFlow.js, store the
// weights as 8-bit integers and see the size saved and the answers move, download the web app and its Gradio app, and the downloaded site (served from somewhere else, loading ONNX
// Runtime from its CDN under its hash) answers as the preview did. The Gradio app needs no TensorFlow.
//
// Then they bring in models made elsewhere: an ONNX picture model that takes its channels first (as PyTorch writes it) and a Teachable Machine download. Each is read in the browser, becomes a
// deployment whose page gives the numbers the file's own runtime gives, and (the ONNX one) is checked in a sandboxed frame.
//
//   node scripts/deploy-onnx-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser; RESEARCH_THEME=dark runs it in the dark theme. Screenshots land in .research-validation/.
// The downloaded page loads ONNX Runtime from jsDelivr, so this test needs the network.
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

// The files to bring in, made by the unit tests' own code.
const importFiles = resolve('.research-validation/import-files');
const made = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vitest', 'run', '__tests__/deploy/importFixtures.test.ts'], { env: { ...process.env, DLWAY_IMPORT_FILES: importFiles }, encoding: 'utf8', shell: process.platform === 'win32' });
if (made.status !== 0) { console.log(made.stdout + made.stderr); console.log('FAIL: the files to bring in could not be written.'); process.exit(1); }
const expectedAnswers = JSON.parse(await readFile(join(importFiles, 'expected.json'), 'utf8'));

const BASE = new URL(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio/projects');
const theme = process.env.RESEARCH_THEME === 'dark' ? 'dark' : 'light';
const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: theme, acceptDownloads: true });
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
page.on('console', message => { if (message.type() === 'error' && !/WebGPU|webgl|favicon|Failed to load resource|Permissions policy violation/i.test(message.text())) console.log('Browser console: ' + message.text().slice(0, 300)); });

const shot = async name => {
  for (let attempt = 1; ; attempt++) {
    try { return await page.screenshot({ path: `.research-validation/deploy-onnx-${name}${theme === 'dark' ? '-dark' : ''}.png`, timeout: 30000 }); } catch (error) { if (attempt === 3) throw error; await page.waitForTimeout(1000); }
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

const TRAIN = `const tf = require('@tensorflow/tfjs');
const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const xs = tf.tensor2d(rows(60, i => [((i * 37) % 100) / 100, ((i * 53) % 100) / 100]));
const bin = tf.tensor2d(rows(60, i => [((i * 37) % 100) / 100 > 0.5 ? 1 : 0]));
const binary = tf.sequential({ layers: [tf.layers.dense({ inputShape: [2], units: 6, activation: 'relu' }), tf.layers.dense({ units: 1, activation: 'sigmoid' })] });
binary.compile({ optimizer: tf.train.adam(0.1), loss: 'binaryCrossentropy' });
await binary.fit(xs, bin, { epochs: 12, verbose: 0 });
await dlway.saveModel(binary, 'onnx-binary', { input: 'tabular', output: 'classification' }, { featureNames: ['x', 'y'], classNames: ['no', 'yes'] });

const colours = tf.sequential({ layers: [tf.layers.conv2d({ inputShape: [8, 8, 3], filters: 4, kernelSize: 3, activation: 'relu' }), tf.layers.maxPooling2d({ poolSize: 2 }), tf.layers.globalAveragePooling2d({}), tf.layers.dense({ units: 3, activation: 'softmax' })] });
colours.compile({ optimizer: tf.train.adam(0.1), loss: 'categoricalCrossentropy' });
await colours.fit(tf.randomUniform([30, 8, 8, 3]), tf.oneHot(tf.tensor1d(rows(30, i => i % 3), 'int32'), 3), { epochs: 3, verbose: 0 });
await dlway.saveModel(colours, 'onnx-colours', { input: 'image', output: 'classification' }, { classNames: ['red', 'green', 'blue'] });
console.log('ALL' + ' MODELS SAVED');
`;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.md': 'text/markdown', '.bin': 'application/octet-stream', '.onnx': 'application/octet-stream', '.svg': 'image/svg+xml' };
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
/** What an answer says, read from the page's text and not from how it was laid out: the label, and the percentages in the order shown. */
const answerOf = async root => ({ label: ((await root.locator('.result .big').first().textContent()) ?? '').trim(), percents: [...(((await root.locator('.result').first().textContent()) ?? '').matchAll(/(\d+(?:\.\d+)?)%/g))].map(m => Number(m[1])) });
const sameAnswer = (a, b) => a.label === b.label && a.percents.length === b.percents.length && a.percents.every((v, i) => Math.abs(v - b.percents[i]) <= 0.2);
const frameOf = () => page.frameLocator('iframe[title="Preview of the web app"]');
const waitOnnx = () => page.locator('aside[aria-label=Preview]').getByText(/onnx-wasm/).waitFor({ timeout: 120000 });
/** The preview has loaded the model on TensorFlow.js (and the page it shows is no longer the ONNX one). */
const waitTfjs = () => page.waitForFunction(() => { const t = document.querySelector('aside[aria-label=Preview]')?.innerText ?? ''; return /(webgl|webgpu|cpu|wasm) ·/.test(t) && !/onnx-wasm/.test(t); }, null, { timeout: 120000 });
/** The preview frame that shows the page (the hidden one that checks the export has a query on its address). */
const shownFrame = () => page.frames().find(f => f.url().endsWith('/deploy-runtime/preview.html'));
const download = async card => {
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('li', { has: page.getByLabel(card, { exact: false }) }).getByRole('button', { name: 'Download' }).click()]);
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
};

try {
  await page.goto(BASE.href);

  step('train a table model and a convolutional picture model');
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await page.getByRole('dialog').getByRole('button').filter({ hasText: /TensorFlow\.js/ }).first().click();
  await page.waitForURL(/\/studio\/explorer/, { timeout: 60000 });
  await page.getByRole('heading', { name: 'Explorer', exact: true }).waitFor({ timeout: 60000 });
  await page.locator('.monaco-editor:visible').first().waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'New file', exact: true }).first().click();
  await page.getByLabel(/^File name/).fill('onnx-models.js');
  await page.keyboard.press('Enter');
  await row('onnx-models.js').waitFor();
  await page.waitForTimeout(300);
  await setFileText('onnx-models.js', TRAIN);
  await page.keyboard.press('Control+s');
  await page.getByRole('button', { name: /^Runtime for the open file: TF\.js.*, ready$/ }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await page.getByText(/run complete · node onnx-models\.js/).waitFor({ state: 'attached', timeout: 180000 });

  step('deploy the table model');
  await page.getByRole('button', { name: /^Deployment/ }).click();
  await page.mouse.move(820, 420);
  await page.getByRole('heading', { name: 'Put a model in front of people' }).waitFor({ timeout: 60000 });
  await page.waitForFunction(() => (document.body.innerText.match(/Ready to deploy/g) ?? []).length >= 2, null, { timeout: 120000 });
  await page.getByRole('button', { name: /^Deploy onnx-binary/ }).click();
  await page.getByRole('tab', { name: 'Inputs and outputs' }).waitFor({ timeout: 60000 });
  await frameOf().locator('h1').waitFor({ timeout: 90000 });

  step('targets: the ONNX export is offered once ONNX Runtime Web has given TensorFlow.js\'s numbers');
  await page.getByRole('tab', { name: 'Targets' }).click();
  await page.getByText('How the model runs').waitFor({ timeout: 30000 });
  await page.getByText('ONNX offered', { exact: true }).waitFor({ timeout: 120000 });
  // The Python targets are rebuilt from the ONNX form once it is offered.
  await page.getByText(/Python: runs the model on ONNX Runtime/i).waitFor({ timeout: 60000 });
  const offered = await page.locator('body').innerText();
  const verdict = /ONNX Runtime Web gave TensorFlow\.js's numbers on all (\d+) sample inputs and on (\d+) others/.exec(offered);
  expectThat(verdict && Number(verdict[1]) >= 3 && Number(verdict[2]) >= 8, `The card should say what the check covered, got: ${offered.slice(offered.indexOf('ONNX offered') - 100, offered.indexOf('ONNX offered') + 400)}`);
  expectThat(/Python: runs the model on ONNX Runtime/i.test(offered), 'The Python targets should run on ONNX Runtime once the export is offered.');
  expectThat(/A Python app needs ONNX Runtime/.test(offered) && !/needs TensorFlow/.test(offered), 'The Python note should say no TensorFlow is needed.');
  await shot('offered');

  // The page on TensorFlow.js first: the answer to compare with.
  await frameOf().locator('[data-field=x]').fill('0.9');
  await frameOf().locator('[data-field=y]').fill('0.2');
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('.result .big').waitFor({ timeout: 15000 });
  const tfjsAnswer = await answerOf(frameOf());
  const tfjsBackend = await page.locator('aside[aria-label=Preview]').innerText();
  expectThat(!/onnx-wasm/.test(tfjsBackend), `The preview starts on TensorFlow.js, got: ${tfjsBackend}`);

  step('run the page on ONNX Runtime Web in the preview');
  await page.getByRole('tab', { name: 'ONNX Runtime Web' }).click();
  await waitOnnx();
  await frameOf().locator('[data-field=x]').waitFor({ timeout: 60000 });
  await frameOf().locator('[data-field=x]').fill('0.9');
  await frameOf().locator('[data-field=y]').fill('0.2');
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('.result .big').waitFor({ timeout: 15000 });
  const onnxAnswer = await answerOf(frameOf());
  expectThat(sameAnswer(onnxAnswer, tfjsAnswer), `ONNX Runtime and TensorFlow.js should give the same answer.
TF.js: ${JSON.stringify(tfjsAnswer)}
ONNX: ${JSON.stringify(onnxAnswer)}`);
  const inFrame = await shownFrame().evaluate(async () => ({ backend: window.dlwayModel.backend, tests: await window.dlwayModel.runTests(), format: window.dlwayModel.manifest.model.format, library: typeof window.ort, tf: typeof window.tf }));
  expectThat(inFrame.format === 'onnx' && inFrame.backend === 'onnx-wasm' && inFrame.library === 'object', `The frame should run the ONNX model on ONNX Runtime: ${JSON.stringify(inFrame)}`);
  expectThat(inFrame.tests.total > 0 && inFrame.tests.failures.length === 0, `The bundle's own sample inputs should pass on ONNX Runtime Web: ${JSON.stringify(inFrame.tests)}`);
  console.log(`  TF.js: ${JSON.stringify(tfjsAnswer)}
  ONNX:  ${JSON.stringify(onnxAnswer)}`);
  await shot('onnx-preview');

  step('checks: the report says the page runs on ONNX Runtime');
  await page.getByRole('tab', { name: /^Checks/ }).click();
  await page.locator('[data-check-status=passed]').filter({ hasText: 'ONNX Runtime gives TensorFlow.js\'s numbers' }).waitFor({ timeout: 60000 });
  await page.getByText(/ONNX Runtime Web \(\d+(\.\d+)? MB, mostly its engine\)/).waitFor({ timeout: 30000 });

  step('weights as 8-bit integers: the size saved and the answers\' change are shown first');
  await page.getByRole('tab', { name: 'Targets' }).click();
  await page.getByText(/16-bit: .* smaller · 8-bit: .* smaller/).waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: '8-bit' }).click();
  await page.getByText(/The answers move by up to/).waitFor({ timeout: 30000 });
  expectThat(/not on your data's held-out rows/.test(await page.locator('body').innerText()), 'The preview of the precision should say it is not measured on held-out rows.');
  await page.getByRole('tab', { name: 'TensorFlow.js' }).click();
  await waitTfjs();
  await frameOf().locator('[data-field=x]').waitFor({ timeout: 60000 });
  await frameOf().locator('[data-field=x]').fill('0.9');
  await frameOf().locator('[data-field=y]').fill('0.2');
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('.result .big').waitFor({ timeout: 15000 });
  const quantised = await answerOf(frameOf());
  expectThat(quantised.label === tfjsAnswer.label, `The 8-bit model should still pick ${tfjsAnswer.label}, got: ${JSON.stringify(quantised)}`);
  const quantisedFiles = await shownFrame().evaluate(() => window.dlwayModel.manifest.files.filter(f => f.path.startsWith('model/')).map(f => ({ path: f.path, size: f.size })));
  expectThat(quantisedFiles.some(f => f.path.endsWith('.bin')), 'The 8-bit model should be TensorFlow.js files.');
  await shot('eight-bit');
  await page.getByRole('tab', { name: '32-bit' }).click();

  step('download the web app on ONNX Runtime, serve it from somewhere else, ask the same question');
  await page.getByRole('tab', { name: 'ONNX Runtime Web' }).click();
  await waitOnnx();
  await page.getByRole('button', { name: 'Download', exact: true }).first().waitFor();
  await page.waitForFunction(() => !document.querySelector('button[disabled][title="The page is being built again after a change"]'), null, { timeout: 60000 });
  const web = await download('Web app');
  const folder = Object.fromEntries(Object.entries(unzipSync(new Uint8Array(web.bytes))).map(([path, bytes]) => [path.replace(/^onnx-binary\//, ''), bytes]));
  expectThat('model/model.onnx' in folder && !('model/model.json' in folder), `The download should hold the ONNX file and no TensorFlow.js files, got ${Object.keys(folder).filter(p => p.startsWith('model/'))}`);
  const manifest = JSON.parse(Buffer.from(folder['dlway.json']).toString());
  expectThat(manifest.runtime.backend === 'onnx' && /^sha384-/.test(manifest.runtime.onnx.integrity), 'The manifest should name ONNX Runtime and its hash.');
  expectThat(Buffer.from(folder['index.html']).toString().includes(`integrity="${manifest.runtime.onnx.integrity}"`), 'The page should load ONNX Runtime under its hash.');
  const { server, origin } = await serve(folder);
  const site = await context.newPage();
  const siteErrors = [];
  site.on('pageerror', error => siteErrors.push(error.message));
  site.on('console', message => { if (message.type() === 'error' && !/WebGPU|webgl|favicon|Failed to load resource/i.test(message.text())) siteErrors.push(message.text()); });
  await site.goto(origin);
  await site.locator('[data-field=x]').waitFor({ timeout: 120000 });
  const report = await site.evaluate(() => window.dlwayModel.runTests());
  expectThat(report.failures.length === 0 && report.total > 0, `The downloaded site's own test cases should pass on ONNX Runtime Web: ${JSON.stringify(report)}`);
  await site.locator('[data-field=x]').fill('0.9');
  await site.locator('[data-field=y]').fill('0.2');
  await site.locator('[data-action=run]').click();
  await site.locator('.result .big').waitFor({ timeout: 15000 });
  const siteAnswer = await answerOf(site);
  expectThat(sameAnswer(siteAnswer, onnxAnswer), `The downloaded site should give the preview's answer.
Preview: ${JSON.stringify(onnxAnswer)}
Site: ${JSON.stringify(siteAnswer)}`);
  expectThat(siteErrors.length === 0, `The downloaded site raised errors: ${siteErrors.join(' | ')}`);
  await site.close();
  server.close();

  step('the Gradio app is made for ONNX Runtime: no TensorFlow in its requirements');
  await page.getByLabel('Gradio app', { exact: false }).first().check();
  const gradio = await download('Gradio app');
  const gradioFiles = unzipSync(new Uint8Array(gradio.bytes));
  const gradioNames = Object.keys(gradioFiles).map(p => p.replace(/^onnx-binary\//, ''));
  expectThat(gradioNames.includes('model/model.onnx') && gradioNames.includes('app.py'), `The Gradio app should carry the ONNX file: ${gradioNames}`);
  const requirements = Buffer.from(gradioFiles['onnx-binary/requirements.txt']).toString();
  expectThat(/onnxruntime==/.test(requirements) && !/tensorflow|tf-keras/.test(requirements), `The Gradio app should not need TensorFlow:\n${requirements}`);
  console.log('  requirements.txt: ' + requirements.trim().replace(/\n/g, ', '));

  step('a convolutional picture classifier: exported, held to TensorFlow.js, run on ONNX Runtime Web');
  await page.getByRole('button', { name: '+ New' }).click();
  await page.getByRole('button', { name: /^Deploy onnx-colours/ }).click();
  await frameOf().locator('.drop').waitFor({ timeout: 90000 });
  await page.getByRole('tab', { name: 'Targets' }).click();
  await page.getByText('ONNX offered', { exact: true }).waitFor({ timeout: 120000 });
  await page.getByRole('tab', { name: 'ONNX Runtime Web' }).click();
  await waitOnnx();
  // A picture of a different size from the model's, scaled by plain code that has to do what TensorFlow.js does.
  const pictureRows = async () => shownFrame().evaluate(async () => {
    const width = 17;
    const height = 13;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i++) data[i] = (i * 37 + (i >> 3) * 11) % 256;
    return window.dlwayModel.predictRaw({ width, height, data });
  });
  const onnxRows = await pictureRows();
  await page.getByRole('tab', { name: 'TensorFlow.js' }).click();
  await waitTfjs();
  const tfjsRows = await pictureRows();
  const worst = Math.max(...onnxRows[0].map((v, i) => Math.abs(v - tfjsRows[0][i])));
  expectThat(worst < 1e-3, `A picture of another size should give the same numbers on both libraries; worst difference ${worst}\nONNX ${onnxRows[0]}\nTF.js ${tfjsRows[0]}`);
  console.log(`  a 17×13 picture, three class scores: ONNX ${onnxRows[0].map(v => v.toFixed(5))} · TF.js ${tfjsRows[0].map(v => v.toFixed(5))} (worst difference ${worst.toExponential(1)})`);

  // ── Models made elsewhere ──────────────────────────────────────────────
  const closeTo = (a, b, message) => { expectThat(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-4), `${message}\n  got    ${a}\n  wanted ${b}`); };

  step('bring in an ONNX file made elsewhere: read in the browser, checked in a frame, answering as ONNX Runtime does');
  await page.getByRole('button', { name: '+ New' }).click();
  await page.getByRole('tab', { name: 'A model file' }).click();
  await page.locator('input[aria-label="Model files"]').setInputFiles(join(importFiles, 'pytorch-style.onnx'));
  await page.getByText('ONNX, made by pytorch').waitFor({ timeout: 60000 });
  const onnxCard = await page.locator('body').innerText();
  expectThat(/Takes: a picture, scaled to 8 × 8 with 3 channels/.test(onnxCard), `The file's input should be read as a picture: ${onnxCard.slice(0, 600)}`);
  expectThat(/Gives: one of class_0, class_1, class_2/.test(onnxCard), 'The file ends in a Softmax over three classes.');
  await shot('import-onnx-read');
  await page.getByRole('button', { name: 'Deploy it' }).click();
  await page.getByRole('tab', { name: 'Inputs and outputs' }).waitFor({ timeout: 60000 });
  await page.getByText('Pixel values the model was trained on').waitFor({ timeout: 30000 });
  await page.getByRole('tab', { name: '-1 to 1' }).click();
  await waitOnnx();
  await frameOf().locator('.drop').waitFor({ timeout: 90000 });
  closeTo(Array.from((await pictureRows())[0]), expectedAnswers.onnx, 'The imported ONNX model should answer a 17 × 13 picture as ONNX Runtime does for the file, in the preview (ONNX Runtime Web, channels first, scaled to -1..1).');
  console.log('  17 × 13 picture, ONNX Runtime Web in the preview: ' + Array.from((await pictureRows())[0]).map(v => v.toFixed(5)).join(', '));
  await shot('import-onnx-deployed');

  step('its checks run in a frame and the sample answers are said to be ONNX Runtime\'s own');
  await page.getByRole('tab', { name: /^Checks/ }).click();
  // What a file does not say (the columns' names, the classes', the pixel scale) is a warning on its first check, not a pass.
  await page.locator('[data-check-status=warning]').filter({ hasText: 'Inputs and outputs' }).waitFor({ timeout: 90000 });
  for (const title of ['Loads in the runtime', 'Answers in the right form', "Reproduces the Studio's answers"]) await page.locator('[data-check-status=passed]').filter({ hasText: title }).waitFor({ timeout: 90000 });
  await page.locator('[data-check-status=passed]').filter({ hasText: "Answers held to the file's own" }).waitFor({ timeout: 30000 });

  step('its Python apps need no TensorFlow, and the channels-first model is made for them too');
  await page.getByRole('tab', { name: 'Targets' }).click();
  await page.getByText('This model is an ONNX file you brought in.').waitFor({ timeout: 30000 });
  await page.getByLabel('Gradio app', { exact: false }).first().check();
  const importedGradio = await download('Gradio app');
  const importedFiles = unzipSync(new Uint8Array(importedGradio.bytes));
  const importedNames = Object.keys(importedFiles).map(p => p.replace(/^[^/]+\//, ''));
  expectThat(importedNames.includes('model/model.onnx') && importedNames.includes('app.py'), `The imported model's Gradio app should carry the ONNX file: ${importedNames}`);
  const importedRequirements = Buffer.from(importedFiles[Object.keys(importedFiles).find(p => p.endsWith('requirements.txt'))]).toString();
  expectThat(/onnxruntime==/.test(importedRequirements) && !/tensorflow|tf-keras/.test(importedRequirements), `The imported model's Gradio app should not need TensorFlow:\n${importedRequirements}`);
  const importedManifest = JSON.parse(Buffer.from(importedFiles[Object.keys(importedFiles).find(p => p.endsWith('dlway.json'))]).toString());
  expectThat(importedManifest.signature.input.layout === 'chw' && importedManifest.signature.input.scale === '-1..1', `The manifest should say the pictures go in channels first, scaled to -1..1: ${JSON.stringify(importedManifest.signature.input)}`);

  step('bring in files written by skl2onnx and torch.onnx.export: the converter\'s default is refused with the fix, the others give the numbers the framework gave');
  const realDir = resolve('__tests__/deploy/fixtures/real-onnx');
  const real = Object.fromEntries(JSON.parse(await readFile(join(realDir, 'manifest.json'), 'utf8')).cases.map(c => [c.file, c]));
  await page.getByRole('button', { name: '+ New' }).click();
  await page.getByRole('tab', { name: 'A model file' }).click();
  await page.locator('input[aria-label="Model files"]').setInputFiles(join(realDir, 'sklearn-logistic-zipmap.onnx'));
  await page.getByText(/list of maps \(the ZipMap/).first().waitFor({ timeout: 60000 });
  expectThat(/'zipmap': False/.test(await page.locator('body').innerText()), 'The refusal should say how to convert the model again.');
  expectThat(await page.getByRole('button', { name: 'Deploy it' }).isDisabled(), 'A file whose probabilities are a list of maps cannot be deployed.');
  await shot('import-sklearn-zipmap');
  for (const [file, producer] of [['sklearn-logistic.onnx', 'skl2onnx'], ['sklearn-forest.onnx', 'skl2onnx']]) {
    const c = real[file];
    await page.getByRole('button', { name: '+ New' }).click();
    await page.getByRole('tab', { name: 'A model file' }).click();
    await page.locator('input[aria-label="Model files"]').setInputFiles(join(realDir, file));
    await page.getByText(`ONNX, made by ${producer}`).waitFor({ timeout: 60000 });
    await page.getByRole('button', { name: 'Deploy it' }).click();
    await page.getByRole('tab', { name: 'Inputs and outputs' }).waitFor({ timeout: 60000 });
    await waitOnnx();
    for (const [i, value] of c.sample[0].entries()) await frameOf().locator(`[data-field=feature_${i}]`).fill(String(value));
    await frameOf().locator('[data-action=run]').click();
    await frameOf().locator('.result').first().waitFor({ timeout: 30000 });
    // The file has two outputs (the label and the probabilities), and the page shows each in a result of its own.
    const everyResult = (await frameOf().locator('.result').allTextContents()).join(' ');
    console.log('  the page says: ' + everyResult.replace(/\s+/g, ' ').slice(0, 200));
    const wanted = c.expected.probabilities.map(v => (v * 100).toFixed(1));
    expectThat(wanted.every(v => everyResult.includes(`${v}%`)), `${file}: the page should show the probabilities scikit-learn gave (${wanted.join(', ')} %): ${everyResult.replace(/\s+/g, ' ')}`);
    console.log(`  ${file}: scikit-learn ${wanted.join(', ')} %, and the page on ONNX Runtime Web shows each of them`);
    await shot(`import-${file.replace('.onnx', '')}`);
  }

  step('bring in a Teachable Machine download: the zip is opened, the labels become the classes, pixels are -1 to 1');
  await page.getByRole('button', { name: '+ New' }).click();
  await page.getByRole('tab', { name: 'A model file' }).click();
  await page.locator('input[aria-label="Model files"]').setInputFiles(join(importFiles, 'teachable-machine.zip'));
  await page.getByText('Teachable Machine', { exact: true }).waitFor({ timeout: 60000 });
  expectThat(/Gives: one of Cup, Plate/.test(await page.locator('body').innerText()), 'The labels of the download should be the classes.');
  await page.getByRole('button', { name: 'Deploy it' }).click();
  await page.getByRole('tab', { name: 'Inputs and outputs' }).waitFor({ timeout: 60000 });
  await frameOf().locator('.drop').waitFor({ timeout: 90000 });
  expectThat(await page.getByRole('tab', { name: '-1 to 1' }).getAttribute('aria-selected') === 'true', 'Pixel values should already be set to -1 to 1.');
  await waitTfjs();
  closeTo(Array.from((await pictureRows())[0]), expectedAnswers.teachable, 'The imported Teachable Machine model should answer the 17 × 13 picture as TensorFlow.js does for the file.');
  await shot('import-teachable');

  expectThat(failures.length === 0, `The page raised errors: ${failures.join(' | ')}`);
  console.log('\nONNX: the export is held to TensorFlow.js before it is offered → the page runs on ONNX Runtime Web in the preview and as a downloaded site, with the same answers → 8-bit weights shown with their cost first → the Gradio app needs no TensorFlow → a convolutional picture model gives the same numbers on both libraries → an ONNX file made elsewhere (channels first, 64-bit ids allowed) is read, checked in a frame and served on ONNX Runtime Web with the answers of the file itself → a Teachable Machine download is deployed with its labels and its pixel scale.');
} catch (error) {
  console.log('FAIL: ' + (error instanceof Error ? error.message : String(error)));
  try { await shot('failure'); } catch { /* the page may be gone */ }
  process.exitCode = 1;
} finally {
  await browser.close();
}
process.exit(process.exitCode ?? 0);
