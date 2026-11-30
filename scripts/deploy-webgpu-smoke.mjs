// Browser smoke test for a deployment published with WebGPU (module plan M11 §4.4): bundles served from a plain static file server and opened in Edge, once as it is (WebGPU on
// this machine's graphics card) and once with WebGPU taken away. No Studio, no login: this is what a visitor gets.
//
//   DLWAY_WEBGPU_FIXTURE=.research-validation/webgpu-fixture npx vitest run __tests__/deploy/webgpuFixture.test.ts
//   node scripts/deploy-webgpu-smoke.mjs
//
// For each bundle it checks which engine the model ended up on, that the bundle's own sample inputs pass there, that an input gives the answer this machine's CPU gave, which WebGPU
// files were fetched (none for a page without the option, or a browser without WebGPU), and that nothing in the page raised an error. The page published to work offline is visited
// twice online and then offline, and must still run on WebGPU. The pages load their libraries from jsDelivr, so this needs the network. RESEARCH_BROWSER_PATH overrides the browser;
// screenshots land in .research-validation/.
import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const fixture = resolve(process.env.DLWAY_WEBGPU_FIXTURE ?? '.research-validation/webgpu-fixture');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.md': 'text/markdown', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.onnx': 'application/octet-stream', '.bin': 'application/octet-stream' };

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

// The flags the earlier GPU spikes used, so a headless browser offers WebGPU as a windowed one does.
const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-gpu'] });
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const worst = (a, b) => a.flat().reduce((m, v, i) => Math.max(m, Math.abs(v - b.flat()[i])), 0);
const failures = [];

/** Opens a bundle's page and asks its model what the test needs to know. */
async function visit(context, name, expected, { gpu, label, page: reuse }) {
  const page = reuse ?? (await context.newPage());
  const fetched = [];
  const errors = [];
  const onRequest = request => fetched.push(request.url());
  page.on('request', onRequest);
  page.on('pageerror', error => errors.push(error.message));
  // A missing file is named by the response; the console only says "Failed to load resource".
  page.on('response', response => { if (response.status() >= 400 && !/favicon/i.test(response.url())) errors.push(`${response.status()} ${response.url()}`); });
  page.on('console', message => { if (message.type() === 'error' && !/favicon|Failed to load resource/i.test(message.text())) errors.push(message.text().slice(0, 200)); });
  if (!gpu && !reuse) await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true }));
  if (reuse) await page.reload();
  else await page.goto(`${origin}/${name}/site/`);
  await page.waitForFunction(() => window.dlwayModel, null, { timeout: 180_000 });
  const result = await page.evaluate(async expected => {
    const model = window.dlwayModel;
    const tests = await model.runTests();
    const input = expected.picture ? new ImageData(new Uint8ClampedArray(expected.picture.data), expected.picture.width, expected.picture.height) : expected.values;
    const raw = await model.predictRaw(input);
    const adapter = await navigator.gpu?.requestAdapter();
    return { backend: model.backend, note: model.engineNote ?? null, tests: { total: tests.total, failures: tests.failures.length }, raw, adapter: adapter ? [adapter.info?.vendor, adapter.info?.architecture, adapter.info?.description].filter(Boolean).join(' ') || 'an adapter' : null, details: document.body.innerText.match(/Running on [^\n]*/)?.[0] ?? null };
  }, expected);
  page.off('request', onRequest);
  await page.screenshot({ path: `.research-validation/webgpu-${name}-${label}.png` });
  return { ...result, fetched: fetched.filter(url => /webgpu|asyncify/.test(url)), errors, page };
}

const names = (await readdir(fixture)).filter(name => !name.startsWith('.')).sort();
expectThat(names.length >= 5, `Expected the five fixture bundles in ${fixture}; write them first (see the top of this file).`);
for (const name of names) {
  const expected = JSON.parse(await readFile(join(fixture, name, 'expected.json'), 'utf8'));
  const tf = expected.backend === 'tfjs';
  const gpuBackend = tf ? 'webgpu' : 'onnx-webgpu';
  const usualBackend = tf ? 'webgl' : 'onnx-wasm';
  for (const gpu of [true, false]) {
    const label = gpu ? 'gpu' : 'no-gpu';
    const context = await browser.newContext({ viewport: { width: 900, height: 1000 } });
    try {
      const seen = await visit(context, name, expected, { gpu, label });
      const off = worst(seen.raw, expected.raw);
      console.log(`${name} (${label}): ${seen.backend}${seen.note ? ` · "${seen.note}"` : ''} · samples ${seen.tests.total - seen.tests.failures}/${seen.tests.total} · largest difference from the CPU ${off.toExponential(1)} · WebGPU files fetched: ${seen.fetched.length}${gpu ? ` · adapter: ${seen.adapter}` : ''}`);
      expectThat(seen.errors.length === 0, `${name} (${label}) raised: ${seen.errors.join(' | ')}`);
      expectThat(seen.tests.failures === 0 && seen.tests.total > 0, `${name} (${label}): the sample inputs did not all pass`);
      expectThat(off < 1e-3, `${name} (${label}): the answer is ${off} from the CPU's`);
      if (expected.webgpu && gpu) {
        expectThat(seen.adapter, `${name}: this browser offered no WebGPU adapter, so the test cannot say anything`);
        expectThat(seen.backend === gpuBackend && seen.note === null, `${name}: expected ${gpuBackend} with no note, got ${seen.backend} (${seen.note})`);
        expectThat(seen.fetched.length > 0, `${name}: the WebGPU build was not fetched`);
        expectThat(seen.details?.includes(gpuBackend), `${name}: the page's details do not say ${gpuBackend}: ${seen.details}`);
      } else {
        expectThat(seen.backend === usualBackend, `${name} (${label}): expected ${usualBackend}, got ${seen.backend}`);
        expectThat(seen.fetched.length === 0, `${name} (${label}): fetched WebGPU files it should not have: ${seen.fetched.join(', ')}`);
        if (expected.webgpu) expectThat(/no WebGPU/.test(seen.note ?? ''), `${name} (${label}): expected a note saying there is no WebGPU, got ${seen.note}`);
        else expectThat(seen.note === null, `${name}: a page without the option has a note: ${seen.note}`);
      }

      // Offline: the second visit (with the page's worker in charge) keeps the WebGPU back end; the third, with no network, still runs on it.
      if (expected.offline && gpu) {
        await seen.page.evaluate(() => navigator.serviceWorker.ready);
        const second = await visit(context, name, expected, { gpu, label: 'second-visit', page: seen.page });
        expectThat(second.backend === gpuBackend, `${name}: second visit ran on ${second.backend}`);
        await seen.page.waitForTimeout(1500);
        const kept = await seen.page.evaluate(async () => (await Promise.all((await caches.keys()).map(async key => (await (await caches.open(key)).keys()).map(r => r.url)))).flat().filter(url => /webgpu|asyncify/.test(url)));
        console.log(`${name}: kept by the worker after the second visit: ${kept.map(url => url.split('/').pop()).join(', ') || 'nothing'}`);
        expectThat(kept.length > 0, `${name}: the worker did not keep the WebGPU back end`);
        await context.setOffline(true);
        const offline = await visit(context, name, expected, { gpu, label: 'offline', page: seen.page });
        console.log(`${name} (offline): ${offline.backend}${offline.note ? ` · "${offline.note}"` : ''} · samples ${offline.tests.total - offline.tests.failures}/${offline.tests.total}`);
        expectThat(offline.backend === gpuBackend && offline.tests.failures === 0, `${name}: offline it ran on ${offline.backend} (${offline.note})`);
      }
    } catch (error) {
      failures.push(error.message);
      console.log(`  FAIL: ${error.message}`);
    } finally {
      await context.close();
    }
  }
}

await browser.close();
server.close();
if (failures.length > 0) {
  console.log(`\n${failures.length} failed.`);
  process.exit(1);
}
console.log('\nAll passed.');
