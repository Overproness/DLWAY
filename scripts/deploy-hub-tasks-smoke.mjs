// Browser smoke test for the forms of the other tasks, each with one small real model, on a phone-sized screen with touch, from a plain static file server (a published site's form):
// question answering (the answer is marked in the passage), entity recognition (names are marked in the text), object detection (a box is drawn on the picture), translation (a model
// that translates one pair offers no languages) and a conversation (the answer is written as it comes, and a second turn goes on from the first).
//
//   DLWAY_HUB_FIXTURE=.research-validation/hub-fixture npx vitest run __tests__/deploy/hubFixture.test.ts
//   node scripts/deploy-hub-tasks-smoke.mjs
//
// The pages load transformers.js and the models (about 400 MB in all) from the network. RESEARCH_BROWSER_PATH overrides the browser; screenshots land in .research-validation/.
import { createServer } from 'node:http';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const fixture = resolve(process.env.DLWAY_HUB_FIXTURE ?? '.research-validation/hub-fixture');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.md': 'text/markdown', '.onnx': 'application/octet-stream', '.txt': 'text/plain' };
const CATS = '.research-validation/cats.jpg';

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

// The picture the transformers.js documentation finds a cat and two remote controls in.
try { await stat(CATS); } catch {
  const response = await fetch('https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/cats.jpg');
  if (!response.ok) throw new Error(`Could not fetch the sample picture (${response.status}).`);
  await mkdir('.research-validation', { recursive: true });
  await writeFile(CATS, Buffer.from(await response.arrayBuffer()));
}

const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const step = name => console.log(`· ${name}`);

async function openPhone(dir) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', error => problems.push(`error: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error' && !/WebGPU|webgl|favicon|Failed to load resource/i.test(message.text())) problems.push(`console: ${message.text().slice(0, 200)}`); });
  await page.goto(`${origin}/${dir}/site/`);
  // A model of more than 40 MB is loaded when the visitor asks.
  const load = page.locator('[data-action=load]');
  await load.waitFor({ state: 'attached', timeout: 30000 });
  if (await load.isVisible()) await load.tap();
  await page.locator('.status [role=status]', { hasText: /^Ready/ }).waitFor({ timeout: 300000 });
  expectThat(await page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1), `${dir}: the page scrolls sideways on a phone.`);
  return { page, problems, context };
}
const run = page => page.getByRole('button', { name: /^(Run|Send)$/ }).tap();

try {
  step('question answering: the answer is marked in the passage');
  {
    const { page, problems, context } = await openPhone('qa');
    await page.locator('[data-input^=question]').fill('When was the Eiffel Tower finished?');
    await page.locator('[data-input^=context]').fill("The Eiffel Tower is in Paris. It was finished in 1889 for the World's Fair, and it is about 330 metres tall.");
    await run(page);
    await page.locator('[data-output=answer]').waitFor({ timeout: 60000 });
    const answer = await page.locator('[data-output=answer] .big').innerText();
    const marked = await page.locator('.passage mark.entity').innerText();
    console.log(`  → "${answer}", marked: "${marked}"`);
    expectThat(/1889/.test(answer), `The answer should be 1889, not "${answer}".`);
    expectThat(/1889/.test(marked), 'The answer should be marked in the passage.');
    expectThat(problems.length === 0, `qa raised: ${problems.join(' | ')}`);
    await context.close();
  }

  step('entity recognition: the names are marked in the text');
  {
    const { page, problems, context } = await openPhone('entities');
    await page.locator('[data-input^=text]').fill('Sarah moved from Paris to London to work for Hugging Face.');
    await run(page);
    await page.locator('[data-output=entities]').waitFor({ timeout: 60000 });
    const marks = await page.locator('[data-output=entities] mark.entity').evaluateAll(nodes => nodes.map(n => [n.getAttribute('data-label'), n.firstChild.textContent.trim()]));
    console.log('  → ' + JSON.stringify(marks));
    expectThat(marks.some(([label, word]) => label === 'PER' && /Sarah/.test(word)), 'Sarah should be marked as a person.');
    expectThat(marks.filter(([label]) => label === 'LOC').length >= 2, 'Paris and London should be marked as places.');
    expectThat(marks.some(([label, word]) => label === 'ORG' && /Hugging Face/.test(word)), 'Hugging Face should be marked as one organisation, not in pieces.');
    const whole = await page.locator('[data-output=entities]').innerText();
    expectThat(/Sarah moved from Paris to London to work for Hugging Face/.test(whole.replace(/(PER|LOC|ORG|MISC)(?=\s|[.,;:!?]|$)/g, '')), `The text should still read as it was written, got "${whole}".`);
    expectThat(problems.length === 0, `entities raised: ${problems.join(' | ')}`);
    await context.close();
  }

  step('object detection: a box is drawn on the picture');
  {
    const { page, problems, context } = await openPhone('detect');
    await page.locator('input[data-input=picture]').setInputFiles(CATS);
    await page.locator('img.preview').waitFor({ state: 'visible' });
    await run(page);
    await page.locator('[data-output=boxes] .box').first().waitFor({ timeout: 120000 });
    const boxes = await page.locator('[data-output=boxes] .box').evaluateAll(nodes => nodes.map(n => ({ label: n.getAttribute('data-label'), left: parseFloat(n.style.left), top: parseFloat(n.style.top), width: parseFloat(n.style.width), height: parseFloat(n.style.height) })));
    console.log('  → ' + boxes.map(b => `${b.label} ${b.width.toFixed(0)}x${b.height.toFixed(0)}%`).join(', '));
    expectThat(boxes.some(b => b.label === 'cat'), 'A cat should be found in the picture of two cats.');
    expectThat(boxes.every(b => b.left >= 0 && b.top >= 0 && b.left + b.width <= 100.5 && b.top + b.height <= 100.5), 'Every box should lie inside the picture.');
    await page.screenshot({ path: '.research-validation/hub-detect-phone.png' });
    expectThat(problems.length === 0, `detect raised: ${problems.join(' | ')}`);
    await context.close();
  }

  step('translation: a model that translates one pair offers no languages');
  {
    const { page, problems, context } = await openPhone('translate');
    expectThat(await page.locator('select').count() === 0, 'A one-pair translation model should not offer languages.');
    await page.locator('[data-input^=text]').fill('Good morning. How are you today?');
    await run(page);
    await page.locator('[data-output=text]').waitFor({ timeout: 90000 });
    const said = (await page.locator('[data-output=text] .written').innerText()).toLowerCase();
    console.log(`  → "${said}"`);
    expectThat(/bonjour/.test(said), `The text should be translated into French, got "${said}".`);
    expectThat(problems.length === 0, `translate raised: ${problems.join(' | ')}`);
    await context.close();
  }

  step('a conversation: the answer is written as it comes, and a second turn goes on from the first');
  {
    const { page, problems, context } = await openPhone('chat');
    await page.locator('textarea').fill('My name is Sam. Say hello to me in one short sentence.');
    await run(page);
    // The answer arrives in pieces: the bubble is seen growing before the answer is done.
    const sizes = new Set();
    for (let i = 0; i < 400; i++) {
      const size = await page.locator('.bubble.assistant').last().innerText().then(t => t.length).catch(() => 0);
      if (size > 0) sizes.add(size);
      if ((await page.locator('[data-action=run]').innerText()) === 'Send' && size > 0) break;
      await page.waitForTimeout(100);
    }
    const first = await page.locator('.bubble.assistant').last().innerText();
    console.log(`  → "${first}" (seen at ${sizes.size} lengths)`);
    expectThat(first.trim().length > 0, 'The model should have answered.');
    expectThat(sizes.size >= 2, 'The answer should have been written piece by piece, not all at once.');
    await page.locator('textarea').fill('What is my name?');
    await run(page);
    await page.waitForFunction(() => document.querySelectorAll('.bubble.assistant').length === 2 && document.querySelector('[data-action=run]').textContent === 'Send' && document.querySelectorAll('.bubble.assistant')[1].textContent.length > 0, null, { timeout: 180000 });
    const second = await page.locator('.bubble.assistant').last().innerText();
    console.log(`  → "${second}"`);
    expectThat(/sam/i.test(second), `The second answer should know the name from the first turn, got "${second}".`);
    await page.screenshot({ path: '.research-validation/hub-chat-phone.png' });
    expectThat(problems.length === 0, `chat raised: ${problems.join(' | ')}`);
    await context.close();
  }
  console.log('Hugging Face tasks smoke test passed.');
} finally {
  await browser.close();
  server.close();
}
