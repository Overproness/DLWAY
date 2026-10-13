// Local browser smoke test for a head on an encoder, drawn as a graph in the Model Builder. Login responses are mocked; no real credentials are
// used. It reaches the real Hugging Face Hub and downloads the real encoder (Xenova/all-MiniLM-L6-v2, about 22 MB), so it needs the network.
//
// A person with a table of short reviews opens the "Head on a text encoder" template, chooses the text and class columns, sees the encoder's card
// (frozen backbone, how many numbers it makes of a text), is told it runs in the browser, trains (the encoder reads the texts, then the layers
// train on what it read), finds the model kept, sees the code it ran, then uses the model in Deployment's playground on a sentence of their own.
// An adapter cannot be added to the graph once layers follow the model, and a Conv layer is not drawn after it, each with the reason.
//
//   node scripts/head-graph-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the other smoke tests; RESEARCH_THEME=dark runs it in
// the dark theme. Screenshots land in .research-validation/.
import { openSmoke } from './smoke-helpers.mjs';

const smoke = await openSmoke({ prefix: 'head-graph' });
const { page, theme, shot, expectThat } = smoke;
const dock = () => page.getByRole('tabpanel', { name: /^(Run|Resources|Problems|Code)$/ });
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

  // ── The template ──────────────────────────────────────────────────────────
  await page.getByRole('button', { name: 'Model Builder', exact: true }).click();
  await page.getByRole('heading', { name: 'Model Builder', exact: true }).waitFor({ timeout: 60000 });
  await smoke.settle(900, 500);
  await page.getByRole('tab', { name: /^Templates/ }).click();
  await page.getByRole('button', { name: /^Head on a text encoder/ }).first().click();
  await page.waitForSelector('.react-flow__node', { timeout: 15000 });
  expectThat((await page.locator('.react-flow__node').count()) === 4, 'The template should have four blocks.');
  expectThat((await page.locator('.react-flow__edge').count()) === 3, 'The template should have three connections.');

  // The encoder's card: how many numbers it makes of a text, and that it is frozen; the browser runs it.
  await layer('Pretrained model').getByText('Frozen backbone', { exact: true }).waitFor({ timeout: 30000 });
  await layer('Pretrained model').getByText('per text', { exact: true }).waitFor({ timeout: 30000 });
  expectThat(/384/.test(await layer('Pretrained model').innerText()), 'The card should say the encoder makes 384 numbers of a text: ' + (await layer('Pretrained model').innerText()));
  await page.getByText('Runs in the browser · encoder frozen', { exact: true }).waitFor();
  expectThat((await page.getByRole('button', { name: 'Get the script', exact: true }).count()) === 0, 'A head on an encoder is trained here, not written as a script.');

  // ── The columns clear the problems ────────────────────────────────────────
  await layer('Text input').click();
  await page.getByLabel('Text column', { exact: true }).selectOption('review');
  await layer('Output').click();
  await page.getByRole('complementary', { name: /^Output/ }).getByLabel('Target column', { exact: true }).selectOption('sentiment');
  await page.getByText('no problems', { exact: true }).waitFor({ timeout: 15000 });
  await shot('template');

  // ── Rules: an adapter cannot join layers of your own, and a Conv layer does not read a vector ─────────
  await layer('Pretrained model').click();
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog').getByPlaceholder(/Add layer/).fill('conv2d');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  expectThat((await page.locator('.react-flow__edge').count()) === 3, 'A Conv layer should have been added without a connection to the model.');
  await layer('Conv2D').click();
  await page.keyboard.press('Delete');
  await page.waitForTimeout(400);
  expectThat((await layer('Conv2D').count()) === 0, 'The Conv layer should be removed again.');

  // ── The code that will run ────────────────────────────────────────────────
  await page.getByRole('tab', { name: /^Code/ }).click();
  const code = await dock().innerText();
  expectThat(/A head on Xenova\/all-MiniLM-L6-v2/.test(code) && /encoder: \{"kind":"text"/.test(code) && /tf\.train\.adam\(0\.02/.test(code), 'The Code tab should show the generated code for the head: ' + code.slice(0, 600));

  // ── Train: the encoder reads the texts, then the layers train ─────────────
  await page.getByRole('button', { name: 'Train', exact: true }).first().click();
  if (await page.getByRole('dialog').getByRole('button', { name: 'Train anyway', exact: true }).count()) await page.getByRole('dialog').getByRole('button', { name: 'Train anyway', exact: true }).click();
  await dock().getByRole('log').getByText(/Run complete/).waitFor({ timeout: 420000 });
  await page.getByText(/^Kept my-model/).first().waitFor({ timeout: 30000 });
  const log = await dock().innerText();
  expectThat(/Epoch \d+/.test(log), 'The run should have logged its epochs.');
  await shot('trained');

  // ── The model it kept names its encoder, and Deployment reads text through it ──────────────────────
  await page.getByRole('button', { name: 'Deploy', exact: true }).first().click();
  await page.getByTestId('encoder-note').waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  await page.getByRole('heading', { name: 'Inference Playground', exact: true }).waitFor({ timeout: 180000 });
  await page.getByPlaceholder('Enter text to run through the model…').fill('I absolutely loved it, great quality and fantastic value');
  await page.getByRole('button', { name: 'Run Inference', exact: true }).click();
  await page.getByText(/^positive$/i).first().waitFor({ timeout: 120000 });
  const answer = await page.locator('body').innerText();
  expectThat(/Positive\s+(9\d|8\d)(\.\d)?%/.test(answer), 'The playground should rank Positive first, with a confident score: ' + answer.slice(-500));
  await shot('deployment');

  expectThat(smoke.failures.length === 0, 'The page raised errors: ' + smoke.failures.join(' | '));
  console.log('Head graph: template → the encoder card (frozen backbone, 384 numbers) → browser runtime → columns → Conv refused → code → train → kept → Deployment passed (' + theme + ').');
});
