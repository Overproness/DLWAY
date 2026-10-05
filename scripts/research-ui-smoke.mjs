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
// The Research view's own region and its stage rail; other Studio views stay mounted beside it.
const research = page.locator('main[aria-label="Research"]');
const stage = name => page.getByRole('navigation', { name: 'Research stages' }).getByRole('button', { name, exact: true });
try {
  await page.goto(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio');
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await page.getByRole('button', { name: 'From research papers', exact: true }).click();
  await page.getByRole('heading', { name: 'Research', exact: true }).waitFor({ timeout: 30000 });
  await page.getByLabel('Import specification JSON', { exact: true }).setInputFiles('public/samples/research/tutorial-spec.json');
  await page.getByRole('heading', { name: 'Research tutorial (CC0)', exact: true }).waitFor();
  await page.getByLabel('Target', { exact: true }).selectOption('tfjs');
  await stage('Configuration').click();
  await page.getByLabel('Learning rate', { exact: true }).fill('0.007');
  await page.getByLabel('Optimizer', { exact: true }).selectOption('sgd');
  await page.getByRole('button', { name: 'Apply configuration and regenerate', exact: true }).click();
  await page.getByRole('heading', { name: 'Edited file conflicts', exact: true }).waitFor({ timeout: 30000 });
  // Empty-project README has an explicit conflict; review replacement instead of silently overwriting.
  for (const decision of await page.getByRole('radiogroup', { name: /^Decision for / }).all()) await decision.getByRole('radio', { name: 'Replace with generated file', exact: true }).click();
  await page.getByRole('button', { name: 'Save reviewed files', exact: true }).click();
  await page.getByRole('button', { name: 'Run smoke', exact: true }).waitFor({ timeout: 30000 });
  await page.reload();
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await stage('Configuration').click();
  await page.getByLabel('Learning rate', { exact: true }).waitFor();
  if (await page.getByLabel('Learning rate', { exact: true }).inputValue() !== '0.007') throw new Error('Applied learning rate was not restored.');
  if (await page.getByLabel('Optimizer', { exact: true }).inputValue() !== 'sgd') throw new Error('Applied optimizer was not restored.');
  await stage('Generate & run').click();
  await page.getByRole('button', { name: 'Run smoke', exact: true }).click();
  await page.getByRole('heading', { name: 'Measured results', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('article', { name: /^Run run-/ }).getByText('Completed', { exact: true }).waitFor();
  if (!(await research.innerText()).includes('accuracy')) throw new Error('Real smoke run results were not displayed.');
  await page.getByText('Validation and frozen configuration', { exact: true }).click();
  if(!(await research.innerText()).includes('"learningRate": 0.007')) throw new Error('The runner did not record the applied configuration.');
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
