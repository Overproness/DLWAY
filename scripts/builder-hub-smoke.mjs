// Local browser smoke test for a Hugging Face fine-tune drawn in the Model Builder. Login responses are
// mocked and the Hub is stubbed; no real credentials are used and nothing leaves the machine.
//
// A person with no project folder loads the Hugging Face template onto the canvas, chooses the model's
// columns, reads the sizes on the cards, edits a block and sees the script change, takes the script from
// the Code tab — and opens the same fine-tune from the Fine-Tune screen as a graph.
//
//   node scripts/builder-hub-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser; RESEARCH_THEME=dark
// runs it in the dark theme. Screenshots land in .research-validation/.
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const theme = process.env.RESEARCH_THEME === 'dark' ? 'dark' : 'light';
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: theme });
await context.addCookies([{ name: 'dlway_refresh', value: 'local-ui-test', domain: 'localhost', path: '/' }]);
const page = await context.newPage();
await page.addInitScript(mode => { window.showDirectoryPicker = async () => { throw new DOMException('Test uses browser storage', 'AbortError'); }; try { localStorage.setItem('theme', mode); } catch { /* storage may be unavailable */ } }, theme);
await page.route('**/api/auth/**', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ authenticated: false, error: 'signed out' }) }));
await page.route('**/api/user/me', route => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
const cors = { 'access-control-allow-origin': '*' };
const json = body => route => route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
// The Hub: a search, one model's page, and its config.json. DistilBERT's real sizes.
await page.route('https://huggingface.co/api/models**', json([
  { id: 'google-bert/bert-base-uncased', pipeline_tag: 'fill-mask', downloads: 90000000, likes: 2000, tags: [], gated: false },
  { id: 'distilbert/distilbert-base-uncased', pipeline_tag: 'fill-mask', downloads: 12000000, likes: 700, tags: [], gated: false },
]));
await page.route('https://huggingface.co/api/models/**', json({ id: 'distilbert/distilbert-base-uncased', pipeline_tag: 'fill-mask', tags: ['transformers', 'license:apache-2.0'], safetensors: { total: 66955010 }, config: { model_type: 'distilbert' }, gated: false }));
await page.route('https://huggingface.co/**/resolve/main/config.json', json({ model_type: 'distilbert', n_layers: 6, dim: 768, hidden_dim: 3072, n_heads: 12 }));
const failures = [];
page.on('pageerror', error => failures.push(error.message));
page.on('console', message => { if (message.type() === 'error' && !/401|Unauthorized|Failed to load resource/.test(message.text())) console.log('Browser console: ' + message.text().slice(0, 300)); });

const shot = name => page.screenshot({ path: `.research-validation/builder-hub-${name}${theme === 'dark' ? '-dark' : ''}.png` });
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const dock = () => page.getByRole('tabpanel', { name: /^(Run|Resources|Problems|Code)$/ });
const layer = title => page.locator('.react-flow__node', { hasText: title });
const nl = String.fromCharCode(10);

function reviewsCsv() {
  const rows = ['review,sentiment'];
  for (let i = 0; i < 60; i++) rows.push(`${i % 2 ? 'a lovely product that works well' : 'a poor product that broke quickly'} number ${i},${i % 2 ? 'positive' : 'negative'}`);
  return rows.join(nl);
}

try {
  await page.goto(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio/projects');
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await page.getByRole('dialog').getByRole('button').filter({ hasText: /empty|blank/i }).first().click();
  await page.getByRole('button', { name: 'Model Builder', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.locator('input[type="file"][multiple][accept]:not([webkitdirectory])').first().setInputFiles({ name: 'reviews.csv', mimeType: 'text/csv', buffer: Buffer.from(reviewsCsv()) });
  await page.getByText('reviews', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);

  // ── The template: five blocks, a model that is frozen, and what the adapter trains ──
  await page.getByRole('button', { name: 'Model Builder', exact: true }).click();
  await page.getByRole('heading', { name: 'Model Builder', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: /^Hugging Face text classifier/ }).first().click();
  await page.waitForSelector('.react-flow__node', { timeout: 15000 });
  expectThat((await page.locator('.react-flow__node').count()) === 5, 'The template should have five blocks.');
  expectThat((await page.locator('.react-flow__edge').count()) === 4, 'The template should have four connections.');
  await layer('Pretrained model').getByText('parameters', { exact: true }).waitFor({ timeout: 20000 });
  expectThat(/6[67](\.\d)?M/.test(await layer('Pretrained model').innerText()), 'The model card should give its size.');
  await layer('Pretrained model').getByText('Frozen backbone', { exact: true }).waitFor();
  await layer('LoRA adapter').getByText(/% trainable/).waitFor({ timeout: 20000 });
  const adapterCard = await layer('LoRA adapter').innerText();
  expectThat(/\d+(\.\d+)?[kKM]/.test(adapterCard) && /% trainable/.test(adapterCard), 'The adapter card should say what it trains, and its share: ' + adapterCard);
  // The runtime control says the browser is not for this graph; Train is a way to the script instead.
  await page.getByText('Browser unavailable · script', { exact: true }).waitFor();
  expectThat((await page.getByRole('button', { name: 'Train', exact: true }).count()) === 0, 'A Hugging Face graph has no Train button.');
  await shot('template');

  // ── Choosing the columns clears the problems ──────────────────────────────
  await layer('Text input').click();
  await page.getByLabel('Text column', { exact: true }).selectOption('review');
  await layer('Output').click();
  await page.getByRole('complementary', { name: /^Output/ }).getByLabel('Target column', { exact: true }).selectOption('sentiment');
  await page.getByText('no problems', { exact: true }).waitFor({ timeout: 10000 });

  // ── The script, in the Code tab, and what editing a block does to it ───────
  await page.getByRole('button', { name: 'Get the script', exact: true }).click();
  const code = dock();
  await code.getByRole('button', { name: 'Add to project', exact: true }).waitFor({ timeout: 15000 });
  await code.getByRole('button', { name: /Notebook/ }).waitFor();
  await code.getByRole('button', { name: 'Download .zip', exact: true }).waitFor();
  let script = await code.locator('pre code').first().innerText();
  expectThat(/MODEL_ID = "distilbert\/distilbert-base-uncased"/.test(script) && /LABEL_COLUMN = "sentiment"/.test(script) && /TEXT_COLUMN = "review"/.test(script), 'The script should name the model and the columns.');
  expectThat(/target_modules=\["q_lin","v_lin"\]/.test(script), 'The adapter should be put on the architecture\'s attention layers.');
  expectThat(/num_train_epochs=3/.test(script), 'The template runs 3 epochs.');
  await layer('LoRA adapter').click();
  await page.getByLabel('Rank (r)', { exact: true }).fill('16');
  await page.waitForTimeout(900);
  script = await code.locator('pre code').first().innerText();
  expectThat(/r=16, lora_alpha=16/.test(script), 'Editing the adapter should change the script: ' + script.slice(script.indexOf('LoraConfig'), script.indexOf('LoraConfig') + 120));
  await page.getByLabel('Rank (r)', { exact: true }).fill('8');
  await shot('script');

  // ── Searching the Hub from the model's own settings ───────────────────────
  await layer('Pretrained model').click();
  await page.getByRole('button', { name: 'Search the Hub', exact: true }).click();
  await page.getByPlaceholder('Search Hugging Face models…').fill('bert');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('button', { name: /google-bert\/bert-base-uncased/ }).click();
  await page.waitForFunction(() => document.querySelector('input[aria-label="Hub model"]')?.value === 'google-bert/bert-base-uncased', null, { timeout: 5000 });
  await layer('Pretrained model').getByText('google-bert/bert-base-uncased').waitFor();
  await page.getByLabel('Hub model', { exact: true }).fill('distilbert/distilbert-base-uncased');

  // ── Refused: an ordinary layer cannot follow the model ────────────────────
  await layer('Task head').click();
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog').getByPlaceholder(/Add layer/).fill('dense');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  const dense = layer('Dense');
  expectThat((await dense.count()) === 1, 'The Dense layer should have been added.');
  expectThat((await page.locator('.react-flow__edge').count()) === 4, 'It should have been added without a connection to the Task head.');
  await page.getByText(/is an ordinary layer, and cannot be part of a Hugging Face model/).first().waitFor({ timeout: 10000 }).catch(() => {});
  await page.getByRole('tab', { name: /^Problems/ }).click();
  await dock().getByText(/Dense is an ordinary layer, and cannot be part of a Hugging Face model/).waitFor({ timeout: 10000 });
  await shot('refused');

  // ── From the Fine-Tune screen, the same fine-tune as a graph ──────────────
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).click();
  await page.getByRole('heading', { name: 'Fine-Tune', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('navigation', { name: 'Fine-tuning runs' }).getByRole('button', { name: 'New fine-tune', exact: true }).click();
  await page.getByRole('tab', { name: 'Hugging Face Hub', exact: true }).click();
  await page.getByPlaceholder('Search Hugging Face models…').fill('distilbert');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('button', { name: /distilbert\/distilbert-base-uncased/ }).click();
  const options = await page.getByLabel('Dataset', { exact: true }).locator('option').allInnerTexts();
  await page.getByLabel('Dataset', { exact: true }).selectOption({ label: options.find(text => /reviews/.test(text)) });
  await page.getByRole('heading', { name: 'Script settings', exact: true }).waitFor();
  await page.getByLabel('Label column', { exact: true }).selectOption('sentiment');
  await page.getByRole('button', { name: 'Open as a graph', exact: true }).click();
  await page.getByRole('heading', { name: 'Model Builder', exact: true }).waitFor({ timeout: 30000 });
  await layer('Pretrained model').getByText('distilbert/distilbert-base-uncased').waitFor({ timeout: 15000 });
  expectThat((await page.locator('.react-flow__node').count()) === 5, 'The graph from Fine-Tune should have five blocks.');
  await layer('Text input').getByText('review').waitFor();
  await page.getByText('no problems', { exact: true }).waitFor({ timeout: 10000 });
  await shot('from-fine-tune');

  console.log('Hugging Face graph: template → sizes on the cards (frozen backbone, adapter share) → columns → script (Code tab, bundle) → edit a block → Hub search → ordinary layer refused → opened from Fine-Tune as a graph passed.');
} finally {
  await browser.close();
  console.log('Page errors:', JSON.stringify([...new Set(failures)]));
}
