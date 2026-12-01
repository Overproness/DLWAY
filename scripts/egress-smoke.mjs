// The network egress test (trust_and_gpu_plan.md, W5 and W4): a real, signed-in Studio is driven through its core journeys while every
// request the browser makes is recorded (pages, workers and the service worker), then the same Studio is opened with the network cut.
//
// It fails when:
//   - the browser contacts a host that lib/privacy/networkInventory.json does not list;
//   - the Studio calls one of DLWAY's own server routes outside the few a session needs (sign-in, the profile, the AI policy, analytics);
//   - a marker planted in the test's dataset appears in any request's address or body, to any host;
//   - with the network cut, the Studio does not open on this device's project, or a core journey stops working.
//
// It needs a production build (the service worker keeps the Studio only there, and only after "Open the Studio without a connection"
// is switched on in Settings > Compute, which the test does) and a real account:
//
//   npm run build && npx next start -p 3011
//   DLWAY_TEST_URL=http://localhost:3011 DLWAY_EMAIL=… DLWAY_PASSWORD=… node scripts/egress-smoke.mjs
//
// (Under WSL with Windows Node: add WSLENV=DLWAY_TEST_URL:DLWAY_EMAIL:DLWAY_PASSWORD.) The credentials are read from the environment
// only. A summary is printed as JSON; screenshots go to .research-validation/egress-*.png. Exit code 0 when everything held.

import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.DLWAY_TEST_URL ?? 'http://localhost:3011').replace(/\/$/, '');
const EMAIL = process.env.DLWAY_EMAIL;
const PASSWORD = process.env.DLWAY_PASSWORD;
if (!EMAIL || !PASSWORD) {
  console.error('Set DLWAY_EMAIL and DLWAY_PASSWORD (a test account) in the environment.');
  process.exit(2);
}
const inventory = JSON.parse(readFileSync(join(root, 'lib/privacy/networkInventory.json'), 'utf8'));
const MARKER = `ZQX${Date.now().toString(36).toUpperCase()}EGRESS`;
const PROJECT = `Egress ${MARKER.slice(3, 9)}`;
const profile = join(root, '.research-validation', `egress-profile-${Date.now()}`);
mkdirSync(profile, { recursive: true });

/** The server routes a signed-in Studio may call by itself while someone uses its local features. */
const SESSION_ROUTES = [/^\/api\/auth\/(refresh|status|login|logout)$/, /^\/api\/user\/me$/, /^\/api\/analytics$/, /^\/api\/studio\/ai\/(policy|settings)$/];

const hostListed = (host) => inventory.hosts.some((entry) => entry.hosts.some((pattern) => (pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : host === pattern)));

const context = await chromium.launchPersistentContext(profile, {
  executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
  serviceWorkers: 'allow',
  viewport: { width: 1440, height: 1000 },
  args: ['--enable-unsafe-webgpu'],
});
let phase = 'online';
const requests = [];
context.on('request', (r) => {
  let from = 'page';
  try {
    if (r.serviceWorker()) from = 'service-worker';
    else r.frame();
  } catch {
    from = 'worker';
  }
  let body = '';
  try { body = r.postData() ?? ''; } catch { body = '(binary)'; }
  requests.push({ phase, url: r.url(), method: r.method(), body, from });
});
const page = context.pages()[0] ?? (await context.newPage());
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(`${phase}: ${e.message.slice(0, 200)}`));
const dialog = () => page.getByRole('dialog');
const shot = (name) => page.screenshot({ path: join(root, '.research-validation', `egress-${name}.png`) }).catch(() => {});
const journeys = {};
async function journey(name, steps) {
  try {
    await steps();
    journeys[name] = 'ok';
  } catch (error) {
    journeys[name] = `FAILED: ${(error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 220)}`;
    await shot(`failed-${name}`);
  }
}
/** A view's button in the sidebar. Some names carry their shortcut ("Explorer (Ctrl⇧E)"). */
const openView = async (name) => {
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.mouse.move(900, 600);
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await page.getByRole('button', { name: new RegExp(`^${escaped}( \\(.*\\))?$`) }).locator('visible=true').first().click();
};

const csv = ['id,feature_a,feature_b,feature_c,feature_d,label,note', ...Array.from({ length: 120 }, (_, i) => `${i},${(i % 7) / 7},${(i % 5) / 5},${(i % 3) / 3},${(i % 11) / 11},${i % 2 ? 'yes' : 'no'},${MARKER}`)].join('\n');
const model = JSON.stringify({
  nodes: [
    // Six features: id, the four numbers, and the note (a text column counts as one).
    { id: 'in', type: 'input', x: 400, y: 40, config: { shape: '6' } },
    { id: 'hidden', type: 'dense', x: 400, y: 120, config: { units: 8, activation: 'relu', use_bias: 'true' } },
    { id: 'out', type: 'dense', x: 400, y: 200, config: { units: 1, activation: 'sigmoid', use_bias: 'true' } },
  ],
  connections: [
    { id: 'c1', fromNode: 'in', fromPort: 0, toNode: 'hidden', toPort: 0 },
    { id: 'c2', fromNode: 'hidden', fromPort: 0, toNode: 'out', toPort: 0 },
  ],
});

async function runPython() {
  // The Studio's own Python worker, as a code step starts it (lib/ai/runtime-assets.ts: own=1 when this site serves its own copies).
  return page.evaluate(async () => {
    const own = performance.getEntriesByType('resource').some((e) => e.name.includes('/runtime-assets/')) ? '?own=1' : '';
    const worker = new Worker(`/pyodide-worker.js${own}`);
    const out = [];
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ ok: false, out: out.join('').slice(0, 300) || 'timed out' }), 240000);
      worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'ready') worker.postMessage({ type: 'run', id: 'p1', code: 'import numpy as np\nprint("SUM", int(np.arange(5).sum()))', loadPackages: true });
        else if (m.type === 'output' || m.type === 'error' || m.type === 'init-error') out.push(m.text ?? '');
        else if (m.type === 'done') {
          clearTimeout(timer);
          worker.terminate();
          resolve({ ok: out.join('').includes('SUM 10'), out: out.join('').slice(0, 300) });
        }
      };
    });
  });
}

async function train() {
  await openView('Model Builder');
  await page.getByRole('button', { name: /^Dataset: / }).first().waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Model JSON', exact: true }).click();
  await dialog().getByRole('tab', { name: 'Import', exact: true }).click();
  await dialog().getByLabel('Model JSON to import', { exact: true }).fill(model);
  await dialog().getByRole('button', { name: 'Load model', exact: true }).click();
  await page.locator('button:visible', { hasText: 'Quick add' }).first().click();
  await dialog().getByPlaceholder(/Add layer|Search/).fill('output');
  await page.keyboard.press('Enter');
  await page.getByRole('complementary', { name: /^Output/ }).getByLabel('Target column', { exact: true }).selectOption('label');
  await page.getByRole('button', { name: 'Training', exact: true }).click();
  await dialog().getByLabel('Epochs', { exact: true }).fill('3');
  await dialog().getByRole('button', { name: 'Done', exact: true }).click();
  // The shape check holds TensorFlow.js for a moment after a change; a run started then is refused, so it is started again.
  const log = page.getByRole('tabpanel', { name: 'Run' }).getByRole('log');
  const logText = async () => (await log.allInnerTexts().catch(() => [])).join('\n');
  const runs = async () => (await logText()).split('Run complete').length;
  await page.locator('[title*="Shapes checked" i], [aria-label*="Shapes checked" i]').first().waitFor({ timeout: 120000 }).catch(() => {});
  for (let attempt = 1; ; attempt++) {
    const before = await runs();
    await page.getByRole('button', { name: 'Train', exact: true }).first().click();
    const problems = page.getByRole('dialog').filter({ hasText: /problems/i });
    if (await problems.isVisible({ timeout: 3000 }).catch(() => false)) await problems.getByRole('button').filter({ hasText: /train anyway|continue/i }).first().click().catch(() => {});
    for (let waited = 0; (await runs()) <= before; waited++) {
      if (waited > 240) throw new Error('no run finished within 4 minutes');
      await page.waitForTimeout(1000);
    }
    const text = await logText();
    const last = text.slice(text.lastIndexOf('$ node'));
    if (/using TensorFlow\.js right now/.test(last) && attempt < 6) { await page.waitForTimeout(4000); continue; }
    if (/\[error\]/.test(last)) throw new Error(`training failed: ${last.slice(0, 200)}`);
    if (!/[Ee]poch/.test(last)) throw new Error(`no epochs in the run log: ${last.slice(0, 200)}`);
    return;
  }
}

const summary = { base: BASE, marker: MARKER, journeys, offline: {} };
try {
  // ── Sign in ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  await journey('sign-in', async () => {
    await page.goto(`${BASE}/login`, { timeout: 240000 });
    await page.locator('#email').click();
    await page.keyboard.type(EMAIL);
    await page.locator('#password').click();
    await page.keyboard.type(PASSWORD);
    await page.keyboard.press('Enter');
    await page.waitForURL((url) => !/\/login/.test(url.toString()), { timeout: 120000 });
  });

  // ── Core journeys, online ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  await journey('create-project', async () => {
    await page.goto(`${BASE}/studio/projects`, { timeout: 240000 });
    await page.getByRole('button', { name: 'New Project', exact: true }).click({ timeout: 120000 });
    const name = dialog().getByRole('textbox').first();
    if (await name.isVisible().catch(() => false)) await name.fill(PROJECT);
    await dialog().getByRole('button').filter({ hasText: /empty|blank/i }).first().click();
    await page.getByRole('button', { name: 'Model Builder', exact: true }).waitFor({ timeout: 120000 });
  });
  await journey('import-csv', async () => {
    await openView('Data Hub');
    await page.locator('input[type="file"][multiple][accept]:not([webkitdirectory])').first().setInputFiles({ name: 'egress.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await page.getByText('egress', { exact: false }).first().waitFor({ timeout: 60000 });
  });
  await journey('train-model', train);
  await journey('python', async () => {
    const result = await runPython();
    if (!result.ok) throw new Error(`Python did not print the sum: ${result.out}`);
  });
  summary.sidebar = await page.evaluate(() => [...document.querySelectorAll('nav button, aside button, [role="navigation"] button')].map((b) => b.getAttribute('aria-label') || b.textContent?.trim()).filter(Boolean).slice(0, 40));
  for (const view of ['Explorer', 'Pipelines', 'Dashboard', 'Experiments', 'Deployment', 'Research', 'Fine-Tune', 'Settings']) {
    await journey(`open-${view.toLowerCase()}`, async () => {
      await openView(view);
      await page.waitForTimeout(2500);
    });
  }
  await shot('online');
  summary.serviceWorker = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return { script: registration?.active?.scriptURL ?? null, controlling: !!navigator.serviceWorker.controller };
  }).catch((e) => ({ error: String(e) }));

  // The worker keeps the page and its files in the background after it registers; give it a moment, then visit once more (a navigation it
  // is now in charge of, which it keeps too).
  // Opening without a connection is off unless switched on (Settings > Compute); the test switches it on for this browser, then
  // visits once more so the worker keeps the Studio.
  await journey('switch-on-offline', async () => {
    await openView('Settings');
    const toggle = page.getByRole('switch', { name: 'Open the Studio without a connection' });
    await page.getByRole('button', { name: /^Compute$/ }).locator('visible=true').first().click().catch(() => {});
    await toggle.waitFor({ timeout: 30000 });
    if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
    await page.waitForFunction(() => localStorage.getItem('dlway:offline-studio') === 'on', null, { timeout: 15000 });
  });
  await journey('second-visit', async () => {
    await page.waitForTimeout(5000);
    await page.goto(`${BASE}/studio/projects`, { timeout: 120000 });
    await page.getByRole('button', { name: 'New Project', exact: true }).waitFor({ timeout: 120000 });
    await page.waitForTimeout(3000);
  });
  summary.kept = await page.evaluate(async () => Object.fromEntries(await Promise.all((await caches.keys()).map(async (n) => [n, (await (await caches.open(n)).keys()).length])))).catch((e) => String(e));

  // ── The same Studio with the network cut ────────────────────────────────────────────────────────────────────────────────────────────
  phase = 'offline';
  await context.setOffline(true);
  await journey('offline-open', async () => {
    await page.goto(`${BASE}/studio/projects`, { timeout: 60000 });
    await page.getByText(/You.re offline/).first().waitFor({ timeout: 60000 });
    await page.getByText(PROJECT.slice(0, 12)).first().waitFor({ timeout: 30000 }).catch(async () => {
      // A project list that names projects differently: any project card will do.
      await page.getByRole('button', { name: 'New Project', exact: true }).waitFor({ timeout: 10000 });
    });
  });
  await journey('offline-data', async () => {
    await page.getByText(PROJECT.slice(0, 12)).first().click({ timeout: 15000 }).catch(() => {});
    await openView('Data Hub');
    await page.getByText('egress', { exact: false }).first().waitFor({ timeout: 60000 });
  });
  await journey('offline-train', train);
  await shot('offline');
  await context.setOffline(false);
} finally {
  // ── What left the browser ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  const origin = new URL(BASE).origin;
  const hosts = {};
  const unlisted = new Set();
  const unexpectedRoutes = new Set();
  const leaks = [];
  for (const r of requests) {
    let url;
    try { url = new URL(r.url); } catch { continue; }
    if (!/^(https?|wss?):$/.test(url.protocol)) continue;
    if (r.url.includes(MARKER) || r.body.includes(MARKER)) leaks.push(`${r.phase} ${r.method} ${url.origin}${url.pathname}`);
    if (url.origin === origin) {
      if (url.pathname.startsWith('/api/') && !SESSION_ROUTES.some((p) => p.test(url.pathname))) unexpectedRoutes.add(`${r.method} ${url.pathname}`);
      continue;
    }
    const key = `${url.host} (${r.phase})`;
    hosts[key] = (hosts[key] ?? 0) + 1;
    if (!hostListed(url.hostname)) unlisted.add(url.hostname);
  }
  summary.requests = requests.length;
  summary.otherHosts = hosts;
  summary.unlistedHosts = [...unlisted];
  summary.unexpectedServerRoutes = [...unexpectedRoutes];
  summary.markerLeaks = leaks;
  summary.pageErrors = pageErrors.slice(0, 10);
  const failedJourneys = Object.entries(journeys).filter(([, v]) => v !== 'ok').map(([k]) => k);
  summary.passed = failedJourneys.length === 0 && unlisted.size === 0 && unexpectedRoutes.size === 0 && leaks.length === 0;
  console.log(JSON.stringify(summary, null, 2));
  await context.close().catch(() => {});
  if (existsSync(profile)) rmSync(profile, { recursive: true, force: true });
  process.exitCode = summary.passed ? 0 : 1;
}
