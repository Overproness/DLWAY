// Local browser smoke test for Explain on a head tuned on a text encoder: which words moved the answer. Login responses are mocked; no real
// credentials are used. It reaches the real Hugging Face Hub and downloads the real encoder (Xenova/all-MiniLM-L6-v2, about 22 MB), so it needs
// the network.
//
// A person with a table of short reviews draws a head on a text encoder in Model Builder (the "Head on a text encoder" template), trains it, and
// opens Explain in the dock. The model is offered there as a head on a text encoder; Explain by word reads a sentence of their own through the
// encoder and the head, and marks each word by how far leaving it out moves the answer. A word that carries the answer is marked toward the class.
//
//   node scripts/explain-words-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the other smoke tests; RESEARCH_THEME=dark runs it in
// the dark theme. Screenshots land in .research-validation/.
import { openSmoke } from './smoke-helpers.mjs';

// Since the workspace AI policy (lib/ai/policy-client.ts) every request from a Studio page to another site waits for the policy to load, so the
// smoke signs in and answers the settings route with the default, unrestricted policy. Nothing here reaches DLWAY's own server.
const normalPolicy = { mode: 'normal', off: [], providerOrigins: [], networkOrigins: [], models: [], gatewayOrigin: null, dailyRequests: 200, dailyTokens: 2000000, revision: 0, version: 1, organizationId: null, role: null, restrictions: { off: [], projects: {} }, controls: { maxRequests: 50, maxTokens: 250000, repairAttempts: 2, sampleRows: 20, sampleBytes: 32768, shareSamples: false, excludedColumns: [], historyDays: 30, memory: false, dailyRequests: 200, dailyTokens: 2000000, disabledDomains: [] }, lockedOff: [], policyVersion: 'smoke' };
const smoke = await openSmoke({
  prefix: 'explain-words',
  signedIn: true,
  routes: page => page.route('**/api/studio/ai/settings', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ policy: normalPolicy, usage: { requests: 0, tokens: 0, surfaces: {}, costUsd: null } }) })),
});
const { page, theme, shot, expectThat } = smoke;
const dock = () => page.getByRole('tabpanel', { name: /^(Run|Resources|Problems|Code|Explain)$/ });
const layer = title => page.locator('.react-flow__node', { hasText: title });
const nl = String.fromCharCode(10);

function reviewsCsv() {
  let seed = 5;
  const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = list => list[Math.floor(next() * list.length)];
  const positive = ['I absolutely loved this', 'Wonderful experience, would happily buy again', 'Great quality and fast delivery', 'Exceeded my expectations', 'Really pleased with how well it works', 'Fantastic value for the price'];
  const negative = ['I really regret buying this', 'Terrible experience, would not recommend', 'Poor quality and it arrived late', 'Fell far short of my expectations', 'Really disappointed with how badly it works', 'Awful value for the price'];
  const filler = ['The box was plain', 'It came in a blue bag', 'Third one I have ordered', 'Used it for a week', 'Bought it as a gift'];
  const rows = ['id,review,sentiment'];
  for (let i = 0; i < 120; i++) {
    const good = i % 2 === 0;
    rows.push([i + 1, `"${pick(good ? positive : negative)}${next() < 0.5 ? '. ' + pick(filler) : ''}."`, good ? 'positive' : 'negative'].join(','));
  }
  return rows.join(nl);
}

await smoke.run(async () => {
  await smoke.goto();
  await smoke.newEmptyProject();
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.locator('input[type="file"][multiple][accept]:not([webkitdirectory])').first().setInputFiles({ name: 'reviews.csv', mimeType: 'text/csv', buffer: Buffer.from(reviewsCsv()) });
  await page.getByText('reviews', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);

  // ── Draw and train the head, as the head-graph smoke does ────────────────
  await page.getByRole('button', { name: 'Model Builder', exact: true }).click();
  await page.getByRole('heading', { name: 'Model Builder', exact: true }).waitFor({ timeout: 60000 });
  await smoke.settle(900, 500);
  await page.getByRole('tab', { name: /^Templates/ }).click();
  await page.getByRole('button', { name: /^Head on a text encoder/ }).first().click();
  await page.waitForSelector('.react-flow__node', { timeout: 15000 });
  await layer('Text input').click();
  await page.getByLabel('Text column', { exact: true }).selectOption('review');
  await layer('Output').click();
  await page.getByRole('complementary', { name: /^Output/ }).getByLabel('Target column', { exact: true }).selectOption('sentiment');
  await page.getByText('no problems', { exact: true }).waitFor({ timeout: 15000 });
  // The encoder's card learns how many numbers it makes of a text, and the runtime says it trains here: Train is on once both are known.
  await layer('Pretrained model').getByText('per text', { exact: true }).waitFor({ timeout: 60000 });
  await page.getByText('Runs in the browser · encoder frozen', { exact: true }).waitFor();

  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  if (await page.getByRole('dialog').getByRole('button', { name: 'Train anyway', exact: true }).count()) await page.getByRole('dialog').getByRole('button', { name: 'Train anyway', exact: true }).click();
  await page.getByRole('tabpanel', { name: /^(Run|Resources|Problems|Code)$/ }).getByRole('log').getByText(/Run complete/).waitFor({ timeout: 420000 });
  await page.getByText(/^Kept my-model/).first().waitFor({ timeout: 30000 });
  await shot('trained');

  // ── Explain: the head is offered, and a text is explained word by word ───
  await page.getByRole('tab', { name: /^Explain/ }).click();
  await page.getByLabel('Text to explain', { exact: true }).waitFor({ timeout: 30000 });
  expectThat((await page.getByText('Head on a text encoder', { exact: false }).count()) > 0, 'The model should be listed as a head on a text encoder.');
  expectThat((await page.getByRole('button', { name: 'Explain with SHAP', exact: true }).count()) === 0, 'A text head is not explained with SHAP on table rows, so that button should not be here.');
  const explain = page.getByRole('button', { name: 'Explain by word', exact: true });
  expectThat(await explain.isDisabled(), 'With no text yet, Explain by word should be off.');
  await shot('explain-empty');

  await page.getByLabel('Text to explain', { exact: true }).fill('Great quality and fast delivery, but the box was plain');
  await explain.click();
  const result = page.getByTestId('word-explanation');
  await result.waitFor({ timeout: 240000 });
  const said = await result.innerText();
  expectThat(/The head says positive/i.test(said), 'The head should call this text positive: ' + said.slice(0, 300));
  const marked = await result.locator('p[aria-label^="The text"] span[title]').evaluateAll(spans => spans.map(s => s.getAttribute('title')));
  expectThat(marked.length === 10, 'Every one of the ten words should be marked with its effect: ' + JSON.stringify(marked));
  const list = await result.getByRole('list', { name: 'Words that moved the answer most' }).innerText().catch(() => '');
  expectThat(list.trim().length > 0, 'The words that moved the answer most should be listed: ' + said.slice(0, 500));
  await shot('explained');

  // ── A negative text moves the other way ─────────────────────────────────
  await page.getByLabel('Text to explain', { exact: true }).fill('Terrible experience, poor quality and it arrived late');
  await explain.click();
  await page.getByText(/The head says negative/i).first().waitFor({ timeout: 120000 });
  await shot('explained-negative');

  // ── What it will not do, said ──────────────────────────────────────────
  await page.getByLabel('Text to explain', { exact: true }).fill('Wonderful');
  expectThat(await explain.isDisabled(), 'One word cannot be explained by leaving words out, so the button should be off.');

  expectThat(smoke.failures.length === 0, 'The page raised errors: ' + smoke.failures.join(' | '));
  console.log('Explain by word: head trained → offered in Explain as a head on a text encoder → a positive text and a negative one explained word by word → one word refused (' + theme + ').');
});
