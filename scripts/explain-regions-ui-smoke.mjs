// Local browser smoke test for Explain on a head tuned on a PICTURE encoder: which regions of the picture moved the answer. Login responses are mocked; no real credentials are
// used. It reaches the real Hugging Face Hub and downloads the real encoder (Xenova/dinov2-small, about 22 MB), so it needs the network.
//
// A person drops a folder of pictures on the Data Hub's library, draws a head on a picture encoder in the Model Builder (the "Head on a picture encoder" template), trains it, and opens
// Explain in the dock. The model is offered there as a head on a picture encoder; Explain by region reads a picture of their own through the encoder, covers each cell of a grid in turn,
// and marks each by how far covering it moves the answer. The pictures here are grey with a red square near the top left corner for one class (scripts/smoke-pictures.mjs), so the
// regions that carry the answer are known: the cells over the square.
//
//   node scripts/explain-regions-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the other smoke tests; RESEARCH_THEME=dark runs it in the dark theme. Screenshots land in
// .research-validation/.
import { openSmoke } from './smoke-helpers.mjs';
import { writePictureFolders } from './smoke-pictures.mjs';

// Since the workspace AI policy (lib/ai/policy-client.ts) every request from a Studio page to another site waits for the policy to load, so the smoke signs in and answers the settings
// route with the default, unrestricted policy. Nothing here reaches DLWAY's own server.
const normalPolicy = { mode: 'normal', off: [], providerOrigins: [], networkOrigins: [], models: [], gatewayOrigin: null, dailyRequests: 200, dailyTokens: 2000000, revision: 0, version: 1, organizationId: null, role: null, restrictions: { off: [], projects: {} }, controls: { maxRequests: 50, maxTokens: 250000, repairAttempts: 2, sampleRows: 20, sampleBytes: 32768, shareSamples: false, excludedColumns: [], historyDays: 30, memory: false, dailyRequests: 200, dailyTokens: 2000000, disabledDomains: [] }, lockedOff: [], policyVersion: 'smoke' };
const smoke = await openSmoke({
  prefix: 'explain-regions',
  signedIn: true,
  routes: page => page.route('**/api/studio/ai/settings', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ policy: normalPolicy, usage: { requests: 0, tokens: 0, surfaces: {}, costUsd: null } }) })),
});
const { page, theme, shot, expectThat } = smoke;
const layer = title => page.locator('.react-flow__node', { hasText: title });

/** The effect of each cell of the map, from the cells' own data, as rows of numbers. */
const readMap = () => page.getByTestId('region-map').locator('[data-effect]').evaluateAll(cells => cells.map(cell => Number(cell.getAttribute('data-effect'))));
const mean = list => list.reduce((total, value) => total + value, 0) / Math.max(1, list.length);
/** Cells over the red square: rows and columns 0 and 1 of a grid of 6 (scripts/smoke-pictures.mjs's SQUARE, 4 to 32 pixels of 96). */
const overSquare = (index, grid = 6) => Math.floor(index / grid) <= 1 && index % grid <= 1;

await smoke.run(async () => {
  const { folder, markedPicture, plainPicture } = writePictureFolders();
  await smoke.goto();
  await smoke.newEmptyProject();

  // ── Drop the folder, draw the head, train it ─────────────────────────────
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.getByRole('button', { name: /Add data/ }).first().waitFor({ timeout: 30000 });
  await smoke.dropFromDisk([folder], {
    ready: tab => tab.getByRole('button', { name: /Add data/ }).first().waitFor({ timeout: 60000 }),
    done: tab => tab.getByText(/48 × 8/).first().waitFor({ timeout: 90000 }).then(() => tab.waitForTimeout(1500)),
  });
  await page.getByText(/48 × 8/).first().waitFor({ timeout: 60000 });
  await smoke.settle(900, 600);
  await page.getByRole('button', { name: 'Model Builder', exact: true }).click();
  await page.getByRole('heading', { name: 'Model Builder', exact: true }).waitFor({ timeout: 60000 });
  await smoke.settle(900, 500);
  await page.getByRole('tab', { name: /^Templates/ }).click();
  await page.getByRole('button', { name: /^Head on a picture encoder/ }).first().click();
  await page.waitForSelector('.react-flow__node', { timeout: 15000 });
  await layer('Output').click();
  await page.getByRole('complementary', { name: /^Output/ }).getByLabel('Target column', { exact: true }).selectOption('label');
  await layer('Pretrained model').getByText('per picture', { exact: true }).waitFor({ timeout: 60000 });
  await page.getByText('Runs in the browser · encoder frozen', { exact: true }).waitFor();
  await page.getByText('no problems', { exact: true }).waitFor({ timeout: 30000 });

  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  if (await page.getByRole('dialog').getByRole('button', { name: 'Train anyway', exact: true }).count()) await page.getByRole('dialog').getByRole('button', { name: 'Train anyway', exact: true }).click();
  await page.getByRole('tabpanel', { name: /^(Run|Resources|Problems|Code)$/ }).getByRole('log').getByText(/Run complete/).waitFor({ timeout: 600000 });
  await page.getByText(/^Kept my-model/).first().waitFor({ timeout: 30000 });
  await shot('trained');

  // ── Explain: the head is offered, and a picture is explained by region ───
  await page.getByRole('tab', { name: /^Explain/ }).click();
  await page.getByLabel('Picture to explain', { exact: true }).waitFor({ timeout: 30000 });
  expectThat((await page.getByText('Head on a picture encoder', { exact: false }).count()) > 0, 'The model should be listed as a head on a picture encoder.');
  expectThat((await page.getByRole('button', { name: 'Explain with SHAP', exact: true }).count()) === 0, 'A picture head is not explained with SHAP on table rows, so that button should not be here.');
  expectThat((await page.getByLabel('Grid', { exact: true }).inputValue()) === '6', 'The grid should start at 6 by 6.');
  const explain = page.getByRole('button', { name: 'Explain by region', exact: true });
  expectThat(await explain.isDisabled(), 'With no picture yet, Explain by region should be off.');
  await shot('explain-empty');

  await page.getByLabel('Picture to explain', { exact: true }).setInputFiles(markedPicture);
  await page.getByAltText('The picture being explained').waitFor({ timeout: 15000 });
  expectThat(await explain.isEnabled(), 'With a picture chosen, Explain by region should be on.');
  await explain.click();
  const result = page.getByTestId('region-explanation');
  await result.waitFor({ timeout: 300000 });
  const said = await result.innerText();
  expectThat(/The head says marked/i.test(said), 'The head should call the picture with the square marked: ' + said.slice(0, 300));
  const effects = await readMap();
  expectThat(effects.length === 36, 'Every one of the 36 cells should be on the map: ' + effects.length);
  const inside = mean(effects.filter((_, i) => overSquare(i)));
  const outside = mean(effects.filter((_, i) => !overSquare(i)));
  console.log(`  mean effect over the square ${inside.toFixed(4)}, elsewhere ${outside.toFixed(4)}`);
  expectThat(inside > 0 && inside > outside * 3 + 0.005, `Covering the cells over the square should move the answer more than covering any others: ${inside.toFixed(4)} against ${outside.toFixed(4)}`);
  const list = result.getByRole('list', { name: 'Regions that moved the answer most' });
  const first = await list.locator('li').first().locator('span[title^="Row"]').getAttribute('title');
  const [, row, col] = /Row (\d+), column (\d+)/.exec(first) ?? [];
  expectThat(Number(row) <= 2 && Number(col) <= 2, `The region that moved the answer most should be over the square (rows and columns 1 and 2), not "${first}".`);
  // The dock is short; the screenshot is taken in a taller window so the map and the list are in it.
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.getByTestId('region-map').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shot('explained');
  await page.setViewportSize({ width: 1440, height: 1000 });

  // ── A plain picture says plain, and the square's cells no longer carry it ─
  await page.getByLabel('Picture to explain', { exact: true }).setInputFiles(plainPicture);
  await explain.click();
  await page.getByText(/The head says plain/i).first().waitFor({ timeout: 300000 });
  await shot('explained-plain');

  // ── A picture from the data, with the class the data gives it ───────────
  await page.getByRole('button', { name: 'Use a picture from the data', exact: true }).click();
  await page.getByText(/the data says (marked|plain)/).waitFor({ timeout: 30000 });
  await explain.click();
  await page.getByText(/The head says (marked|plain)/i).first().waitFor({ timeout: 300000 });

  // ── A smaller grid is fewer readings ─────────────────────────────────────
  await page.getByLabel('Grid', { exact: true }).selectOption('4');
  await explain.click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="region-map"] [data-effect]').length === 16, null, { timeout: 300000 });

  expectThat(smoke.failures.length === 0, 'The page raised errors: ' + smoke.failures.join(' | '));
  console.log('Explain by region: head trained → offered in Explain as a head on a picture encoder → a marked picture explained, the cells over the square carrying it → a plain picture, a picture from the data and a 4 by 4 grid (' + theme + ').');
});
