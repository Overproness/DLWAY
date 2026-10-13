// Local browser smoke test for a LoRA run on an attached kernel (Fine-Tune, Hugging Face Hub, "Write a LoRA script", "Run it on a kernel").
// Login responses are mocked and the Hub's search is stubbed; the Jupyter server, its Python, the model download and the training are real.
// It needs a Jupyter server the browser can reach, with PyTorch, transformers, peft and datasets installed (anything missing is installed by the
// run itself), and it reaches the real Hugging Face Hub to download a small model (4M parameters), so it needs the network.
//
// A person with a table of short reviews chooses a small model on the Hub and the LoRA script, attaches the kernel from the header menu, sees
// what the kernel is like, sends the data and starts. The run is watched: its stages, its epochs, its loss. When it ends the adapter is in the
// project, downloaded as a zip and found to hold the weights and the README. A second run is stopped part-way and keeps its best epoch. A
// third is left by reloading the page, and picked up again: it was never stopped, since it is a process of its own. The first run's files
// are then removed from the kernel.
//
//   jupyter server --no-browser --ServerApp.token=dlwaytest --ServerApp.allow_origin=http://localhost:3010 --ServerApp.disable_check_xsrf=True
//   KERNEL_URL="http://localhost:8899/?token=dlwaytest" node scripts/kernel-lora-smoke.mjs
//
// KERNEL_URL is required (the test says so and exits when it is missing); KERNEL_MODEL names another small Hub model. RESEARCH_TEST_URL /
// RESEARCH_BROWSER_PATH / RESEARCH_THEME work as for the other smoke tests. Screenshots land in .research-validation/.
import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { openSmoke } from './smoke-helpers.mjs';

const kernelUrl = process.env.KERNEL_URL;
if (!kernelUrl) {
  console.log('Skipped: set KERNEL_URL to a Jupyter server URL with its token (see the top of this file).');
  process.exit(0);
}
const model = process.env.KERNEL_MODEL ?? 'google/bert_uncased_L-2_H-128_A-2';

const smoke = await openSmoke({
  prefix: 'kernel-lora',
  routes: async page => {
    const cors = { 'access-control-allow-origin': '*' };
    await page.route('https://huggingface.co/api/models**', route => {
      const { pathname } = new URL(route.request().url());
      const body = pathname === '/api/models'
        ? [{ id: model, pipeline_tag: 'text-classification', downloads: 900000, likes: 40, tags: [], gated: false }]
        : { id: model, pipeline_tag: 'text-classification', tags: ['transformers', 'license:apache-2.0'], safetensors: { total: 4385920 }, config: { model_type: 'bert' }, gated: false };
      return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
    });
  },
});
const { page, theme, shot, expectThat } = smoke;
const nl = String.fromCharCode(10);

function reviewsCsv() {
  const good = ['I loved it', 'Great quality and fast delivery', 'Wonderful would buy again', 'Works really well', 'Fantastic value'];
  const bad = ['I regret buying this', 'Terrible quality and late', 'Awful would not recommend', 'Broke after a day', 'Really disappointed'];
  const rows = ['review,sentiment'];
  for (let i = 0; i < 80; i++) rows.push(i % 2 ? `${good[i % 5]} number ${i},positive` : `${bad[i % 5]} number ${i},negative`);
  return rows.join(nl);
}

/** What the kernel has in its `dlway-runs` folder, asked as a person's own Jupyter would be. */
async function kernelFolders() {
  const base = new URL(kernelUrl);
  const response = await fetch(`${base.origin}/api/contents/dlway-runs?token=${base.searchParams.get('token')}`);
  if (response.status === 404) return [];
  return (await response.json()).content.map(entry => entry.name);
}

async function openFineTuneSetup() {
  await smoke.settle(900, 600);
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).click();
  await page.getByRole('heading', { name: 'Fine-Tune', exact: true }).waitFor({ timeout: 60000 });
  await smoke.settle(900, 600);
}

async function chooseModelAndScript() {
  await page.getByRole('navigation', { name: 'Fine-tuning runs' }).getByRole('button', { name: 'New fine-tune', exact: true }).click();
  await page.getByRole('tab', { name: 'Hugging Face Hub', exact: true }).click();
  await page.getByPlaceholder('Search Hugging Face models…').fill('bert');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('button', { name: new RegExp('^' + model.replace(/[-./]/g, '\\$&')) }).click(); // the search result, not a run in the list that is named after the model
  await page.getByText('Exported, not run', { exact: true }).waitFor({ timeout: 30000 });
  const options = await page.getByLabel('Dataset', { exact: true }).locator('option').allInnerTexts();
  await page.getByLabel('Dataset', { exact: true }).selectOption({ label: options.find(text => /reviews/.test(text)) });
  await page.getByRole('heading', { name: 'Script settings', exact: true }).waitFor();
}

async function setNumber(label, value) {
  await page.getByLabel(label, { exact: true }).fill(String(value));
}

await smoke.run(async () => {
  await smoke.goto();
  await smoke.newEmptyProject();
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.locator('input[type="file"][multiple][accept]:not([webkitdirectory])').first().setInputFiles({ name: 'reviews.csv', mimeType: 'text/csv', buffer: Buffer.from(reviewsCsv()) });
  await page.getByText('reviews', { exact: false }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);

  // ── Before a kernel is attached, the card says what to do ─────────────────
  await openFineTuneSetup();
  await chooseModelAndScript();
  await page.getByRole('heading', { name: 'Run it on a kernel', exact: true }).waitFor();
  await page.getByText(/No kernel is attached/).waitFor();
  expectThat(await page.getByRole('button', { name: 'Send the data and start', exact: true }).count() === 0, 'Nothing can be started before a kernel is attached.');

  // ── Attach one the way a person does, from the header menu ────────────────
  await page.getByRole('button', { name: /Where Python runs/ }).click();
  await page.getByRole('menuitem', { name: /Add compute/ }).click();
  await page.getByLabel('Jupyter server URL', { exact: true }).fill(kernelUrl);
  await page.getByRole('button', { name: 'Connect kernel', exact: true }).click();
  await page.getByText('Remote Python kernel connected').first().waitFor({ timeout: 60000 });
  await page.keyboard.press('Escape');

  // ── The card looks at the kernel ──────────────────────────────────────────
  await page.getByText(/Python \d+\.\d+(\.\d+)? on /).waitFor({ timeout: 60000 });
  const facts = await page.locator('main, body').first().innerText();
  expectThat(/GPU\s*none/.test(facts) || /GPU\s+\S/.test(facts), 'The card should say what GPU the kernel has (or that it has none).');
  expectThat(/Packages\s*torch /.test(facts), 'The card should list the packages the kernel has.');
  expectThat(/Hugging Face\s*reachable/.test(facts), 'The card should say the kernel can reach the Hub.');
  // A kernel that can see a GPU through a CPU-only PyTorch is told so; one with no GPU is told that.
  await page.getByText(/PyTorch on this kernel is a CPU-only build|This kernel has no GPU/).first().waitFor();
  await shot('card');
  await setNumber('Learning rate', 0.005);
  await setNumber('Epochs', 12); // long enough for the screen to be seen training: the model is tiny and the data small

  // ── A run, from the start to the adapter ──────────────────────────────────
  await page.getByRole('button', { name: 'Send the data and start', exact: true }).click();
  await page.getByText(/LoRA adapter for /).waitFor({ timeout: 30000 });
  const seen = new Set();
  const watchStages = setInterval(() => {
    page.locator('h2, h3').allInnerTexts().then(texts => texts.forEach(text => seen.add(text.trim()))).catch(() => {});
  }, 400);
  await page.getByText('finished', { exact: true }).waitFor({ timeout: 360000 });
  clearInterval(watchStages);
  await page.getByRole('heading', { name: 'Result', exact: true }).waitFor();
  expectThat(seen.has('Training on the kernel'), 'The run should have shown that it was training on the kernel. Saw: ' + [...seen].join(' | '));
  const result = await page.locator('main, body').first().innerText();
  expectThat(/better than always answering the most common class|unchanged|worse than always/.test(result), 'The result should set the adapter against always answering the most common class.');
  const kernelFact = result.match(/Kernel\s+(.*dlway-runs\/(ft-[A-Za-z0-9_-]+))/);
  expectThat(!!kernelFact, 'The result should say where on the kernel the run was: ' + result.slice(-600));
  const firstRun = kernelFact[2];
  await page.setViewportSize({ width: 1440, height: 1800 });
  await page.waitForTimeout(400);
  await shot('result');
  await page.setViewportSize({ width: 1440, height: 1000 });

  // The adapter is in the project, and comes down as a zip of what LoRA trained.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Download adapter/ }).click()]);
  const zipped = unzipSync(new Uint8Array(readFileSync(await download.path())));
  const names = Object.keys(zipped).sort();
  expectThat(names.includes('adapter_model.safetensors') && names.includes('adapter_config.json') && names.includes('README.md'), 'The zip should hold the adapter, its settings and the README: ' + names.join(', '));
  expectThat(!names.some(name => /training_args|checkpoint/.test(name)), 'The zip should not hold checkpoints or the pickled settings: ' + names.join(', '));
  expectThat(zipped['adapter_model.safetensors'].length > 10000, 'The adapter should have real weights.');
  const config = JSON.parse(new TextDecoder().decode(zipped['adapter_config.json']));
  expectThat(config.peft_type === 'LORA' && config.r === 8, 'The adapter should be a LoRA of rank 8: ' + JSON.stringify(config).slice(0, 200));
  expectThat(new TextDecoder().decode(zipped['README.md']).includes(model), 'The README should name the base model.');

  // The run is a record: in the list, and in the storage manager as what it kept.
  await smoke.settle(900, 600);
  await page.getByRole('navigation', { name: 'Fine-tuning runs' }).getByText(/LoRA · /).first().waitFor();
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await page.getByRole('tab', { name: 'Storage', exact: true }).click();
  await page.getByRole('button', { name: /^Fine-Tune\s/ }).click();
  await page.getByText(/, adapter$/).first().waitFor({ timeout: 30000 });
  await shot('storage');

  // ── A run that is stopped keeps its best epoch ────────────────────────────
  await openFineTuneSetup();
  await chooseModelAndScript();
  await setNumber('Learning rate', 0.005);
  await setNumber('Epochs', 400);
  await page.getByRole('button', { name: 'Send the data and start', exact: true }).click();
  await page.getByText('Training on the kernel', { exact: true }).first().waitFor({ timeout: 240000 });
  await page.getByRole('table').getByRole('row').nth(2).waitFor({ timeout: 120000 }); // two epochs are in
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.getByText('Stopping…', { exact: true }).waitFor({ timeout: 15000 });
  await page.getByText('stopped', { exact: true }).first().waitFor({ timeout: 180000 });
  await page.getByRole('button', { name: /Download adapter/ }).waitFor({ timeout: 120000 });
  const stoppedText = await page.locator('main, body').first().innerText();
  expectThat(/Stopped/.test(stoppedText) && /best epoch so far/.test(stoppedText), 'A stopped run should say it kept its best epoch: ' + stoppedText.slice(-500));
  await shot('stopped');

  // ── A run is left by reloading the page, and picked up again ──────────────
  await openFineTuneSetup();
  await chooseModelAndScript();
  await setNumber('Learning rate', 0.005);
  await setNumber('Epochs', 400);
  await page.getByRole('button', { name: 'Send the data and start', exact: true }).click();
  await page.getByText('Training on the kernel', { exact: true }).first().waitFor({ timeout: 240000 });
  await page.getByRole('table').getByRole('row').nth(1).waitFor({ timeout: 120000 });
  const before = (await page.getByRole('table').getByRole('row').count()) - 1;
  await page.reload(); // the process on the kernel does not know
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).waitFor({ timeout: 60000 });
  await smoke.settle(900, 600);
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).click();
  const rail = page.getByRole('navigation', { name: 'Fine-tuning runs' });
  await rail.getByText('running…').first().waitFor({ timeout: 60000 });
  await smoke.settle(900, 600);
  await rail.getByRole('button', { name: /running/ }).first().click();
  await page.getByText(/Nothing here is watching this run/).waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Reconnect', exact: true }).click();
  await page.getByText('Training on the kernel', { exact: true }).first().waitFor({ timeout: 120000 });
  await page.waitForFunction(count => document.querySelectorAll('table tbody tr').length > count, before, { timeout: 120000 }); // epochs it ran while nothing watched are read too, and it goes on
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.getByText('stopped', { exact: true }).first().waitFor({ timeout: 180000 });
  await shot('reconnected');

  // ── What a run left on the kernel can be removed ──────────────────────────
  const folders = await kernelFolders();
  expectThat(folders.includes(firstRun), 'The first run should still be on the kernel: ' + folders.join(', '));
  await smoke.settle(900, 600);
  await rail.getByRole('button', { name: /LoRA · / }).last().click();
  await page.getByRole('button', { name: /Remove from the kernel/ }).click();
  await page.getByText("The run's files were removed from the kernel.").waitFor({ timeout: 60000 });
  expectThat(!(await kernelFolders()).includes(firstRun), 'The first run should be gone from the kernel: ' + (await kernelFolders()).join(', '));

  expectThat(smoke.failures.length === 0, 'The page raised errors: ' + smoke.failures.join(' | '));
  console.log('Kernel LoRA: no kernel → attach → the kernel looked at → run → adapter zip (weights, config, README) → stopped run keeps its best epoch → reload and reconnect → files removed passed (' + theme + ').');
}, { dumpPage: !!process.env.SMOKE_DUMP });
