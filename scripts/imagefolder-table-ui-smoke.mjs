// Local browser smoke test for "Make a table for training": a folder added through the Data Hub's Add data wizard is kept as a dataset of files for the Structure manager, with no
// rows, so Fine-Tune cannot read it. The Structure manager's Manifest tab makes a table of its pictures (one row each: the stored file, and the class from the folder), and Fine-Tune
// tunes a head on that table. Login responses are mocked; no real credentials are used. It reaches the real Hugging Face Hub and downloads the real encoder (Xenova/dinov2-small,
// about 22 MB), so it needs the network.
//
// The head is right on the pictures it has not seen only if every row's `media_ref` really finds its file, which is the part this test is for.
//
//   node scripts/imagefolder-table-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the other smoke tests; RESEARCH_THEME=dark runs it in the dark theme. Screenshots land in
// .research-validation/.
import { openSmoke } from './smoke-helpers.mjs';
import { writePictureFolders } from './smoke-pictures.mjs';

// Since the workspace AI policy (lib/ai/policy-client.ts) every request from a Studio page to another site waits for the policy to load, so the smoke signs in and answers the settings
// route with the default, unrestricted policy. Nothing here reaches DLWAY's own server.
const normalPolicy = { mode: 'normal', off: [], providerOrigins: [], networkOrigins: [], models: [], gatewayOrigin: null, dailyRequests: 200, dailyTokens: 2000000, revision: 0, version: 1, organizationId: null, role: null, restrictions: { off: [], projects: {} }, controls: { maxRequests: 50, maxTokens: 250000, repairAttempts: 2, sampleRows: 20, sampleBytes: 32768, shareSamples: false, excludedColumns: [], historyDays: 30, memory: false, dailyRequests: 200, dailyTokens: 2000000, disabledDomains: [] }, lockedOff: [], policyVersion: 'smoke' };
const smoke = await openSmoke({
  prefix: 'imagefolder-table',
  signedIn: true,
  routes: page => page.route('**/api/studio/ai/settings', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ policy: normalPolicy, usage: { requests: 0, tokens: 0, surfaces: {}, costUsd: null } }) })),
});
const { page, theme, shot, expectThat } = smoke;

await smoke.run(async () => {
  const { folder } = writePictureFolders();
  await smoke.goto();
  await smoke.newEmptyProject();

  // ── The wizard keeps the folder as a dataset of files ────────────────────
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.getByText(/open the guided Add data wizard/).click();
  await page.getByText('My computer', { exact: true }).first().click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByText('a folder', { exact: true }).click()]);
  await chooser.setFiles(folder);
  await page.getByText(/Looks like ImageFolder/).waitFor({ timeout: 60000 });
  await smoke.settle(900, 600);

  // Fine-Tune has no table to read yet, and says what to do about it.
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).click();
  await page.getByRole('heading', { name: 'Fine-Tune', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Hugging Face Hub', exact: true }).click();
  await page.getByRole('button', { name: 'Xenova/dinov2-small', exact: true }).click();
  await page.getByText('Can be an encoder here.').waitFor({ timeout: 30000 });
  await page.getByText(/“animals” is a folder of files, kept for the Structure manager, with no rows to read/).waitFor({ timeout: 15000 });
  expectThat(/Make a table for training/.test(await page.locator('body').innerText()), 'Fine-Tune should name the action that makes a table of the folder\'s pictures.');
  await shot('no-table');

  // ── The Structure manager makes a table of the pictures ──────────────────
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.getByRole('button', { name: /Continue to structure/ }).click();
  await page.getByRole('button', { name: /Open structure manager/ }).click();
  await page.getByText('Structure', { exact: true }).first().waitFor({ timeout: 30000 });
  await page.getByText('Manifest', { exact: true }).first().click();
  const panel = page.getByTestId('picture-table');
  await panel.waitFor({ timeout: 30000 });
  const make = panel.getByRole('button', { name: 'Make a table for training', exact: true });
  expectThat(await make.isEnabled(), 'An ImageFolder names its classes by folder, so the table should be offered: ' + (await panel.innerText()));
  expectThat(/48 pictures/.test(await panel.innerText()), 'The action should say how many pictures it has: ' + (await panel.innerText()));
  await make.click();
  const done = page.getByRole('status').filter({ hasText: /^Made “animals-pictures\.csv”/ });
  await done.waitFor({ timeout: 60000 });
  const said = await done.innerText();
  expectThat(/48 pictures in 2 classes/.test(said), 'The table should have the 48 pictures in 2 classes: ' + said);
  await shot('made');
  await page.getByRole('button', { name: 'Close the structure manager' }).or(page.getByTitle('Close the structure manager')).first().click();

  // ── Fine-Tune finds the table, and the pictures it names ─────────────────
  await smoke.settle(900, 600);
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).click();
  await page.getByRole('heading', { name: 'Fine-Tune', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Hugging Face Hub', exact: true }).click();
  await page.getByRole('button', { name: 'Xenova/dinov2-small', exact: true }).click();
  await page.getByText('Can be an encoder here.').waitFor({ timeout: 30000 });
  const options = await page.getByLabel('Dataset', { exact: true }).locator('option').allInnerTexts();
  const table = options.find(text => /animals-pictures\.csv/.test(text));
  expectThat(!!table, 'The new table should be offered as a dataset: ' + options.join(' | '));
  expectThat(/48 rows/.test(table), 'It should have a row for each picture: ' + table);
  await page.getByLabel('Dataset', { exact: true }).selectOption({ label: table });
  expectThat((await page.getByLabel('Picture column', { exact: true }).inputValue()) === 'media_ref', 'The picture column should be media_ref.');
  expectThat((await page.getByLabel('Class column', { exact: true }).inputValue()) === 'label', 'The class column should be the folder label.');
  await page.getByText(/2 classes: marked, plain/).waitFor();
  await page.getByLabel('Name of the tuned model', { exact: true }).fill('square-head');
  await shot('setup');

  // ── Tune: every picture is read from the file the folder kept ────────────
  await page.getByRole('button', { name: 'Tune the head', exact: true }).click();
  await page.getByRole('heading', { name: 'square-head', exact: true }).waitFor({ timeout: 30000 });
  await page.getByText('finished', { exact: true }).waitFor({ timeout: 420000 });
  await page.getByRole('heading', { name: 'Result', exact: true }).waitFor();
  const facts = await page.locator('dl').first().innerText();
  expectThat(/384 numbers per picture/.test(facts), 'The result should name the picture encoder and its vectors: ' + facts);
  expectThat(!/could not be read|left out/i.test(await page.locator('body').innerText()), 'No picture should have been left out: every row\'s file should be found.');
  await page.getByText('Validation accuracy', { exact: true }).waitFor();
  const accuracy = await page.getByText(/^\d+(\.\d)?%$/).filter({ hasText: /%/ }).allInnerTexts();
  expectThat(accuracy.some(text => Number.parseFloat(text) >= 90), 'The head should be right on at least 90% of the validation pictures: ' + accuracy.join(' | '));
  await shot('result');

  expectThat(smoke.failures.length === 0, 'The page raised errors: ' + smoke.failures.join(' | '));
  console.log('ImageFolder from the wizard: kept as files → Fine-Tune says how to get a table → Manifest › Make a table for training (48 pictures, 2 classes) → Fine-Tune tunes a head on it (' + theme + ').');
});
