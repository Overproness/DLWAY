// Local browser smoke test for tuning a head on a Hugging Face encoder, in the browser. Login responses are mocked; no real credentials
// are used. It reaches the real Hugging Face Hub and downloads the real encoder (Xenova/all-MiniLM-L6-v2, about 22 MB), so it needs the
// network, and the first run takes a minute.
//
// A person with no project folder adds a table of short reviews, chooses a Hugging Face encoder, is told it can run here, tunes a
// head on it (the encoder is downloaded, the rows are read with it, a small classifier is trained), sees it set against always answering
// the most common class, reloads and finds the run and the model again, and uses the model in Deployment's playground on a sentence of
// their own, which the encoder reads first.
//
//   node scripts/head-tune-ui-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the other smoke tests; RESEARCH_THEME=dark
// runs it in the dark theme. Screenshots land in .research-validation/.
import { openSmoke } from './smoke-helpers.mjs';

const smoke = await openSmoke({ prefix: 'head-tune' });
const { page, theme, shot, expectThat } = smoke;

const origin = new URL(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio/projects').origin;

const nl = String.fromCharCode(10);

/** 120 short reviews, two classes, with enough variety that the head has something to learn. */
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

  // ── A table of reviews ────────────────────────────────────────────────────
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.locator('input[type="file"][multiple][accept]:not([webkitdirectory])').first().setInputFiles({ name: 'reviews.csv', mimeType: 'text/csv', buffer: Buffer.from(reviewsCsv()) });
  await page.getByText('reviews', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);

  // ── Choose an encoder from the Hub ────────────────────────────────────────
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).click();
  await page.getByRole('heading', { name: 'Fine-Tune', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Hugging Face Hub', exact: true }).click();
  await page.getByRole('button', { name: 'Xenova/all-MiniLM-L6-v2', exact: true }).click();
  await page.getByText('Can be an encoder here.').waitFor({ timeout: 30000 });
  const modeCard = page.getByRole('heading', { name: 'What to do with it', exact: true });
  await modeCard.waitFor();
  await page.getByText(/The encoder reads each text once, here in the browser/).waitFor();

  // The data: the columns are suggested, and the checks say how the rows are used.
  await page.getByLabel('Dataset', { exact: true }).selectOption({ label: (await page.getByLabel('Dataset', { exact: true }).locator('option').allInnerTexts()).find(text => /reviews/.test(text)) });
  expectThat(await page.getByLabel('Text column', { exact: true }).inputValue() === 'review', 'The text column should be suggested: the longest text.');
  expectThat(await page.getByLabel('Class column', { exact: true }).inputValue() === 'sentiment', 'The class column should be suggested.');
  await page.getByText(/2 classes: negative, positive/).waitFor();
  const checks = page.getByRole('list', { name: 'Checks' });
  await checks.getByText(/held out at random from every class/).waitFor();
  const start = page.getByRole('button', { name: 'Tune the head', exact: true });
  expectThat(await start.isEnabled(), 'Tune the head should be on once an encoder and a dataset fit.');
  await page.getByLabel('Name of the tuned model', { exact: true }).fill('review-head');
  await shot('setup');

  // ── The same head, drawn as a graph on the Model Builder's canvas, and back ─────────────────────────
  await page.getByRole('button', { name: 'Open as a graph', exact: true }).click();
  await page.getByRole('heading', { name: 'Model Builder', exact: true }).waitFor({ timeout: 60000 });
  await page.waitForSelector('.react-flow__node', { timeout: 15000 });
  expectThat((await page.locator('.react-flow__node').count()) === 4, 'The head should be drawn as four blocks: the text, the encoder, one layer, the Output.');
  await page.locator('.react-flow__node', { hasText: 'Text input' }).getByText('review', { exact: true }).waitFor();
  await page.locator('.react-flow__node', { hasText: 'Pretrained model' }).getByText('Frozen backbone', { exact: true }).waitFor({ timeout: 30000 });
  await page.getByText('Runs in the browser · encoder frozen', { exact: true }).waitFor();
  await page.getByText('no problems', { exact: true }).waitFor({ timeout: 15000 });
  await smoke.settle(900, 500);
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).click();
  await page.getByRole('heading', { name: 'What it learns from', exact: true }).waitFor({ timeout: 30000 });

  // ── Tune the head: download, read, train ──────────────────────────────────
  await start.click();
  await page.getByRole('heading', { name: 'review-head', exact: true }).waitFor({ timeout: 30000 });
  await page.getByText('finished', { exact: true }).waitFor({ timeout: 420000 });
  await page.getByRole('heading', { name: 'Result', exact: true }).waitFor();
  await page.getByText(/was only read, never changed/).waitFor();
  await page.getByText('Validation accuracy', { exact: true }).waitFor();
  await page.getByText(/better than always answering the most common class/).first().waitFor();
  const facts = await page.locator('dl').first().innerText();
  expectThat(/Encoder/.test(facts) && /384 numbers per text/.test(facts) && /quantized \(q8\)/.test(facts), 'The result should say which encoder, how many numbers and what precision: ' + facts);
  expectThat(/a linear probe/.test(await page.locator('body').innerText()), 'The settings should say it is a linear probe.');
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.waitForTimeout(400);
  await shot('result');
  await page.setViewportSize({ width: 1440, height: 1000 });
  const confusion = await page.getByRole('table', { name: /Tuned model on the validation rows/ }).innerText();
  expectThat(/negative/.test(confusion) && /positive/.test(confusion), 'The confusion matrix should name the classes: ' + confusion);

  // ── Reload: the run and the model are still there ────────────────────────
  await page.waitForTimeout(1200);
  await page.goto(new URL('/studio/fine-tune', origin).href);
  await page.getByRole('heading', { name: 'Fine-Tune', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('navigation', { name: 'Fine-tuning runs' }).getByRole('button', { name: /^review-head/ }).click();
  await page.getByRole('heading', { name: 'Result', exact: true }).waitFor();
  await page.getByText(/A head on Xenova\/all-MiniLM-L6-v2/).waitFor();
  // A head is tuned again by choosing the encoder again: there is no "tune this model again".
  expectThat(await page.getByRole('button', { name: 'Tune this model again', exact: true }).count() === 0, 'A head model should not offer to be tuned again like a project model.');

  // ── Use it in Deployment: the encoder reads the sentence, the head answers ─
  await page.getByRole('button', { name: 'Use in Deployment', exact: true }).click();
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
  console.log('Head-tune smoke test passed (' + theme + ').');
});
