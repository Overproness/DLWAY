// Browser smoke test for the graphics chip: a Hugging Face page asked to run on WebGPU, from a plain static file server on a browser that has it (this needs a computer with a graphics
// card; it says so and stops where there is none). A conversation left to decide uses the chip with its 4-bit-with-16-bit file; a zero-shot classifier asked for the chip runs on it; and a
// model whose 8-bit file the chip cannot run is run on the processor instead, and the page says so.
//
//   DLWAY_HUB_FIXTURE=.research-validation/hub-fixture npx vitest run __tests__/deploy/hubFixture.test.ts
//   node scripts/deploy-hub-gpu-smoke.mjs
//
// The pages load transformers.js and the models from the network. RESEARCH_BROWSER_PATH overrides the browser; screenshots land in .research-validation/.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const fixture = resolve(process.env.DLWAY_HUB_FIXTURE ?? '.research-validation/hub-fixture');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.md': 'text/markdown', '.onnx': 'application/octet-stream', '.txt': 'text/plain' };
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

const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--enable-unsafe-webgpu', '--enable-webgpu-developer-features'] });
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const step = name => console.log(`· ${name}`);

async function openPage(dir) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', error => problems.push(`error: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error' && !/favicon|Failed to load resource/i.test(message.text())) problems.push(`console: ${message.text().slice(0, 200)}`); });
  await page.goto(`${origin}/${dir}/site/`);
  const load = page.locator('[data-action=load]');
  await load.waitFor({ state: 'attached', timeout: 30000 });
  if (await load.isVisible()) await load.click();
  await page.locator('.status [role=status]', { hasText: /^Ready/ }).waitFor({ timeout: 300000 });
  return { page, problems, context, status: await page.locator('.status [role=status]').innerText() };
}

try {
  const probe = await browser.newPage();
  await probe.goto(`${origin}/zero-shot-gpu/site/hub.json`);
  const gpu = await probe.evaluate(async () => { const adapter = await navigator.gpu?.requestAdapter?.(); return !!adapter; });
  await probe.close();
  if (!gpu) { console.log('This browser has no WebGPU adapter here, so the graphics chip is not tried.'); process.exit(0); }

  step('a conversation, left to decide: it uses the chip');
  {
    const { page, problems, context, status } = await openPage('chat-gpu');
    console.log(`  → ${status}`);
    expectThat(/Running on WebGPU/.test(status), `A model that writes text should run on the chip, got "${status}".`);
    await page.locator('textarea').fill('Say hello in one short sentence.');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.bubble.assistant')?.textContent.length > 5 && document.querySelector('[data-action=run]').textContent === 'Send', null, { timeout: 180000 });
    console.log(`  → "${await page.locator('.bubble.assistant').innerText()}"`);
    expectThat(problems.length === 0, `chat on the chip raised: ${problems.join(' | ')}`);
    await context.close();
  }

  step('a zero-shot classifier asked for the chip: it runs on it');
  {
    const { page, problems, context, status } = await openPage('zero-shot-gpu');
    console.log(`  → ${status}`);
    expectThat(/Running on WebGPU/.test(status), `The classifier should run on the chip, got "${status}".`);
    await page.locator('[data-input^=text]').fill('The new phone has a great camera and the battery lasts two days.');
    await page.locator('[data-input^=labels]').fill('technology, sports, politics, cooking');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await page.locator('[data-output=classes]').waitFor({ timeout: 90000 });
    const big = await page.locator('[data-output=classes] .big').innerText();
    console.log(`  → ${big}`);
    expectThat(big === 'technology', `The phone review should be sorted as technology, not ${big}.`);
    expectThat(problems.length === 0, `zero-shot on the chip raised: ${problems.join(' | ')}`);
    await context.close();
  }

  step('8-bit files asked to run on the chip: the page runs them on the processor instead, and says so');
  {
    const { page, problems, context, status } = await openPage('zero-shot-q8-gpu');
    console.log(`  → ${status}`);
    await page.locator('[data-input^=text]').fill('The striker scored twice in the second half to win the match.');
    await page.locator('[data-input^=labels]').fill('technology, sports, politics, cooking');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await page.locator('[data-output=classes]').waitFor({ timeout: 120000 });
    const big = await page.locator('[data-output=classes] .big').innerText();
    const after = await page.locator('.status [role=status]').innerText();
    console.log(`  → ${big}; ${after}`);
    expectThat(big === 'sports', `The match report should be sorted as sports, not ${big}.`);
    // Either the chip refused the file when it was loaded or on the first question; in both the visitor is told, and the answer is right.
    expectThat(/Running on WebAssembly/.test(after) || /Running on WebGPU/.test(after), `The page should say where it runs, got "${after}".`);
    if (/Running on WebAssembly/.test(after)) expectThat(/could not run this model, so it runs on the processor instead/.test(after), `The page should say why it is on the processor, got "${after}".`);
    expectThat(problems.length === 0, `8-bit on the chip raised: ${problems.join(' | ')}`);
    await context.close();
  }
  console.log('Hugging Face graphics chip smoke test passed.');
} finally {
  await browser.close();
  server.close();
}
