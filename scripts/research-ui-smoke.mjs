// Local browser smoke test. Login/provider responses are mocked; no real credentials are used.
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';
const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await context.addCookies([{ name: 'dlway_refresh', value: 'local-ui-test', domain: 'localhost', path: '/' }]);
const page = await context.newPage();
await page.addInitScript(() => { window.showDirectoryPicker = async () => { throw new DOMException('Test uses browser storage', 'AbortError'); }; });
await page.route('**/api/auth/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: { id: 'local-ui-test', email: 'test@example.invalid', name: 'Local Test' }, authenticated: true, accessToken: 'test.' + Buffer.from(JSON.stringify({sub:'local-ui-test',email:'test@example.invalid',name:'Local Test',plan:'free',exp:Math.floor(Date.now()/1000)+900})).toString('base64url') + '.mock', expiresAt: Date.now()+900000 }) }));
await page.route('**/api/user/me', route => route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({id:'local-ui-test',name:'Local Test',email:'test@example.invalid',plan:'free'})}));
const failures = [];
page.on('pageerror', error => failures.push(error.message));
page.on('console', message => { if(message.type() === 'error') console.log('Browser console: '+message.text()); });
page.on('requestfailed', request => console.log('Request failed: '+request.url()+' '+request.failure()?.errorText));
try {
  await page.goto(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio');
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await page.getByRole('button', { name: 'From research papers', exact: true }).click();
  await page.getByRole('heading', { name: 'Research', exact: true }).waitFor({ timeout: 30000 });
  await page.locator('input[type=file][accept=".json"]').first().setInputFiles('public/samples/research/tutorial-spec.json');
  await page.getByRole('heading', { name: 'Research tutorial (CC0)', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Generate & run', exact: true }).click();
  await page.getByLabel('Target', { exact: true }).selectOption('tfjs');
  await page.getByRole('button', { name: 'Configuration', exact: true }).click();
  await page.getByLabel('Learning rate', { exact: true }).fill('0.007');
  await page.getByLabel('Optimizer', { exact: true }).selectOption('sgd');
  await page.getByRole('button', { name: 'Apply configuration and regenerate', exact: true }).click();
  await page.getByRole('heading', { name: 'Edited file conflicts', exact: true }).waitFor({ timeout: 30000 });
  // Empty-project README has an explicit conflict; review replacement instead of silently overwriting.
  for (const detail of await page.locator('details').filter({ has: page.locator('select[aria-label^="Decision for"]') }).all()) {
    await detail.locator('summary').click();
    await detail.locator('select').selectOption('replace');
  }
  if (await page.getByRole('button', { name: 'Save reviewed files' }).count()) await page.getByRole('button', { name: 'Save reviewed files' }).click();
  await page.getByRole('button', { name: 'Run smoke', exact: true }).waitFor({ timeout: 30000 });
  await page.reload();
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await page.getByRole('button', { name: 'Configuration', exact: true }).click();
  await page.getByLabel('Learning rate', { exact: true }).waitFor();
  if (await page.getByLabel('Learning rate', { exact: true }).inputValue() !== '0.007') throw new Error('Applied learning rate was not restored.');
  if (await page.getByLabel('Optimizer', { exact: true }).inputValue() !== 'sgd') throw new Error('Applied optimizer was not restored.');
  await page.getByRole('button', { name: 'Generate & run', exact: true }).click();
  await page.getByRole('button', { name: 'Run smoke', exact: true }).click();
  await page.getByRole('heading', { name: 'Measured results', exact: true }).waitFor({ timeout: 60000 });
  const resultText = await page.locator('main').innerText();
  if (!resultText.includes('completed') || !resultText.includes('accuracy')) throw new Error('Real smoke run results were not displayed.');
  await page.getByText('Validation and frozen configuration', { exact: true }).click();
  if(!(await page.locator('main').innerText()).includes('"learningRate": 0.007')) throw new Error('The runner did not record the applied configuration.');
  await page.screenshot({ path: '.research-validation/research-results.png' });
  await page.getByRole('button', { name: 'Open Dashboard', exact: true }).click();
  await page.locator('iframe[title="D3 Visualization"]').first().waitFor();
  for (const frame of page.frames().filter(frame => frame !== page.mainFrame())) {
    await frame.locator('#chart g').first().waitFor({ timeout: 30000 });
    if ((await frame.locator('body').innerText()).includes('Error:')) throw new Error('A chart reported a rendering error.');
  }
  await page.screenshot({ path: '.research-validation/research-dashboard.png' });
  console.log('Research import → configuration edits → durable reload → generation → real worker training → rendered Dashboard publication passed.');
  console.log('Page errors: ' + JSON.stringify(failures));
  if (failures.length) throw new Error(failures.join('\n'));
} catch (error) {
  console.log((await page.locator('body').innerText()).slice(-9000));
  await page.screenshot({ path: '.research-validation/research-failure.png' });
  throw error;
} finally { await browser.close(); }
