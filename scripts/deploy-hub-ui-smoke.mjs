// Local browser smoke test for putting a Hugging Face model in front of people, from Deployment. Login responses are mocked; no credential is used and nothing is published.
//
// A person with an empty project opens Deployment, chooses "A Hugging Face model", starts from a small zero-shot classifier, reads what Hugging Face says about it (that it runs in a
// browser, its licence, the precisions it comes in), and sets up the page. The preview, in its sandboxed frame, loads the model in a worker and sorts a text into the labels they type;
// the Checks section runs the model and says what it answered; changing the page's title redraws it without loading the model again; copying the model's files into the page makes
// the preview run from them (the frame loads them from the files it was given, not from Hugging Face). The Publish section offers the places a page can go (and not a model repository,
// for a model that is on the Hub already) and the downloaded folder holds the page, the worker and the copied model. Then the same for a speech model: it waits to be asked before it
// downloads, writes down a recording of President Kennedy, and takes a recording through the Studio's microphone dialog.
//
//   node scripts/deploy-hub-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the other smoke tests; RESEARCH_THEME=dark runs it in the dark theme. Screenshots land in
// .research-validation/. The models, transformers.js and the sample recording come from the network.
import { readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const BASE = new URL(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio/projects');
const theme = process.env.RESEARCH_THEME === 'dark' ? 'dark' : 'light';
const JFK = '.research-validation/jfk.wav';
try { await stat(JFK); } catch {
  const response = await fetch('https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/jfk.wav');
  if (!response.ok) throw new Error(`Could not fetch the sample recording (${response.status}).`);
  await mkdir('.research-validation', { recursive: true });
  await writeFile(JFK, Buffer.from(await response.arrayBuffer()));
}

const browser = await chromium.launch({
  executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: theme, acceptDownloads: true, permissions: ['microphone'] });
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
    try { return await page.screenshot({ path: `.research-validation/hub-${name}${theme === 'dark' ? '-dark' : ''}.png`, timeout: 30000 }); } catch (error) { if (attempt === 3) throw error; await page.waitForTimeout(1000); }
  }
};
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const step = name => console.log(`· ${name}`);
const frameOf = () => page.frameLocator('iframe[title="Preview of the web app"]');
const ready = () => frameOf().locator('.status [role=status]', { hasText: /^Ready/ }).waitFor({ timeout: 300000 });

try {
  await page.goto(BASE.href);
  step('open Deployment in a new project');
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await page.getByRole('dialog').getByRole('button').filter({ hasText: /TensorFlow\.js/ }).first().click();
  await page.waitForURL(/\/studio\/explorer/, { timeout: 60000 });
  await page.getByRole('heading', { name: 'Explorer', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: /^Deployment/ }).click();
  await page.mouse.move(820, 420);
  await page.getByRole('heading', { name: 'Put a model in front of people' }).waitFor({ timeout: 60000 });

  // ── Choose a model and read what Hugging Face says about it ─────────────
  step('a Hugging Face model: the facts, before choosing');
  await page.getByRole('tab', { name: 'A Hugging Face model' }).click();
  await page.getByRole('heading', { name: 'A Hugging Face model' }).waitFor();
  await page.getByRole('button', { name: 'Zero-shot text classification', exact: true }).click();
  await page.getByRole('heading', { name: 'Xenova/mobilebert-uncased-mnli' }).waitFor({ timeout: 30000 });
  await page.getByText('Runs in a browser', { exact: true }).waitFor({ timeout: 30000 });
  const card = await page.locator('main, body').first().innerText();
  expectThat(/8-bit/.test(card) && /Full precision/.test(card), 'The card should list the precisions the repository has.');
  expectThat(/A first visit downloads about/.test(card), 'The card should say what a first visit downloads.');
  expectThat((await page.getByLabel('Task', { exact: true }).inputValue()) === 'zero-shot-classification', 'The task should be the one the Hub lists.');
  await shot('facts');

  // ── Set up the page: it runs in the preview ─────────────────────────────
  step('set up the page: the model loads in a worker in the sandboxed preview');
  await page.getByRole('button', { name: 'Set up the page' }).click();
  await page.getByRole('tab', { name: 'Model', exact: true }).waitFor({ timeout: 60000 });
  expectThat((await page.getByLabel('Deployment name').inputValue()) === 'mobilebert-uncased-mnli', 'The deployment should be named for the model.');
  await frameOf().locator('h1').waitFor({ timeout: 90000 });
  expectThat(await frameOf().locator('[data-input^=text]').count() === 1 && await frameOf().locator('[data-input^=labels]').count() === 1, 'A zero-shot page should ask for a text and for labels.');
  await ready();
  await shot('preview-ready');
  await frameOf().locator('[data-input^=text]').fill('The new phone has a great camera and the battery lasts two days.');
  await frameOf().locator('[data-input^=labels]').fill('technology, sports, politics, cooking');
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('[data-output=classes]').waitFor({ timeout: 60000 });
  const big = await frameOf().locator('[data-output=classes] .big').innerText();
  console.log(`  preview answer: ${big}`);
  expectThat(big === 'technology', `The phone review should be sorted as technology, not ${big}.`);

  // ── The model section ───────────────────────────────────────────────────
  step('the Model section says how it runs and what it costs');
  const model = await page.locator('div.pb-10[role=tabpanel]').innerText();
  expectThat(/Runs in a browser/.test(model) && /How it runs/.test(model) && /Where the model's files come from/.test(model), 'The Model section should hold the model, how it runs and where the files come from.');
  expectThat(/A first visit downloads about/.test(model), 'The Model section should say what a first visit costs.');
  await page.getByRole('tab', { name: 'Processor', exact: true }).click();
  await page.getByLabel('Precision on the processor').selectOption('q8');

  // ── Checks ──────────────────────────────────────────────────────────────
  step('checks: what the Hub said, and what the model answered');
  await page.getByRole('tab', { name: /^Checks/ }).click();
  for (const title of ['Model and task', 'Runs in a browser', 'Precision', 'Visitors can download it', 'First visit', 'Bundle is complete']) {
    await page.locator('[data-check-status]').filter({ hasText: title }).first().waitFor({ timeout: 30000 });
  }
  await page.locator('[data-check-status=passed]').filter({ hasText: 'Runs in the preview' }).waitFor({ timeout: 180000 });
  // The row passes when the model has answered; the sentence under it follows in the same render, and says where it ran.
  await page.getByText(/It answered in .* on WebAssembly/).waitFor({ timeout: 30000 });
  await shot('checks');

  // ── The page is edited beside the preview ───────────────────────────────
  step('the App section: a new title redraws the page without loading the model again');
  await page.getByRole('tab', { name: 'App', exact: true }).click();
  // A change of the model's settings loads the page again, so the visitor's text is entered now; a change of the page's words redraws it with the text kept and the model loaded.
  await ready();
  await frameOf().locator('[data-input^=text]').fill('Kept across the redraw');
  await page.getByLabel('Title', { exact: true }).fill('Topic sorter');
  await frameOf().locator('h1', { hasText: 'Topic sorter' }).waitFor({ timeout: 20000 });
  expectThat((await frameOf().locator('[data-input^=text]').inputValue()) === 'Kept across the redraw', 'What the visitor had typed should survive a redraw.');
  expectThat(/^Ready/.test(await frameOf().locator('.status [role=status]').innerText()), 'A redraw should not unload the model.');
  const blocks = await page.locator('div.pb-10[role=tabpanel]').innerText();
  expectThat(!/Batch scoring/.test(blocks), 'A Hugging Face page has no batch scoring block.');
  expectThat(/Examples people can click/.test(blocks), 'The App section should offer examples.');

  // ── Copy the model's files into the page ────────────────────────────────
  step('a copy of the model inside the page: the preview runs from the files it was given');
  await page.getByRole('tab', { name: 'Model', exact: true }).click();
  await page.getByRole('radio', { name: /A copy inside the page/ }).click();
  await page.getByText(/The copy holds \d+ files/).waitFor({ timeout: 30000 });
  await page.getByRole('tab', { name: /^Checks/ }).click();
  await page.locator('[data-check-status=passed]').filter({ hasText: 'Model files in the bundle' }).waitFor({ timeout: 240000 });
  const hubRequests = [];
  page.on('request', request => { if (/huggingface\.co|hf\.co/.test(new URL(request.url()).host) && /onnx|tokenizer/.test(request.url())) hubRequests.push(request.url()); });
  await frameOf().locator('.status [role=status]', { hasText: /^Ready/ }).waitFor({ timeout: 300000 });
  await frameOf().locator('[data-input^=labels]').fill('technology, sports, politics, cooking');
  await frameOf().locator('[data-input^=text]').fill('The striker scored twice in the second half to win the match.');
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('[data-output=classes] .big', { hasText: 'sports' }).waitFor({ timeout: 60000 });
  expectThat(hubRequests.length === 0, `A preview of a page with the model copied in should not ask Hugging Face for its files: ${hubRequests[0]}`);
  await shot('copied');

  // ── Publish ─────────────────────────────────────────────────────────────
  step('publish: the places a page can go, and the folder as a download');
  await page.getByRole('tab', { name: 'Publish', exact: true }).click();
  await page.getByRole('group', { name: 'Hugging Face static Space' }).waitFor();
  await page.getByRole('group', { name: 'GitHub Pages' }).waitFor();
  await page.getByRole('group', { name: 'Project folder' }).waitFor();
  expectThat(await page.getByRole('group', { name: 'Hugging Face model repository' }).count() === 0, 'A model that is on the Hub already has no repository to make.');
  expectThat(await page.getByRole('group', { name: 'Hugging Face Space running Python' }).count() === 0, 'A Hugging Face model\'s Python apps are downloads, not Spaces.');
  expectThat(await page.getByText('Web component').count() === 0, 'The web component embeds trained models; a Hugging Face page is embedded in an iframe.');
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByRole('button', { name: 'Download web app' }).click()]);
  const zip = unzipSync(new Uint8Array(await readFile(await download.path())));
  const names = Object.keys(zip).map(n => n.replace(/^[^/]+\//, ''));
  console.log(`  downloaded ${names.length} files: ${names.slice(0, 8).join(', ')}…`);
  for (const wanted of ['index.html', 'app.json', 'hub.json', 'runtime/dlway-hub.js', 'runtime/dlway-hub-worker.js', 'model/Xenova/mobilebert-uncased-mnli/onnx/model_quantized.onnx']) expectThat(names.includes(wanted), `The folder should hold ${wanted}.`);
  const manifest = JSON.parse(Buffer.from(Object.entries(zip).find(([n]) => n.endsWith('/hub.json'))[1]).toString('utf8'));
  expectThat(manifest.hub.weights === 'bundle' && manifest.hub.device === 'wasm' && manifest.hub.dtype.cpu === 'q8', 'The manifest should hold the settings chosen.');
  const html = Buffer.from(Object.entries(zip).find(([n]) => n.endsWith('/index.html'))[1]).toString('utf8');
  expectThat(/<title>Topic sorter<\/title>/.test(html), 'The page should carry the title that was set.');
  await page.getByText('Releases', { exact: true }).first().waitFor();
  await shot('publish');

  // ── A speech model ──────────────────────────────────────────────────────
  step('a speech model: asks before it downloads, then writes down a recording');
  await page.getByRole('button', { name: '+ New' }).click();
  await page.getByRole('heading', { name: 'Put a model in front of people' }).waitFor();
  await page.getByRole('tab', { name: 'A Hugging Face model' }).click();
  await page.getByLabel('Model id').fill('https://huggingface.co/Xenova/whisper-tiny.en');
  await page.getByRole('button', { name: 'Look it up' }).click();
  await page.getByRole('heading', { name: 'Xenova/whisper-tiny.en' }).waitFor({ timeout: 30000 });
  await page.getByText('Runs in a browser', { exact: true }).waitFor({ timeout: 30000 });
  expectThat((await page.getByLabel('Task', { exact: true }).inputValue()) === 'automatic-speech-recognition', 'The task should be speech to text.');
  await page.getByRole('button', { name: 'Set up the page' }).click();
  await frameOf().locator('h1').waitFor({ timeout: 90000 });
  const load = frameOf().locator('[data-action=load]');
  await load.waitFor({ state: 'visible', timeout: 30000 });
  expectThat(/^Load the model \(4\d(\.\d)? MB\)$/.test(await load.innerText()), `The page should offer to load the model and say how large it is, not "${await load.innerText()}".`);
  expectThat(await frameOf().locator('select').count() === 0, 'An English-only speech model should not offer a language.');
  // The Checks section does not download it either, until asked.
  await page.getByRole('tab', { name: /^Checks/ }).click();
  await page.getByText(/Not run yet\. Running it loads the model, which downloads about 4\d(\.\d)? MB/).waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Run the model in the preview' }).click();
  await page.locator('[data-check-status=passed]').filter({ hasText: 'Runs in the preview' }).waitFor({ timeout: 300000 });
  await ready();
  await frameOf().locator('input[data-input=sound]').setInputFiles(JFK);
  await frameOf().locator('.sound audio').waitFor({ state: 'visible' });
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('[data-output=transcript]').waitFor({ timeout: 180000 });
  const said = (await frameOf().locator('[data-output=transcript] .written').innerText()).replace(/\s+/g, ' ').toLowerCase();
  console.log(`  preview transcript: "${said}"`);
  expectThat(said.includes('ask not what your country can do for you'), `The recording should be written down as what President Kennedy said, not "${said}".`);

  step('the microphone: the Studio asks for it, and hands the clip to the frame');
  await frameOf().getByRole('button', { name: 'Clear' }).click();
  await frameOf().locator('[data-action=record]').click();
  await page.getByRole('dialog', { name: 'Record a clip' }).waitFor();
  await page.getByRole('dialog', { name: 'Record a clip' }).getByRole('button', { name: 'Record', exact: true }).click();
  await page.waitForTimeout(1500);
  await page.getByRole('dialog', { name: 'Record a clip' }).getByRole('button', { name: 'Stop', exact: true }).click();
  await frameOf().locator('.sound audio').waitFor({ state: 'visible', timeout: 15000 });
  await shot('speech');

  expectThat(failures.length === 0, `The page raised: ${failures.join(' | ')}`);
  console.log('Hugging Face deployment UI smoke test passed.');
} catch (error) {
  // What the preview was saying when a step failed.
  try {
    const frame = frameOf();
    console.log('  preview status: ' + JSON.stringify(await frame.locator('.status').innerText({ timeout: 3000 })));
    console.log('  preview notes: ' + JSON.stringify(await frame.locator('[data-notes]').innerText({ timeout: 3000 })));
  } catch { /* there may be no preview */ }
  await shot('failed').catch(() => undefined);
  throw error;
} finally {
  await browser.close();
}
