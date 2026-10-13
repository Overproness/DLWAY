// Browser smoke test for deployment bundles: a bundle served from a plain static file server, and its single-file page opened
// from disk, each in a real browser. No Studio, no login: this is what a visitor to a published site gets.
//
//   DLWAY_BUNDLE_FIXTURE=.research-validation/bundle-fixture npx vitest run __tests__/deploy/fixture.test.ts
//   node scripts/deploy-bundle-smoke.mjs
//
// For each bundle it checks that TF.js loads under its integrity hash, that the bundle's own test cases pass in this browser,
// that the page's form gives the answer the Studio's CPU gave for the same input, and that nothing in the page raised an error.
// The page loads TensorFlow.js from jsDelivr, so this needs the network. RESEARCH_BROWSER_PATH overrides the browser;
// screenshots land in .research-validation/.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const fixture = resolve(process.env.DLWAY_BUNDLE_FIXTURE ?? '.research-validation/bundle-fixture');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.md': 'text/markdown', '.bin': 'application/octet-stream' };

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

const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const near = (a, b, tolerance = 0.005) => Math.abs(a - b) <= tolerance;

/** Opens a page, collecting everything it complains about. */
async function open(url) {
  const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
  const problems = [];
  page.on('pageerror', error => problems.push(`error: ${error.message}`));
  // A bare "Failed to load resource" console line names no file; the response event does. A browser asking a plain host for a
  // favicon it does not have is not the page's doing.
  page.on('console', message => { if (message.type() === 'error' && !/WebGPU|webgl|favicon|Failed to load resource/i.test(message.text())) problems.push(`console: ${message.text().slice(0, 200)}`); });
  page.on('response', response => { if (response.status() >= 400 && !/favicon\.ico$/.test(response.url())) problems.push(`${response.status()}: ${response.url().slice(0, 120)}`); });
  page.on('requestfailed', request => problems.push(`failed request: ${request.url().slice(0, 120)} ${request.failure()?.errorText ?? ''}`));
  await page.goto(url);
  await page.waitForFunction(() => window.dlwayModel, null, { timeout: 90000 });
  return { page, problems };
}

/** Types the input into the form, presses Run, and returns what the page showed. */
async function ask(page, input) {
  for (const [name, value] of Object.entries(input)) await page.locator(`input[data-field="${name}"]`).fill(String(value));
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await page.locator('.result').first().waitFor({ timeout: 15000 });
  return page.evaluate(() => [...document.querySelectorAll('.result')].map(card => ({
    name: card.querySelector('h2')?.textContent ?? null,
    big: card.querySelector('.big')?.textContent ?? null,
    rows: [...card.querySelectorAll('.row')].map(row => [row.querySelector('.name').textContent, parseFloat(row.querySelector('.pct').textContent)]),
  })));
}

/** The page's answer against the one the Studio's CPU gave. */
function compare(shown, expected, kind) {
  const outputs = Object.values(expected.answer);
  expectThat(shown.length === outputs.length, `${kind}: the page showed ${shown.length} results for ${outputs.length} outputs.`);
  outputs.forEach((want, i) => {
    const got = shown[i];
    if (want.kind === 'number') return expectThat(near(Number(got.big), want.value, 0.01 + Math.abs(want.value) * 0.01), `${kind}: ${want.name} should be ${want.value}, the page showed ${got.big}.`);
    expectThat(got.big === want.label, `${kind}: ${want.name} should be "${want.label}", the page showed "${got.big}".`);
    for (const [label, percent] of got.rows) expectThat(near(percent, want.scores[label] * 100, 0.6), `${kind}: ${label} should be ${(want.scores[label] * 100).toFixed(1)}%, the page showed ${percent}%.`);
  });
}

try {
  for (const kind of ['binary', 'multi']) {
    const expected = JSON.parse(await readFile(join(fixture, kind, 'expected.json'), 'utf8'));

    // ── As a folder, from a plain static server ─────────────────────────────
    console.log(`· ${kind}: served from a plain static server`);
    const served = await open(`${origin}/${kind}/site/`);
    const backend = await served.page.evaluate(() => window.dlwayModel.backend);
    console.log(`  backend: ${backend}`);
    const report = await served.page.evaluate(() => window.dlwayModel.runTests());
    expectThat(report.skipped === false && report.total > 0, `${kind}: the bundle should carry test cases.`);
    expectThat(report.failures.length === 0, `${kind}: the bundle's test cases should pass in this browser: ${JSON.stringify(report.failures)}`);
    console.log(`  test cases: ${report.passed}/${report.total} pass`);
    compare(await ask(served.page, expected.input), expected, kind);
    await served.page.screenshot({ path: `.research-validation/deploy-bundle-${kind}.png` });
    expectThat(served.problems.length === 0, `${kind}: the page complained: ${served.problems.join(' | ')}`);
    // The integrity hash is real: the page's TF.js tag carries it, and the browser accepted the file under it.
    expectThat(await served.page.evaluate(() => document.querySelector('script[src*="tf.min.js"]')?.integrity?.startsWith('sha384-')), `${kind}: the TF.js tag should carry an integrity hash.`);
    await served.page.close();

    // ── As one file, opened from disk (a double-click) ───────────────────────
    console.log(`· ${kind}: the single-file page, opened from disk`);
    const single = await open(pathToFileURL(join(fixture, kind, 'single.html')).href);
    const singleReport = await single.page.evaluate(() => window.dlwayModel.runTests());
    expectThat(singleReport.failures.length === 0 && singleReport.total === report.total, `${kind}: the single-file page's test cases should pass: ${JSON.stringify(singleReport)}`);
    compare(await ask(single.page, expected.input), expected, `${kind} (single file)`);
    expectThat(single.problems.length === 0, `${kind} (single file): the page complained: ${single.problems.join(' | ')}`);
    await single.page.close();
  }
  console.log('Bundles: served from a static server and opened from disk, each in a real browser → TF.js loads under its integrity hash → the bundle’s own test cases pass → the form gives the Studio’s answer.');
} finally {
  await browser.close();
  server.close();
}
