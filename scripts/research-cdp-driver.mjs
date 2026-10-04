// Attach to a browser the tester already launched. Never close its profile or tabs.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';

if (!process.argv[2]) throw new Error('Usage: node scripts/research-cdp-driver.mjs <action-module.mjs>');
const playwrightModule = process.env.RESEARCH_PLAYWRIGHT_MODULE
  ? pathToFileURL(path.resolve(process.env.RESEARCH_PLAYWRIGHT_MODULE)).href
  : new URL('../.research-validation/browser/node_modules/playwright/index.mjs', import.meta.url).href;
const { chromium } = await import(playwrightModule);
const browser = await chromium.connectOverCDP(process.env.RESEARCH_CDP_URL ?? 'http://localhost:9222');
const context = browser.contexts()[0];
const origin = process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio';
const page = context?.pages().find(item => item.url().startsWith(origin));
if (!page) throw new Error('Open the logged-in Studio in the existing QA browser first.');
const artifactDir = path.resolve('.research-validation', 'cdp-' + Date.now());
await fs.mkdir(artifactDir, { recursive: true });
const failures = [];
page.on('pageerror', error => failures.push(error.message));
const shot = async name => {
  const destination = path.join(artifactDir, name + '.png');
  // CDP capture avoids a Playwright screenshot/font synchronization timeout in
  // the attached headed browser. Callers wait for the UI state before capturing.
  const session = await context.newCDPSession(page);
  try {
    const { data } = await session.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await fs.writeFile(destination, Buffer.from(data, 'base64'));
  } finally {
    await session.detach();
  }
  console.log('Screenshot: ' + destination);
};
let exitCode = 0;
try {
  const action = (await import(pathToFileURL(path.resolve(process.argv[2])).href)).default;
  await action(page, { browser, context, artifactDir, shot, failures });
  if (failures.length) throw new Error(failures.join('\n'));
  console.log('Browser regression passed. No authentication or provider responses were mocked.');
} catch (error) {
  exitCode = 1;
  console.error(error.message);
  await shot('failure').catch(() => {});
} finally {
  // CDP's browser.close() would close the user's browser. Exit only this driver.
  process.exit(exitCode);
}
