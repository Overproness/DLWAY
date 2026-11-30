// Browser smoke for the WebGPU choice in Deployment (module plan M11 §4.4): a small model trained in the Model Builder, deployed, and in Targets → "How the model runs" the WebGPU
// choice is off; turned on, the page is built again with TF.js's WebGPU back end named in its manifest and its README, the preview still runs the usual engine, and the downloaded
// site runs on WebGPU in a browser that has it; turned off again, the README no longer mentions it.
//
//   node scripts/deploy-webgpu-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser; with DLWAY_EMAIL and DLWAY_PASSWORD set it signs in through the real form. Screenshots land in
// .research-validation/deploy-webgpu-ui-*.png. The downloaded site loads TF.js from jsDelivr, so this needs the network.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { unzipSync } from 'fflate';
import { openSmoke } from './smoke-helpers.mjs';

const smoke = await openSmoke({ prefix: 'deploy-webgpu-ui', signedIn: true, gpu: true });
const { page, shot, expectThat } = smoke;
const layer = title => page.locator('.react-flow__node', { hasText: title });
const dockTab = name => page.getByRole('tablist', { name: 'Dock' }).getByRole('tab', { name });
const dialog = () => page.getByRole('dialog');

function csv() {
  const rows = ['usage,tenure,left'];
  let seed = 5;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 400; i++) {
    const usage = random() * 10;
    const tenure = random() * 10;
    rows.push([usage.toFixed(2), tenure.toFixed(2), usage + tenure + (random() - 0.5) * 3 < 10 ? 'yes' : 'no'].join(','));
  }
  return rows.join('\n');
}
const model = JSON.stringify({
  version: '1.0',
  nodes: [
    { id: 'in', type: 'input', x: 400, y: 40, config: { shape: '2' } },
    { id: 'hidden', type: 'dense', x: 400, y: 120, config: { units: 8, activation: 'relu', use_bias: 'true' } },
    { id: 'out', type: 'dense', x: 400, y: 200, config: { units: 2, activation: 'softmax', use_bias: 'true' } },
  ],
  connections: [
    { id: 'c1', fromNode: 'in', fromPort: 0, toNode: 'hidden', toPort: 0 },
    { id: 'c2', fromNode: 'hidden', fromPort: 0, toNode: 'out', toPort: 0 },
  ],
});

/** A plain static file server for the downloaded folder. */
async function serve(files) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.md': 'text/markdown' };
  const server = createServer((request, response) => {
    let path = decodeURIComponent(new URL(request.url, 'http://x').pathname).replace(/^\//, '');
    if (path === '' || path.endsWith('/')) path += 'index.html';
    const bytes = files[path];
    if (!bytes) return void response.writeHead(404).end();
    response.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(Buffer.from(bytes));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { server, origin: `http://127.0.0.1:${server.address().port}/` };
}

await smoke.run(async () => {
  await smoke.goto();
  await smoke.newEmptyProject();

  // ── Data and a model ──
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.locator('input[type="file"][multiple][accept]:not([webkitdirectory])').first().setInputFiles({ name: 'stay.csv', mimeType: 'text/csv', buffer: Buffer.from(csv()) });
  await page.getByText('stay', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Model Builder', exact: true }).click();
  await page.getByRole('button', { name: /^Dataset: stay/ }).waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Model JSON', exact: true }).click();
  await dialog().getByRole('tab', { name: 'Import', exact: true }).click();
  await dialog().getByLabel('Model JSON to import', { exact: true }).fill(model);
  await dialog().getByRole('button', { name: 'Load model', exact: true }).click();
  await layer('2 · softmax').click();
  await page.locator('button:visible', { hasText: 'Quick add' }).first().click();
  await dialog().getByPlaceholder(/Add layer|Search/).fill('output');
  await page.keyboard.press('Enter');
  await page.getByRole('complementary', { name: /^Output/ }).getByLabel('Target column', { exact: true }).selectOption('left');
  await dockTab(/Problems/).click();
  for (let i = 0; i < 4 && !(await page.getByText('no problems', { exact: true }).isVisible().catch(() => false)); i++) {
    const fix = page.getByRole('tabpanel', { name: /^Problems/ }).getByRole('button', { name: /^(Set units to|Use )/ }).first();
    if (!(await fix.isVisible().catch(() => false))) break;
    await fix.click();
    await page.waitForTimeout(500);
  }
  await page.getByText('no problems', { exact: true }).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Training', exact: true }).click();
  await dialog().getByLabel('Epochs', { exact: true }).fill('10');
  await dialog().getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  await page.getByRole('tabpanel', { name: 'Run' }).getByRole('log').getByText(/Run complete/).waitFor({ timeout: 180000 });

  // ── Deployment → Targets: the choice starts off ──
  await page.getByRole('button', { name: 'Deployment', exact: true }).click();
  await smoke.settle();
  const deploy = page.getByRole('button', { name: /^Deploy my-model/ }).first();
  await deploy.waitFor({ timeout: 60000 });
  await deploy.click();
  await page.getByRole('tab', { name: 'Targets' }).click();
  const on = page.getByRole('tab', { name: "Where the visitor's browser has it", exact: true });
  const off = page.getByRole('tablist').filter({ has: on }).getByRole('tab', { name: 'Off', exact: true });
  await on.waitFor({ timeout: 60000 });
  expectThat((await off.getAttribute('aria-selected')) === 'true', 'WebGPU should start off.');
  await page.getByText('The page runs on WebGL on every device.').waitFor();
  const readme = async () => {
    await page.getByRole('tab', { name: 'README.md' }).click();
    return page.locator('pre:visible').first().innerText();
  };
  expectThat(!/WebGPU/.test(await readme()), 'The README of a page without WebGPU should not mention it.');

  // ── Turned on: the page is built again with the back end named ──
  await on.click();
  await page.getByText(/^On a browser with WebGPU, the page also fetches TensorFlow\.js's WebGPU back end \(318 KB\)/).waitFor();
  await page.getByText(/WebGPU is not measured here: the preview runs the usual engine/).waitFor();
  await on.scrollIntoViewIfNeeded();
  await shot('choice');
  let text = '';
  for (let i = 0; i < 60 && !/On a browser with WebGPU/.test(text); i++) {
    await page.waitForTimeout(1000);
    text = await readme();
  }
  expectThat(/On a browser with WebGPU, the page also fetches TF\.js's WebGPU back end/.test(text), `The README should say what WebGPU does: ${text.slice(0, 400)}`);
  await shot('on');

  // ── The downloaded site runs on WebGPU in a browser that has it ──
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('li', { has: page.getByLabel('Web app', { exact: false }) }).getByRole('button', { name: 'Download' }).click()]);
  const unzipped = unzipSync(new Uint8Array(await readFile(await file.path())));
  const folder = Object.fromEntries(Object.entries(unzipped).map(([path, bytes]) => [path.replace(/^[^/]+\//, ''), bytes]));
  const manifest = JSON.parse(Buffer.from(folder['dlway.json']).toString());
  expectThat(/tfjs-backend-webgpu@4\.22\.0\/dist\/tf-backend-webgpu\.min\.js$/.test(manifest.runtime.webgpu?.url ?? ''), `dlway.json should name the WebGPU back end: ${JSON.stringify(manifest.runtime)}`);
  const { server, origin } = await serve(folder);
  const site = await page.context().newPage();
  const siteErrors = [];
  site.on('pageerror', error => siteErrors.push(error.message));
  await site.goto(origin);
  await site.waitForFunction(() => window.dlwayModel, null, { timeout: 120000 });
  const seen = await site.evaluate(async () => ({ backend: window.dlwayModel.backend, note: window.dlwayModel.engineNote ?? null, tests: await window.dlwayModel.runTests(), adapter: !!(await navigator.gpu?.requestAdapter()) }));
  await site.screenshot({ path: '.research-validation/deploy-webgpu-ui-site.png' });
  server.close();
  await site.close();
  console.log(`Downloaded site: ${seen.backend}${seen.note ? ` ("${seen.note}")` : ''}, samples ${seen.tests.passed}/${seen.tests.total}, WebGPU adapter: ${seen.adapter}`);
  expectThat(seen.tests.failures.length === 0 && seen.tests.total > 0, 'The downloaded site should pass its samples.');
  expectThat(seen.adapter ? seen.backend === 'webgpu' && !seen.note : seen.backend === 'webgl' && /no WebGPU/.test(seen.note ?? ''), `Unexpected engine for the downloaded site: ${seen.backend} (${seen.note})`);
  expectThat(siteErrors.length === 0, `The downloaded site raised: ${siteErrors.join(' | ')}`);

  // ── Off again ──
  await off.click();
  await page.getByText('The page runs on WebGL on every device.').waitFor();
  for (let i = 0; i < 60 && /WebGPU/.test(text); i++) {
    await page.waitForTimeout(1000);
    text = await readme();
  }
  expectThat(!/WebGPU/.test(text), 'Turned off, the README should no longer mention WebGPU.');
  await shot('off');

  console.log('WebGPU choice: off by default, on rebuilds the page with the back end named (README, dlway.json), the downloaded site runs on it, off again removes it: passed.');
  console.log('Page errors: ' + JSON.stringify(smoke.failures));
  if (smoke.failures.length) throw new Error(smoke.failures.join('\n'));
}, { dumpPage: true });
