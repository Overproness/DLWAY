// Local browser smoke test for the Explorer. Login responses are mocked; no real credentials are used.
//
// It makes a project from the TensorFlow.js template the way a person would and works in it: the
// header, the file tree (filter, new file, rename, delete with its confirmation), tabs and the split,
// the terminal, a TF.js run with its output and metrics, the problems list, search, Source Control
// (init, stage, commit, a diff in the editor area), the dock's other tabs, Copilot, and a colour
// theme with an icon pack. It reloads once to see the project come back.
//
//   node scripts/explorer-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the
// other smoke tests; screenshots land in .research-validation/.
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const BASE = new URL(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio/projects');
const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 940 } });
await context.addCookies([{ name: 'dlway_refresh', value: 'local-ui-test', domain: BASE.hostname, path: '/' }]);
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE.origin });
const page = await context.newPage();
// Projects stay in the browser: the folder prompt is answered with "cancel".
await page.addInitScript(() => { window.showDirectoryPicker = async () => { throw new DOMException('Test uses browser storage', 'AbortError'); }; });
await page.route('**/api/auth/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: { id: 'local-ui-test', email: 'test@example.invalid', name: 'Local Test' }, authenticated: true, accessToken: 'test.' + Buffer.from(JSON.stringify({ sub: 'local-ui-test', email: 'test@example.invalid', name: 'Local Test', plan: 'free', exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url') + '.mock', expiresAt: Date.now() + 900000 }) }));
await page.route('**/api/user/me', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'local-ui-test', name: 'Local Test', email: 'test@example.invalid', plan: 'free' }) }));
const failures = [];
page.on('pageerror', error => {
  // Closing an editor cancels Monaco's pending work (a hover, a highlight). Monaco loads cross-origin
  // from jsDelivr, so the page never sees that rejection — only DevTools does. It is not a failure.
  if (error.message === 'Canceled' && /monaco-editor/.test(error.stack ?? '')) return;
  failures.push(error.message);
  console.log(`  page error: ${error.message}\n${(error.stack ?? '').split('\n').slice(0, 8).join('\n')}`);
});
page.on('console', message => { if (message.type() === 'error' && !/WebGPU|webgl|favicon|Failed to load resource/i.test(message.text())) console.log('Browser console: ' + message.text().slice(0, 300)); });

const shot = name => page.screenshot({ path: `.research-validation/explorer-${name}.png` });
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const step = name => console.log(`· ${name}`);
const tree = () => page.getByRole('tree', { name: 'Project files' });
const row = name => tree().locator(`[data-tree-row][data-path="${name}"]`);
const dockTab = name => page.getByRole('tablist', { name: 'Dock' }).getByRole('tab', { name });
const tabs = () => page.getByRole('tablist', { name: 'Open files', exact: true });
// A tool in the Studio's sidebar. The sidebar widens over the page while the pointer is on it, so the
// pointer leaves it afterwards, as a person's would, before anything under it is used.
const railTool = async name => {
  await page.getByRole('button', { name }).click();
  await page.mouse.move(820, 420);
  await page.waitForTimeout(500);
};
/** Puts text into an open file the way typing would: through its Monaco model, which the editor listens to. */
const setFileText = (path, text) => page.evaluate(([file, value]) => {
  const model = (window.monaco?.editor?.getModels?.() ?? []).find(m => m.uri.path.replace(/^\//, '') === file);
  if (!model) throw new Error(`No editor model for ${file}`);
  model.setValue(value);
}, [path, text]);

const TINY_TRAINING = `const tf = require('@tensorflow/tfjs');
const xs = tf.tensor2d([[0, 0], [0, 1], [1, 0], [1, 1]]);
const ys = tf.tensor2d([[0], [1], [1], [0]]);
const model = tf.sequential({ layers: [tf.layers.dense({ inputShape: [2], units: 8, activation: 'tanh' }), tf.layers.dense({ units: 1, activation: 'sigmoid' })] });
model.compile({ optimizer: tf.train.adam(0.1), loss: 'binaryCrossentropy', metrics: ['accuracy'] });
await model.fit(xs, ys, { epochs: 6, verbose: 0, callbacks: { onEpochEnd: (epoch, logs) => console.log(\`Epoch \${epoch + 1}/6  loss: \${logs.loss.toFixed(4)}  acc: \${(logs.acc * 100).toFixed(2)}%\`) } });
console.log('✓ Training complete!');
`;

try {
  await page.goto(BASE.href);

  // ── A project from the TensorFlow.js template, kept in the browser ──────
  step('new project');
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await page.getByRole('dialog').getByRole('button').filter({ hasText: /TensorFlow\.js/ }).first().click();
  await page.waitForURL(/\/studio\/explorer/, { timeout: 60000 });
  await page.getByRole('heading', { name: 'Explorer', exact: true }).waitFor({ timeout: 60000 });
  await page.locator('.monaco-editor:visible').first().waitFor({ timeout: 60000 });
  // Monaco's own cancellations (an editor closing mid-hover) are filtered as noise; other errors still count.
  await page.evaluate(() => { const canceled = new Error('Canceled'); canceled.name = 'Canceled'; void Promise.reject(canceled); });
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: /^Project: / }).waitFor();
  expectThat(await page.getByText('in this browser', { exact: true }).first().isVisible(), 'A project with no folder should say it is kept in this browser.');
  await tabs().getByRole('tab', { name: /train\.js/ }).waitFor();
  // The template installs its packages in the terminal.
  await page.getByRole('log', { name: 'Terminal output' }).getByText(/found 0 vulnerabilities/).waitFor({ timeout: 20000 });
  await shot('template');

  // ── Files: filter, new file, rename, delete (asked first) ──────────────
  step('files');
  await row('src').waitFor();
  await page.getByLabel('Filter files', { exact: true }).fill('model');
  await row('src/model.js').waitFor();
  expectThat(await row('README.md').count() === 0, 'The filter should hide files that do not match.');
  await page.getByLabel('Filter files', { exact: true }).fill('');
  await page.getByRole('button', { name: 'New file', exact: true }).first().click();
  await page.getByLabel(/^File name/).fill('scratch/tiny.js');
  await page.keyboard.press('Enter');
  await row('scratch/tiny.js').waitFor();
  await tabs().getByRole('tab', { name: /tiny\.js/ }).waitFor();
  await page.waitForTimeout(300);
  await setFileText('scratch/tiny.js', TINY_TRAINING);
  await tabs().getByRole('button', { name: /Close tiny\.js, unsaved/ }).waitFor();
  await page.getByText('1 unsaved', { exact: true }).first().waitFor();
  await page.keyboard.press('Control+s');
  await tabs().getByRole('button', { name: 'Close tiny.js', exact: true }).waitFor();

  // Rename with F2 from the tree.
  await row('README.md').click();
  await row('README.md').press('F2');
  await page.getByLabel('New name', { exact: true }).fill('NOTES.md');
  await page.keyboard.press('Enter');
  await row('NOTES.md').waitFor();
  // Delete asks first, and says the file is kept nowhere else.
  await row('NOTES.md').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Delete…/ }).click();
  const confirm = page.getByRole('alertdialog');
  await confirm.getByText(/kept in this browser, so there is no other copy/).waitFor();
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await row('NOTES.md').waitFor({ state: 'detached' });

  // ── A run: the dock says what it does, Output and Metrics follow it ─────
  step('run');
  await tabs().getByRole('tab', { name: /tiny\.js/ }).click();
  const runButton = page.getByRole('button', { name: 'Run', exact: true });
  // The runtime pill names what Run uses for the open file, and its state; TF.js has to be ready.
  await page.getByRole('button', { name: /^Runtime for the open file: TF\.js.*, ready$/ }).waitFor({ timeout: 60000 });
  expectThat(/Run executes scratch\/tiny\.js on TF\.js/.test(await page.locator('body').innerText()), 'Before a run the dock should say what Run will do.');
  await runButton.click();
  await page.getByText(/run complete · node scratch\/tiny\.js/).waitFor({ timeout: 120000 });
  await dockTab('Output').click();
  await page.getByRole('log', { name: 'Run output' }).getByText(/Epoch 6\/6/).waitFor();
  await dockTab('Metrics').click();
  await page.getByRole('region', { name: 'Loss' }).waitFor();
  await page.getByRole('region', { name: 'Accuracy' }).waitFor();
  await shot('metrics');

  // ── Problems: a syntax error is listed, and opens where it is ──────────
  step('problems');
  await page.getByRole('button', { name: 'New file', exact: true }).first().click();
  await page.getByLabel(/^File name/).fill('broken.js');
  await page.keyboard.press('Enter');
  await tabs().getByRole('tab', { name: /broken\.js/ }).waitFor();
  await page.waitForTimeout(300);
  await setFileText('broken.js', 'const = 1;\nfunction ok() { return 2 }\n');
  await page.waitForFunction(() => /Problems\s*[1-9]/.test(document.querySelector('[role="tablist"][aria-label="Dock"]')?.textContent ?? ''), null, { timeout: 20000 });
  await dockTab(/Problems/).click();
  await page.getByRole('region', { name: 'broken.js' }).getByRole('button').first().click();
  await shot('problems');

  // ── The split, and the tab menu ────────────────────────────────────────
  step('split');
  await page.getByRole('button', { name: /Split the editor/ }).click();
  await page.getByRole('tablist', { name: 'Open files, right pane' }).waitFor();
  await page.getByRole('button', { name: 'Close this pane', exact: true }).click();
  await page.getByRole('tablist', { name: 'Open files, right pane' }).waitFor({ state: 'detached' });

  // ── Search, from the Explorer's tools ──────────────────────────────────
  step('search');
  await railTool(/^Search \(/);
  await page.getByLabel('Search in files', { exact: true }).fill('createModel');
  await page.getByText(/results? in \d+ files?/).waitFor();
  await page.getByRole('region', { name: 'src/model.js' }).getByRole('listitem').getByRole('button').first().click();
  await tabs().getByRole('tab', { name: /model\.js/, selected: true }).waitFor();
  // The cursor lands on the match: the path bar reads its line.
  await page.getByText(/^Ln 8, Col \d+/).first().waitFor({ timeout: 5000 });
  await shot('search');

  // ── Source Control: init, stage, commit, a change opened as a diff ─────
  step('source control');
  await railTool(/^Source Control \(/);
  await page.getByRole('button', { name: 'Initialize repository', exact: true }).click();
  await page.getByRole('region', { name: 'Changes' }).getByText('model.js').first().waitFor({ timeout: 30000 });
  await page.getByRole('region', { name: 'Changes' }).hover();
  await page.getByRole('button', { name: 'Stage all', exact: true }).click();
  await page.getByRole('region', { name: 'Staged' }).getByText('model.js').first().waitFor({ timeout: 20000 });
  await page.getByLabel('Commit message', { exact: true }).fill('Start the project');
  await page.getByRole('button', { name: /^Commit \d+ files?$/ }).click();
  await page.getByRole('region', { name: 'History' }).getByText('Start the project').waitFor({ timeout: 20000 });
  // A change after the commit, shown where the editor is.
  await railTool(/^Explorer/);
  await tabs().getByRole('tab', { name: /model\.js/ }).click();
  await page.waitForTimeout(300);
  await setFileText('src/model.js', '// changed\nmodule.exports = {};\n');
  await page.keyboard.press('Control+s');
  await railTool(/^Source Control \(/);
  await page.getByRole('region', { name: 'Changes' }).getByRole('button', { name: /^src\/model\.js, modified, show the changes$/ }).click({ timeout: 20000 });
  await page.getByRole('region', { name: /^Changes in src\/model\.js/ }).waitFor();
  await page.locator('.monaco-diff-editor').first().waitFor();
  await shot('diff');
  await page.getByRole('button', { name: 'Close the changes', exact: true }).click();

  // ── The dock's other tabs ──────────────────────────────────────────────
  step('dock');
  await railTool(/^Explorer/);
  await dockTab('Resources').click();
  await page.getByText('Page memory').first().waitFor();
  await dockTab('Packages').click();
  await page.getByLabel('Python package to install', { exact: true }).waitFor();
  await dockTab('Terminal').click();
  await page.getByLabel('Terminal command', { exact: true }).fill('ls');
  await page.keyboard.press('Enter');
  await page.getByRole('log', { name: 'Terminal output' }).getByText('$ ls', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close the dock', exact: true }).click();
  await page.getByRole('button', { name: 'Open the dock', exact: true }).waitFor();
  await shot('dock-closed');
  await page.getByRole('button', { name: 'Open the dock', exact: true }).click();

  // ── Copilot opens beside the editor and closes ─────────────────────────
  step('copilot');
  await railTool(/^AI Copilot/);
  await page.getByRole('complementary', { name: 'Copilot' }).waitFor();
  await shot('copilot');
  await page.getByRole('button', { name: 'Close Copilot', exact: true }).click();
  await page.getByRole('complementary', { name: 'Copilot' }).waitFor({ state: 'detached' });

  // ── A colour theme and an icon pack repaint the Explorer, and only it ──
  step('appearance');
  const explorerTheme = () => page.locator('[data-explorer-theme]:not([data-explorer-popups])');
  const editorBackground = () => page.evaluate(() => getComputedStyle(document.querySelector('.monaco-editor .monaco-editor-background')).backgroundColor);
  const studioBackground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expectThat((await explorerTheme().count()) === 0, 'Until a theme is chosen the Explorer should carry none of its own.');
  await page.getByRole('button', { name: 'Appearance', exact: true }).click();
  await page.getByRole('radiogroup', { name: 'Colour theme' }).getByRole('radio', { name: /^Dracula/ }).click();
  await explorerTheme().waitFor();
  expectThat((await explorerTheme().getAttribute('data-explorer-theme')) === 'dracula', 'Choosing Dracula should put it on the Explorer.');
  expectThat((await explorerTheme().evaluate(el => getComputedStyle(el).backgroundColor)) === 'rgb(40, 42, 54)', "The Explorer should take Dracula's background.");
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.monaco-editor .monaco-editor-background')).backgroundColor === 'rgb(40, 42, 54)', null, { timeout: 5000 });
  expectThat((await page.evaluate(() => getComputedStyle(document.body).backgroundColor)) === studioBackground, 'The Studio around the Explorer should keep its own colours.');
  // The picker is itself a popover the Explorer opened: it has to follow the theme too.
  expectThat(await page.getByRole('radiogroup', { name: 'Colour theme' }).evaluate(el => !!el.closest('[data-explorer-popups]')), "The Explorer's menus should open inside the themed element.");
  await page.getByRole('tab', { name: 'File icons', exact: true }).click();
  await page.getByRole('radiogroup', { name: 'File icons' }).getByRole('radio', { name: /^Material Icon Theme/ }).click();
  await page.keyboard.press('Escape');
  await row('src/model.js').locator('img').waitFor({ timeout: 15000 });
  expectThat((await tabs().locator('img').count()) > 0, 'An icon pack should draw the tabs as well as the tree.');
  expectThat((await page.getByRole('tree', { name: 'Project files' }).locator('img').evaluateAll(list => list.filter(img => !img.complete || img.naturalWidth === 0).length)) === 0, 'Every icon of the pack should load.');
  await shot('appearance');
  // Back to the Studio's own look, the way it is undone by hand.
  await page.getByRole('button', { name: 'Appearance', exact: true }).click();
  await page.getByRole('radiogroup', { name: 'File icons' }).getByRole('radio', { name: /^DLWAY Badges/ }).click();
  await page.getByRole('tab', { name: 'Colour theme', exact: true }).click();
  await page.getByRole('radiogroup', { name: 'Colour theme' }).getByRole('radio', { name: /^Match Studio/ }).click();
  await page.keyboard.press('Escape');
  await explorerTheme().waitFor({ state: 'detached' });
  expectThat((await page.getByRole('tree', { name: 'Project files' }).locator('img').count()) === 0, "The Studio's badges should be back.");
  expectThat((await editorBackground()) !== 'rgb(40, 42, 54)', "The editor should be back in the Studio's colours.");

  // ── A reload brings the project back ───────────────────────────────────
  step('reload');
  await page.waitForTimeout(1200);
  page.on('dialog', dialog => dialog.accept());
  await page.reload();
  await page.getByRole('heading', { name: 'Explorer', exact: true }).waitFor({ timeout: 60000 });
  await row('scratch/tiny.js').waitFor({ timeout: 30000 });
  await tabs().getByRole('tab', { name: /tiny\.js/ }).waitFor();
  await shot('reloaded');

  console.log('Explorer template → files (filter, new, rename, delete) → save → TF.js run with output and metrics → problems → split → search → source control (init, stage, commit, diff) → dock → copilot → appearance (theme, icon pack) → reload passed.');
  console.log('Page errors: ' + JSON.stringify(failures));
  if (failures.length) throw new Error(failures.join('\n'));
} catch (error) {
  console.log((await page.locator('body').innerText().catch(() => '')).slice(-4000));
  await shot('failure').catch(() => {});
  throw error;
} finally {
  await browser.close();
}
