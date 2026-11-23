// Browser smoke for the second half of Research's OCR work: the page tools (read one page again, correct a page by hand),
// Settings → Research, reading pages with the AI provider (consent, confirmation, the request that is sent), and the Review list that shows the
// line of the page each OCR-read value came from.
//
// Signed-in and provider responses are mocked here; no real credentials or model are used. The scanned PDF (four pages: two scans, a text page, an upside-down page) is made by a one-off vitest file from
// __tests__/helpers/scanFixtures.ts (see the note at the end of this file), and is expected at .research-validation/p2-scan.pdf.
//
//   WSLENV=RESEARCH_TEST_URL:RESEARCH_THEME:OCR_HARNESS RESEARCH_TEST_URL=http://localhost:3011/studio/projects [OCR_HARNESS=1] node.exe scripts/research-ocr-ui-smoke.mjs
import { openSmoke, STUDIO_URL } from './smoke-helpers.mjs';

const PDF = '.research-validation/p2-scan.pdf';
const sent = []; // the page-reading requests the page made, as the server would have seen them

/** What the mocked provider answers for page 1: the learning rate agrees with the local reading, the batch size does not. */
const ANSWER = ['Training details', 'We train the network with the Adam optimizer.', 'The learning rate is 1e-3 and the batch size is 66.', 'Training runs for 50 epochs with dropout 0.5.'].join('\n\n');

const smoke = await openSmoke({
  prefix: 'research-ocr',
  signedIn: true,
  routes: async page => {
    await page.addInitScript(() => {
      if (window.top !== window) return;
      localStorage.setItem('studio:ai:v2', JSON.stringify({ version: 2, profiles: [{ id: 'test', name: 'Mock conformance', provider: 'anthropic', endpoint: 'https://api.anthropic.com', model: 'mock-vision', credentialRef: 'test', rememberKey: true, testedAt: null }], activeProfileId: 'test', preferences: { maxTokens: 1024 }, research: { inheritCopilot: true, maxRequests: 60, maxTokens: 250000, shareImages: false } }));
      localStorage.setItem('studio:credential:test', 'mock-only-key');
    });
    await page.route('**/api/studio/research/ocr', async route => {
      const body = route.request().postDataJSON();
      sent.push(body);
      // The settings test sends a small picture and no hint; a real page comes with the local reading.
      const test = !body.hint && body.image.data.length < 60000;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: test ? 'DLWAY 4271' : ANSWER, provider: 'anthropic', model: 'mock-vision', usage: { inputTokens: 1700, outputTokens: 120, costUsd: null }, requestId: body.requestId, providerRequests: 1 }) });
    });
    // Analysis: one experiment whose learning rate is quoted from the page's text, whatever read it.
    await page.route('**/api/studio/research/task', async route => {
      const request = route.request().postDataJSON();
      const chunks = request.chunks;
      const find = phrase => {
        const chunk = chunks.find(c => c.text.includes(phrase));
        if (!chunk) throw new Error('The mock has no source span for: ' + phrase);
        const start = chunk.start + chunk.text.indexOf(phrase);
        return { documentId: chunk.documentId, documentHash: chunk.documentHash, page: chunk.page, blockId: chunk.blockId, start, end: start + phrase.length, quote: phrase, method: chunk.method };
      };
      const data = { title: 'A scanned classifier', authors: [], experiments: [], facts: [], figures: [], diagnostics: [] };
      const exp = { id: 'classifier', title: 'Scanned MLP', task: 'tabular_classification', inputShape: [4], layout: 'NC', outputId: 'head', output: 'logits', operations: [], datasetName: 'scan-data', datasetVersion: '1', protocol: 'Seeded split', preprocessing: 'Standardization' };
      if (request.stage === 'inventory') data.experiments = [{ ...exp, inputShape: [], outputId: '' }];
      if (request.stage === 'architecture') {
        exp.operations = [
          { id: 'hidden', kind: 'dense', inputs: ['input'], params: [{ name: 'units', valueJson: '8' }, { name: 'bias', valueJson: 'true' }], evidence: [find('We train the network with the Adam optimizer')] },
          { id: 'head', kind: 'dense', inputs: ['hidden'], params: [{ name: 'units', valueJson: '3' }, { name: 'bias', valueJson: 'true' }], evidence: [find('Training runs for 50 epochs')] },
        ];
        data.experiments = [exp];
      }
      if (request.stage === 'training') data.facts = [{ experimentId: 'classifier', path: 'learningRate', valueJson: '0.001', unit: '', evidence: [find('1e-3')] }];
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ requestId: request.requestId, data, provider: 'anthropic', model: 'mock-vision', usage: { inputTokens: 100, outputTokens: 100, costUsd: null }, providerRequests: 1, durationMs: 1 }) });
    });
  },
});
const { page, shot, expectThat } = smoke;
const research = page.locator('main[aria-label="Research"]');
const reader = page.getByRole('complementary', { name: 'Source evidence' });
const row = page.locator('li').filter({ has: page.getByLabel('Role of p2-scan.pdf') });
const stage = name => page.getByRole('navigation', { name: 'Research stages' }).getByRole('button', { name, exact: true });
const step = message => console.log('· ' + message);

await smoke.run(async () => {
  if (process.env.OCR_HARNESS) {
    // /studio checks the refresh token against the database (since 8 Nov 2026), so a mocked sign-in cannot reach it. Without a real test account, copy
    // scripts/research-ocr-harness.page.tsx.template to app/ocr-harness/page.tsx for the run (it mounts the same Research view and settings cards, with no sign-in gate)
    // and delete it afterwards.
    await page.goto(new URL('/ocr-harness', STUDIO_URL).href);
  } else {
    await smoke.goto();
    await page.getByRole('button', { name: 'New Project', exact: true }).click();
    await page.getByRole('button', { name: 'From research papers', exact: true }).click();
  }
  await page.getByRole('heading', { name: 'Research', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'New research', exact: true }).click();

  // ── The scanned PDF is read on this device, automatically ────────────────────────────
  await page.getByLabel('Choose PDFs', { exact: true }).setInputFiles([PDF]);
  await row.getByText(/^OCR \d+%$/).waitFor({ timeout: 120000 });
  step('the scanned pages were read automatically: ' + (await row.getByText(/^OCR \d+%$/).textContent()));
  await page.getByLabel('Role of p2-scan.pdf').selectOption('primary');
  await shot('1-sources');

  // ── Page tools in the reader ─────────────────────────────────────────────────────────
  await row.getByRole('button', { name: 'Inspect text', exact: true }).click();
  await reader.getByText(/Read by OCR \(English, \d+ dpi, mean confidence \d+%\)/).waitFor({ timeout: 30000 });
  step('the reader says how page 1 was read');
  const text1 = await reader.innerText();
  expectThat(/learning rate is 1e-3|learning rate is le-3/i.test(text1), 'The OCR text of page 1 is not in the reader: ' + text1.slice(0, 400));
  const next = () => reader.getByRole('button', { name: 'Next page', exact: true }).click();
  const previous = () => reader.getByRole('button', { name: 'Previous page', exact: true }).click();
  await next();
  await reader.getByText('page 2 of 4').waitFor();
  await next();
  await reader.getByText('page 3 of 4').waitFor();
  // A page with a good text layer says nothing alarming, and can still be read with OCR on request.
  expectThat(!(await reader.innerText()).includes('garbled'), 'A text page was called garbled.');
  await reader.getByRole('button', { name: 'Run OCR on this page', exact: true }).click();
  await reader.getByRole('group', { name: 'OCR options for this page' }).getByText(/replaces its text/).waitFor();
  step('options for reading a page that was not flagged: language, resolution, turn');
  await reader.getByRole('group', { name: 'OCR options for this page' }).getByRole('button', { name: 'Cancel', exact: true }).click();

  // A page that went into the scanner upside down: read as it is, nothing sensible comes out; turned, it is read.
  await next();
  await reader.getByText('page 4 of 4').waitFor();
  await reader.getByText(/Read by OCR \(English/).waitFor({ timeout: 120000 });
  expectThat(!/dropout rate is 0\.25/i.test(await reader.innerText()), 'An upside-down page was read without being turned.');
  await reader.getByRole('button', { name: 'Read again with OCR', exact: true }).click();
  const sideways = reader.getByRole('group', { name: 'OCR options for this page' });
  await sideways.getByText('Turn the page').locator('select').selectOption('180');
  await sideways.getByRole('button', { name: 'Read this page', exact: true }).click();
  await reader.getByText(/dropout rate is 0\.25 in every layer/i).waitFor({ timeout: 120000 });
  step('an upside-down page was read once it was turned 180°');
  await previous();
  await previous();
  await previous();
  await reader.getByText('page 1 of 4').waitFor();

  // ── Correct a page by hand ───────────────────────────────────────────────────────────
  await reader.getByRole('button', { name: 'Edit text', exact: true }).click();
  const editor = reader.getByLabel(/^Text of block \d+$/);
  const blocks = await editor.count();
  let target = -1;
  for (let i = 0; i < blocks; i++) if (/learning rate/i.test(await editor.nth(i).inputValue())) target = i;
  expectThat(target >= 0, 'No block of page 1 mentions the learning rate.');
  await editor.nth(target).fill('The learning rate is 1e-3 and the batch size is 64.');
  await reader.getByRole('button', { name: 'Save page text', exact: true }).click();
  await reader.getByText('typed', { exact: true }).first().waitFor({ timeout: 30000 });
  await reader.getByText('Corrected by hand.', { exact: true }).waitFor();
  await row.getByText(/corrected · 1 page/).waitFor();
  step('a corrected block became supplied text on page 1, and the source says so');
  await shot('2-edited');

  // ── Take the PDF's own text back, then read the page again with OCR ──────────────────
  await reader.getByRole('button', { name: "Use the PDF's own text", exact: true }).click();
  await reader.getByRole('button', { name: "Use the PDF's text", exact: true }).click();
  await reader.getByText(/only \d+ characters of text/).waitFor({ timeout: 60000 });
  step("page 1 is back to the PDF's own text, flagged as a scan again");
  await reader.getByRole('button', { name: 'Run OCR on this page', exact: true }).click();
  const options = reader.getByRole('group', { name: 'OCR options for this page' });
  await options.getByRole('button', { name: 'Read this page', exact: true }).click();
  await reader.getByText(/Read by OCR \(English/).waitFor({ timeout: 120000 });
  step('page 1 was read again with OCR from the page tools');
  await reader.getByRole('button', { name: 'Close', exact: true }).click();

  // ── Settings → Research is shared with the Sources screen ────────────────────────────
  await row.getByRole('button', { name: 'Read with AI provider…', exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByText('Sending page images is off. Allow it in Settings → Research first.').waitFor({ timeout: 30000 });
  expectThat(await dialog.getByRole('button', { name: /^Send .* and read$/ }).isDisabled(), 'The dialog let a run be confirmed while page images are not allowed.');
  expectThat(sent.length === 0, 'A page image was sent before it was allowed.');
  step('with page images off the dialog cannot be confirmed, and nothing was sent');
  await shot('3-dialog-blocked');
  await dialog.getByRole('button', { name: 'Open Settings', exact: true }).click();
  await page.getByRole('heading', { name: 'Scanned papers (OCR)', exact: true }).waitFor({ timeout: 30000 });
  const auto = page.getByRole('switch', { name: 'Read scanned pages automatically', exact: true });
  expectThat((await auto.getAttribute('aria-checked')) === 'true', 'Automatic OCR should start on.');
  await auto.click();
  await page.getByText(/Off\. Scanned pages wait until you choose Run OCR/).waitFor();
  await page.getByRole('checkbox', { name: 'German' }).check();
  await page.getByText(/Reading now in:.*English \+ German/).waitFor();
  await page.getByRole('checkbox', { name: 'German' }).uncheck();
  await page.getByRole('button', { name: 'Test image input', exact: true }).click();
  await page.getByText('The model read the test image. No paper content was sent.').waitFor({ timeout: 30000 });
  expectThat(sent.length === 1 && !sent[0].hint, 'The image test should have sent one small picture and no hint.');
  step('the image test sent a picture made by DLWAY, and the connection remembers that the model reads it');
  await page.getByRole('switch', { name: 'Allow sending page images to your AI provider' }).click();
  await page.getByText(/On\. Nothing is sent until you choose pages and confirm each run/).waitFor();
  await shot('4-settings');

  // ── Back in Research: the Sources switch followed the Settings one ───────────────────
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await research.getByRole('switch', { name: 'Read scanned pages automatically', exact: true }).waitFor({ timeout: 30000 });
  expectThat((await research.getByRole('switch', { name: 'Read scanned pages automatically', exact: true }).getAttribute('aria-checked')) === 'false', 'The Sources switch did not follow Settings.');
  await research.getByRole('switch', { name: 'Read scanned pages automatically', exact: true }).click();

  // ── Read page 1 with the AI provider ─────────────────────────────────────────────────
  await row.getByRole('button', { name: 'Inspect text', exact: true }).click();
  await reader.getByRole('button', { name: 'Read with AI provider…', exact: true }).click();
  const confirm = page.getByRole('alertdialog');
  await confirm.getByText(/1 request and up to about/).waitFor({ timeout: 30000 });
  await confirm.getByText('Page 1', { exact: true }).waitFor();
  expectThat(await confirm.getByRole('checkbox').first().isChecked(), 'Page 1 was chosen from its own page tools and should be selected.');
  await shot('5-dialog');
  await confirm.getByRole('button', { name: /^Send 1 page and read$/ }).click();
  await reader.getByText('AI read', { exact: true }).first().waitFor({ timeout: 60000 });
  const request = sent.at(-1);
  expectThat(request.image.mime === 'image/jpeg' && request.image.data.startsWith('/9j/'), 'The page was not sent as a JPEG.');
  expectThat(request.image.data.length > 5000 && request.image.data.length < 3_000_000, 'The page image has an odd size: ' + request.image.data.length);
  expectThat(/learning rate/i.test(request.hint), 'The local reading was not sent as the hint: ' + request.hint.slice(0, 200));
  expectThat(request.page === 1 && request.connection.model === 'mock-vision', 'The request names the wrong page or model.');
  step(`one request was sent: a ${Math.round(request.image.data.length / 1024)} KB JPEG of page 1 with ${request.hint.length} characters of local reading`);
  await reader.getByText(/Read from the page image by mock-vision.*numbers did not appear in the local OCR reading/).waitFor({ timeout: 30000 });
  step("the page says it was read by the model, and how many numbers differed from OCR's reading");
  await row.getByText(/AI read · 1 page/).waitFor();
  await shot('6-vision');
  await reader.getByRole('button', { name: 'Close', exact: true }).click();

  // ── Analysis, and the Review list with the page crop ─────────────────────────────────
  await research.getByRole('button', { name: 'Analyze sources', exact: true }).click();
  await stage('Review').click({ timeout: 120000 });
  await page.getByRole('heading', { name: 'Check against the page', exact: true }).waitFor({ timeout: 120000 });
  const item = page.getByRole('listitem').filter({ hasText: /Learning rate/ }).first();
  const canvas = item.getByLabel(/^Page 1, the line this value was read from$/);
  await canvas.waitFor({ state: 'visible', timeout: 60000 });
  const box = await canvas.boundingBox();
  expectThat(box && box.width > 150 && box.height > 15, 'The page crop has no size: ' + JSON.stringify(box));
  const painted = await canvas.evaluate(element => {
    const context = element.getContext('2d');
    const { data } = context.getImageData(0, 0, element.width, element.height);
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 90 && data[i + 1] < 90 && data[i + 2] < 90) dark++;
    return { width: element.width, height: element.height, dark };
  });
  expectThat(painted.dark > 200, 'The crop shows no text: ' + JSON.stringify(painted));
  step(`the Review list cuts the cited line out of the page (${painted.width}×${painted.height} px, ${painted.dark} dark pixels)`);
  await shot('7-review');
  await item.getByRole('button', { name: 'Confirm', exact: true }).click();
  await page.getByText(/Value confirmed against its page/).waitFor({ timeout: 30000 });
  step('the value was confirmed');

  console.log('Research OCR: page tools, hand corrections, Settings → Research, AI-provider reading with consent, and page crops in Review passed.');
  console.log('Page errors: ' + JSON.stringify(smoke.failures));
  expectThat(!smoke.failures.length, 'The page raised errors.');
}, { dumpPage: true });

// The scanned PDF (four pages: two scans, a text page, an upside-down page) is made by a one-off vitest file (put it in __tests__, run it with
// the usual vitest command, delete it):
//   import { writeFileSync } from "node:fs";
//   import { createCanvas } from "@napi-rs/canvas";
//   import { buildPdf, scanJpeg, proseLines, renderTextPage } from "./helpers/scanFixtures";
//   it("writes the smoke's scanned PDF", async () => {
//     const banner = ["Authorized licensed use limited to: Test University. Downloaded on January 1, 2026 from IEEE Xplore. Restrictions apply."];
//     const one = await scanJpeg(200, ["Training details", "We train the network with the Adam optimizer.", "The learning rate is 1e-3 and the batch size is 64.", "Training runs for 50 epochs with dropout 0.5."]);
//     const two = await scanJpeg(200, ["Evaluation", "Accuracy is reported on a held out test split of 20 percent.", "The seed is 42 for every run."]);
//     // Page 4 went into the scanner upside down.
//     const upright = renderTextPage(200, ["Upside down scan", "The dropout rate is 0.25 in every layer.", "Weight decay is 0.0001 for all runs."]).canvas;
//     const turned = createCanvas(upright.width, upright.height);
//     const context = turned.getContext("2d");
//     context.fillStyle = "#fff"; context.fillRect(0, 0, turned.width, turned.height);
//     context.translate(turned.width, turned.height); context.rotate(Math.PI);
//     context.drawImage(upright, 0, 0);
//     const four = { jpeg: await turned.encode("jpeg", 80), width: turned.width, height: turned.height };
//     writeFileSync(".research-validation/p2-scan.pdf", Buffer.from(buildPdf([{ image: one, lines: banner, fontSize: 8 }, { image: two }, { lines: proseLines(20) }, { image: four }])));
//   });
