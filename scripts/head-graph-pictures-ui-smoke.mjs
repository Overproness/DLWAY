// Local browser smoke test for a head on a PICTURE encoder, drawn as a graph in the Model Builder. Login responses are mocked; no real credentials are used. It reaches the real
// Hugging Face Hub and downloads the real encoder (Xenova/dinov2-small, about 22 MB), so it needs the network.
//
// A person drops a folder of pictures (two class folders) on the Data Hub's library, opens the "Head on a picture encoder" template in the Model Builder, and sees the encoder's card
// (frozen backbone, how many numbers it makes of a picture), the Picture input's column, and that a text encoder is refused for pictures. They train (the encoder reads every picture
// from the files the import kept, then the layers train on what it read), find the model kept, and use it in Deployment's playground on a picture of their own.
//
//   node scripts/head-graph-pictures-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the other smoke tests; RESEARCH_THEME=dark runs it in the dark theme. Screenshots land in
// .research-validation/.
import { openSmoke } from './smoke-helpers.mjs';
import { writePictureFolders } from './smoke-pictures.mjs';

// Since the workspace AI policy (lib/ai/policy-client.ts) every request from a Studio page to another site waits for the policy to load, so the smoke signs in and answers the settings
// route with the default, unrestricted policy. Nothing here reaches DLWAY's own server.
const normalPolicy = { mode: 'normal', off: [], providerOrigins: [], networkOrigins: [], models: [], gatewayOrigin: null, dailyRequests: 200, dailyTokens: 2000000, revision: 0, version: 1, organizationId: null, role: null, restrictions: { off: [], projects: {} }, controls: { maxRequests: 50, maxTokens: 250000, repairAttempts: 2, sampleRows: 20, sampleBytes: 32768, shareSamples: false, excludedColumns: [], historyDays: 30, memory: false, dailyRequests: 200, dailyTokens: 2000000, disabledDomains: [] }, lockedOff: [], policyVersion: 'smoke' };
const smoke = await openSmoke({
  prefix: 'head-graph-pictures',
  signedIn: true,
  routes: page => page.route('**/api/studio/ai/settings', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ policy: normalPolicy, usage: { requests: 0, tokens: 0, surfaces: {}, costUsd: null } }) })),
});
const { page, theme, shot, expectThat } = smoke;
const dock = () => page.getByRole('tabpanel', { name: /^(Run|Resources|Problems|Code)$/ });
const layer = title => page.locator('.react-flow__node', { hasText: title });
/** The status line says "no problems"; when it does not, say what the Problems tab lists instead of only that the wait ran out. */
async function waitForNoProblems(timeout = 15000) {
  try {
    await page.getByText('no problems', { exact: true }).waitFor({ timeout });
  } catch (error) {
    await page.getByRole('tab', { name: /^Problems/ }).click().catch(() => undefined);
    throw new Error('The graph should have no problems, but the Problems tab says: ' + (await dock().innerText().catch(() => '(unreadable)')).slice(0, 800), { cause: error });
  }
}

await smoke.run(async () => {
  const { folder, markedPicture } = writePictureFolders();
  await smoke.goto();
  await smoke.newEmptyProject();

  // ── Drop the folder on the Data Hub's library: the import reads every picture and makes one table of them ──
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.getByRole('button', { name: /Add data/ }).first().waitFor({ timeout: 30000 });
  await smoke.dropFromDisk([folder], {
    ready: tab => tab.getByRole('button', { name: /Add data/ }).first().waitFor({ timeout: 60000 }),
    done: tab => tab.getByText(/48 × 8/).first().waitFor({ timeout: 90000 }).then(() => tab.waitForTimeout(1500)),
  });
  await page.getByText(/48 × 8/).first().waitFor({ timeout: 60000 });

  // ── The template ──────────────────────────────────────────────────────────
  await smoke.settle(900, 600);
  await page.getByRole('button', { name: 'Model Builder', exact: true }).click();
  await page.getByRole('heading', { name: 'Model Builder', exact: true }).waitFor({ timeout: 60000 });
  await smoke.settle(900, 500);
  await page.getByRole('tab', { name: /^Templates/ }).click();
  await page.getByRole('button', { name: /^Head on a picture encoder/ }).first().click();
  await page.waitForSelector('.react-flow__node', { timeout: 15000 });
  expectThat((await page.locator('.react-flow__node').count()) === 4, 'The template should have four blocks.');
  expectThat((await page.locator('.react-flow__edge').count()) === 3, 'The template should have three connections.');

  // The encoder's card: how many numbers it makes of a picture, and that it is frozen; the browser runs it.
  await layer('Picture input').waitFor({ timeout: 15000 });
  await layer('Pretrained model').getByText('Frozen backbone', { exact: true }).waitFor({ timeout: 30000 });
  await layer('Pretrained model').getByText('per picture', { exact: true }).waitFor({ timeout: 60000 });
  expectThat(/384/.test(await layer('Pretrained model').innerText()), 'The card should say the encoder makes 384 numbers of a picture: ' + (await layer('Pretrained model').innerText()));
  await page.getByText('Runs in the browser · encoder frozen', { exact: true }).waitFor();
  expectThat((await page.getByRole('button', { name: 'Get the script', exact: true }).count()) === 0, 'A head on a picture encoder is trained here, not written as a script.');

  // ── The columns: the Picture input names the files, the Output the classes ──
  await layer('Picture input').click();
  expectThat((await page.getByLabel('Picture column', { exact: true }).inputValue()) === 'media_ref', 'The Picture input should name media_ref.');
  await layer('Output').click();
  await page.getByRole('complementary', { name: /^Output/ }).getByLabel('Target column', { exact: true }).selectOption('label');
  await waitForNoProblems();
  await shot('template');

  // ── The Inspector offers picture encoders for a picture graph, and a text encoder is refused ──
  await layer('Pretrained model').click();
  const checked = page.getByRole('group', { name: 'Checked picture encoders' });
  await checked.waitFor({ timeout: 15000 });
  expectThat((await checked.getByRole('button').allInnerTexts()).every(name => /dinov2|vit/i.test(name)), 'Only picture encoders should be offered: ' + (await checked.innerText()));
  await page.getByLabel('Hub model', { exact: true }).fill('Xenova/all-MiniLM-L6-v2');
  await page.getByText(/reads text, and the Picture input reads pictures/).first().waitFor({ timeout: 60000 });
  await shot('text-encoder-refused');
  await checked.getByRole('button', { name: 'Xenova/dinov2-small', exact: true }).click();
  await waitForNoProblems(60000);
  await layer('Pretrained model').getByText('per picture', { exact: true }).waitFor({ timeout: 60000 });

  // ── The code that will run ────────────────────────────────────────────────
  await page.getByRole('tab', { name: /^Code/ }).click();
  const code = await dock().innerText();
  // The editor shows the top of the file; the end of it (what the saved model is told) is checked in __tests__/builder/pictureHeadGraph.test.ts.
  expectThat(/A head on Xenova\/dinov2-small: each row's inputs are that encoder's 384 numbers for its picture/.test(code) && /learning rate\s*\/\/\s*of 0\.02/.test(code), 'The Code tab should show the generated code for a head on pictures: ' + code.slice(0, 700));

  // ── Train: the encoder reads the pictures, then the layers train ──────────
  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  if (await page.getByRole('dialog').getByRole('button', { name: 'Train anyway', exact: true }).count()) await page.getByRole('dialog').getByRole('button', { name: 'Train anyway', exact: true }).click();
  await dock().getByRole('log').getByText(/Run complete/).waitFor({ timeout: 600000 });
  await page.getByText(/^Kept my-model/).first().waitFor({ timeout: 30000 });
  const log = await dock().innerText();
  expectThat(/Epoch \d+/.test(log), 'The run should have logged its epochs.');
  await shot('trained');

  // ── The model it kept names its picture encoder, and Deployment reads a picture through it ──
  await page.getByRole('button', { name: 'Deploy', exact: true }).first().click();
  await page.getByText(/A head on .*dinov2-small.*the encoder reads the picture here/).first().waitFor({ timeout: 90000 });
  // The page the visitor gets runs in the preview: it asks for a picture, reads it through the encoder, and the head answers.
  const frameOf = () => page.frameLocator('iframe[title="Preview of the web app"]');
  await frameOf().locator('[data-input=picture]').waitFor({ state: 'attached', timeout: 180000 });
  await frameOf().locator('[data-input=picture]').setInputFiles(markedPicture);
  await frameOf().locator('[data-action=run]').click();
  await frameOf().locator('[data-output] .big').waitFor({ timeout: 300000 }).catch(async error => {
    throw new Error('The preview gave no answer. It shows: ' + (await frameOf().locator('body').innerText().catch(() => '(unreadable)')).slice(0, 600), { cause: error });
  });
  const big = await frameOf().locator('[data-output] .big').innerText();
  expectThat(big === 'marked', 'The preview should call the marked picture marked, not ' + big);
  await shot('deployment');

  expectThat(smoke.failures.length === 0, 'The page raised errors: ' + smoke.failures.join(' | '));
  console.log('Head graph on pictures: table of pictures → template → the encoder card (frozen backbone, 384 numbers per picture) → a text encoder refused → code → train → kept → Deployment preview passed (' + theme + ').');
});
