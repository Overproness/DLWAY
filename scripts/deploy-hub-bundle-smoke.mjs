// Browser smoke test for the pages of Hugging Face models: each bundle served from a plain static file server and opened on a phone-sized screen with touch, the way a visitor to a
// published site (a static Space, GitHub Pages) gets it. No Studio, no login.
//
//   DLWAY_HUB_FIXTURE=.research-validation/hub-fixture npx vitest run __tests__/deploy/hubFixture.test.ts
//   node scripts/deploy-hub-bundle-smoke.mjs
//
// It checks that a zero-shot classifier sorts a text into the labels typed (the top label is the right one), that a speech model writes down what is said in a recording of
// President Kennedy (read from Hugging Face's own documentation dataset), that a bundle with the model's files copied into it asks Hugging Face for nothing, that the page does not
// scroll sideways on a phone, and that nothing in any page raised an error. The pages load transformers.js and the model from the network, so this needs it.
// RESEARCH_BROWSER_PATH overrides the browser; screenshots land in .research-validation/.
import { createServer } from 'node:http';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const fixture = resolve(process.env.DLWAY_HUB_FIXTURE ?? '.research-validation/hub-fixture');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.md': 'text/markdown', '.onnx': 'application/octet-stream', '.txt': 'text/plain' };
const JFK = '.research-validation/jfk.wav';

// A plain static file server: no headers but the type, no rewriting, no CORS. What a basic host does.
const server = createServer(async (request, response) => {
  const path = normalize(join(fixture, decodeURIComponent(new URL(request.url, 'http://x').pathname)));
  if (!path.startsWith(fixture)) return void response.writeHead(403).end();
  try {
    const target = (await stat(path)).isDirectory() ? join(path, 'index.html') : path;
    response.writeHead(200, { 'content-type': TYPES[extname(target)] ?? 'application/octet-stream' }).end(await readFile(target));
  } catch {
    response.writeHead(404).end('not found');
  }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;

// The recording: President Kennedy's inaugural address, the file the transformers.js documentation transcribes.
try { await stat(JFK); } catch {
  const response = await fetch('https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/jfk.wav');
  if (!response.ok) throw new Error(`Could not fetch the sample recording (${response.status}).`);
  await mkdir('.research-validation', { recursive: true });
  await writeFile(JFK, Buffer.from(await response.arrayBuffer()));
}

const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const step = name => console.log(`· ${name}`);

/** A phone: a narrow touch screen. Collects everything the page complains about and every host it talks to. */
async function openPhone(url) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const problems = [];
  const hosts = new Set();
  page.on('pageerror', error => problems.push(`error: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error' && !/WebGPU|webgl|favicon|Failed to load resource/i.test(message.text())) problems.push(`console: ${message.text().slice(0, 200)}`); });
  // A file a model does not have (a generation config for a classifier) is asked for and is not there; a library that asks first is not at fault.
  page.on('response', response => { if (response.status() >= 400 && !/favicon\.ico$/.test(response.url()) && !/\/model\/.*\/(generation_config|preprocessor_config|processor_config|added_tokens|chat_template)\./.test(response.url())) problems.push(`${response.status()}: ${response.url().slice(0, 120)}`); });
  page.on('request', request => { try { hosts.add(new URL(request.url()).host); } catch { /* data: and blob: addresses have no host */ } });
  await page.goto(url);
  return { page, problems, hosts, context };
}

const ready = page => page.locator('.status [role=status]', { hasText: /^Ready/ }).waitFor({ timeout: 240000 });
const noSideways = async (page, what) => expectThat(await page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1), `${what}: the page scrolls sideways on a phone.`);

try {
  // ── A zero-shot classifier ──
  step('zero-shot: sorts a text into the labels a visitor types, on a phone');
  {
    const { page, problems, hosts, context } = await openPhone(`${origin}/zero-shot/site/`);
    await page.locator('h1').waitFor();
    expectThat((await page.locator('h1').innerText()) === 'zero-shot', 'The page should carry the deployment\'s name as its title.');
    await ready(page);
    await noSideways(page, 'zero-shot');
    await page.locator('[data-input^=text]').fill('The new phone has a great camera and the battery lasts two days.');
    await page.locator('[data-input^=labels]').fill('technology, sports, politics, cooking');
    await page.getByRole('button', { name: 'Run', exact: true }).tap();
    await page.locator('[data-output=classes]').waitFor({ timeout: 60000 });
    const big = await page.locator('[data-output=classes] .big').innerText();
    const rows = await page.locator('[data-output=classes] .row').count();
    console.log(`  → ${big} (${rows} labels), hosts: ${[...hosts].join(', ')}`);
    expectThat(big === 'technology', `The phone review should be sorted as technology, not ${big}.`);
    expectThat(rows === 4, `All four labels should be scored, not ${rows}.`);
    await page.locator('[data-input^=text]').fill('Whisk the eggs, then fold in the flour and bake for twenty minutes.');
    await page.getByRole('button', { name: 'Run', exact: true }).tap();
    await page.waitForFunction(() => document.querySelector('[data-output=classes] .big')?.textContent === 'cooking', null, { timeout: 60000 });
    await page.screenshot({ path: '.research-validation/hub-zero-shot-phone.png' });
    expectThat(problems.length === 0, `zero-shot raised: ${problems.join(' | ')}`);
    await context.close();
  }

  // ── The same model, copied into the bundle ──
  step('zero-shot with the model\'s files copied in: asks Hugging Face for nothing');
  {
    const { page, problems, hosts, context } = await openPhone(`${origin}/zero-shot-copied/site/`);
    await ready(page);
    await page.locator('[data-input^=text]').fill('The striker scored twice in the second half to win the match.');
    await page.locator('[data-input^=labels]').fill('technology, sports, politics, cooking');
    await page.getByRole('button', { name: 'Run', exact: true }).tap();
    await page.locator('[data-output=classes]').waitFor({ timeout: 60000 });
    const big = await page.locator('[data-output=classes] .big').innerText();
    console.log(`  → ${big}, hosts: ${[...hosts].join(', ')}`);
    expectThat(big === 'sports', `The match report should be sorted as sports, not ${big}.`);
    expectThat(![...hosts].some(h => /huggingface\.co|hf\.co/.test(h)), `A page with the model copied in should not ask Hugging Face for anything; it asked ${[...hosts].join(', ')}.`);
    expectThat(hosts.has('cdn.jsdelivr.net'), 'The page should load the library from the CDN it is pinned to.');
    expectThat(problems.length === 0, `zero-shot-copied raised: ${problems.join(' | ')}`);
    await context.close();
  }

  // ── Speech to text ──
  step('speech: writes down what is said in a recording, on a phone');
  {
    const { page, problems, context } = await openPhone(`${origin}/speech/site/`);
    await page.locator('input[data-input=sound]').waitFor({ state: 'attached' });
    // A model this large (about 44 MB) is downloaded when the visitor asks, not when the page opens: a phone on a mobile plan chooses.
    const load = page.locator('[data-action=load]');
    expectThat(await load.isVisible() && /^Load the model \(4\d(\.\d)? MB\)$/.test(await load.innerText()), `The page should offer to load the model and say how large it is, not "${await load.innerText()}".`);
    await load.tap();
    await ready(page);
    await noSideways(page, 'speech');
    expectThat(await page.locator('select').count() === 0, 'An English-only model should not offer a language.');
    await page.locator('input[data-input=sound]').setInputFiles(JFK);
    await page.locator('.sound audio').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Run', exact: true }).tap();
    await page.locator('[data-output=transcript]').waitFor({ timeout: 180000 });
    const said = (await page.locator('[data-output=transcript] .written').innerText()).replace(/\s+/g, ' ').toLowerCase();
    console.log(`  → "${said}"`);
    expectThat(said.includes('ask not what your country can do for you'), `The recording should be written down as what President Kennedy said, not "${said}".`);
    await page.screenshot({ path: '.research-validation/hub-speech-phone.png' });
    expectThat(problems.length === 0, `speech raised: ${problems.join(' | ')}`);
    await context.close();
  }

  // ── One file, from disk ──
  step('single file: the zero-shot page opened from disk');
  {
    const { page, problems, context } = await openPhone(pathToFileURL(join(fixture, 'zero-shot', 'single.html')).href);
    await ready(page);
    await page.locator('[data-input^=text]').fill('The senate will vote on the budget bill on Thursday.');
    await page.locator('[data-input^=labels]').fill('technology, sports, politics, cooking');
    await page.getByRole('button', { name: 'Run', exact: true }).tap();
    await page.locator('[data-output=classes]').waitFor({ timeout: 60000 });
    const big = await page.locator('[data-output=classes] .big').innerText();
    console.log(`  → ${big}`);
    expectThat(big === 'politics', `The senate item should be sorted as politics, not ${big}.`);
    expectThat(problems.length === 0, `single file raised: ${problems.join(' | ')}`);
    await context.close();
  }
  console.log('Hugging Face bundle smoke test passed.');
} finally {
  await browser.close();
  server.close();
}
