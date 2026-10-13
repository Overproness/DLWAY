// Local browser smoke test for tuning a head on a picture encoder. Login responses are mocked; no real credentials are used. It reaches
// the real Hugging Face Hub and downloads the real encoder (Xenova/dinov2-small, about 22 MB), so it needs the network.
//
// A person has two folders of pictures, one per class. They drop the folder on the Data Hub (the real drag and drop, sent by the browser's
// DevTools protocol, so the import reads real files and their folders: it makes one table, `media_ref` naming each picture's file and `label`
// its class, and keeps the files). They choose an image encoder, tune a head on it (the encoder reads every picture), see it set against the
// most common class, reload, and use the model in Deployment's playground on a picture of their own, which the encoder reads first.
//
// A folder added through the Add data wizard is not used here: the wizard keeps a folder as one dataset of files (the Structure manager reads
// it) and makes no table, so Fine-Tune has no rows to read from it (see finetune_module_plan.md, section 10.2).
//
//   node scripts/head-tune-images-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser, as for the other smoke tests; RESEARCH_THEME=dark
// runs it in the dark theme. Screenshots land in .research-validation/.
import { deflateSync } from 'node:zlib';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSmoke } from './smoke-helpers.mjs';

// SMOKE_ENCODER_DTYPE=fp32 tunes on the encoder at full precision, which runs on the graphics card where the browser has one.
const fullPrecision = process.env.SMOKE_ENCODER_DTYPE === 'fp32';
const smoke = await openSmoke({ prefix: fullPrecision ? 'head-tune-images-fp32' : 'head-tune-images', gpu: fullPrecision });
const { page, theme, shot, expectThat } = smoke;

const origin = new URL(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio/projects').origin;


// ── PNGs, made here: a warm picture and a cool one, each a little different ─
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = bytes => { let c = 0xffffffff; for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]); const length = Buffer.alloc(4); length.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body)); return Buffer.concat([length, body, crc]); };
function png(width, height, pixel) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) { raw[y * (width * 3 + 1)] = 0; for (let x = 0; x < width; x++) { const [r, g, b] = pixel(x, y); const at = y * (width * 3 + 1) + 1 + x * 3; raw[at] = r; raw[at + 1] = g; raw[at + 2] = b; } }
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
let seed = 3;
const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const picture = warm => {
  const stripe = Math.floor(next() * 6) + 3;
  const base = warm ? [210, 90, 40] : [40, 90, 210];
  const shift = Math.floor(next() * 40);
  return png(64, 64, (x, y) => [0, 1, 2].map(i => Math.max(0, Math.min(255, base[i] + shift + (((x + y) % stripe) * 6) + Math.floor(next() * 20)))));
};

await smoke.run(async () => {
  // Two folders of pictures on disk, one per class and named for what is in them: the Data Hub reads a picture's class from its folder.
  const root = mkdtempSync(join(tmpdir(), 'dlway-pictures-'));
  const folder = join(root, 'animals');
  for (const label of ['warm', 'cool']) {
    mkdirSync(join(folder, label), { recursive: true });
    for (let i = 0; i < 24; i++) writeFileSync(join(folder, label, `${label}-${i}.png`), picture(label === 'warm'));
  }
  const warmPicture = join(root, 'a-warm-picture.png');
  writeFileSync(warmPicture, picture(true));

  await smoke.goto();
  await smoke.newEmptyProject();

  // ── The Add data wizard keeps a folder as a dataset of files (the Structure manager's), not a table: Fine-Tune says so, and what to do ──
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.getByText(/open the guided Add data wizard/).click();
  await page.getByText('My computer', { exact: true }).first().click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByText('a folder', { exact: true }).click()]);
  await chooser.setFiles(folder);
  await page.getByText(/Looks like ImageFolder/).waitFor({ timeout: 60000 });
  await smoke.settle(900, 600);
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).click();
  await page.getByRole('heading', { name: 'Fine-Tune', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Hugging Face Hub', exact: true }).click();
  await page.getByRole('button', { name: 'Xenova/dinov2-small', exact: true }).click();
  await page.getByText('Can be an encoder here.').waitFor({ timeout: 30000 });
  await page.getByText(/“animals” is a folder of files, kept for the Structure manager, with no rows to read/).waitFor({ timeout: 15000 });
  await shot('wizard-folder');

  // ── Drop the folder on the Data Hub's library instead, as a person adds one: the import reads every picture and makes one table of them ──
  await smoke.settle(900, 600);
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click();
  await page.getByRole('button', { name: /Add data/ }).first().waitFor({ timeout: 30000 });
  await smoke.dropFromDisk([folder], {
    ready: tab => tab.getByRole('button', { name: /Add data/ }).first().waitFor({ timeout: 60000 }),
    // The library lists the dataset (48 pictures, 8 columns) as ready once it is stored; the chip at the top shows it sooner.
    done: tab => tab.getByText(/48 × 8/).first().waitFor({ timeout: 90000 }).then(() => tab.waitForTimeout(1500)),
  });
  await page.getByText(/48 × 8/).first().waitFor({ timeout: 60000 });

  // ── Choose a picture encoder ──────────────────────────────────────────────
  await smoke.settle(900, 600);
  await page.getByRole('button', { name: 'Fine-Tune', exact: true }).click();
  await page.getByRole('heading', { name: 'Fine-Tune', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Hugging Face Hub', exact: true }).click();
  await page.getByRole('button', { name: 'Xenova/dinov2-small', exact: true }).click();
  await page.getByText('Can be an encoder here.').waitFor({ timeout: 30000 });
  await page.getByText(/The encoder reads each picture once/).waitFor();
  expectThat(await page.getByRole('tab', { name: 'Write a LoRA script', exact: true }).count() === 0, 'There is no LoRA script for pictures, so the choice should not be offered.');

  const options = await page.getByLabel('Dataset', { exact: true }).locator('option').allInnerTexts();
  await page.getByLabel('Dataset', { exact: true }).selectOption({ label: options.find(text => /animals/.test(text)) });
  expectThat(await page.getByLabel('Picture column', { exact: true }).inputValue() === 'media_ref', 'The picture column should be media_ref.');
  expectThat(await page.getByLabel('Class column', { exact: true }).inputValue() === 'label', 'The class column should be the folder label.');
  await page.getByText(/2 classes: cool, warm/).waitFor();
  if (fullPrecision) await page.getByLabel('Encoder precision', { exact: true }).selectOption('fp32');
  const checks = page.getByRole('list', { name: 'Checks' });
  await checks.getByText(/held out at random from every class/).waitFor();
  await page.getByLabel('Name of the tuned model', { exact: true }).fill('colour-head');
  await shot('setup');

  // ── Tune ──────────────────────────────────────────────────────────────────
  await page.getByRole('button', { name: 'Tune the head', exact: true }).click();
  await page.getByRole('heading', { name: 'colour-head', exact: true }).waitFor({ timeout: 30000 });
  await page.getByText('finished', { exact: true }).waitFor({ timeout: 420000 });
  await page.getByRole('heading', { name: 'Result', exact: true }).waitFor();
  const facts = await page.locator('dl').first().innerText();
  expectThat(/Encoder/.test(facts) && /384 numbers per picture/.test(facts), 'The result should name the picture encoder and its vectors: ' + facts);
  if (fullPrecision) expectThat(/fp32 · read on the graphics card/.test(facts), 'The result should say the encoder read on the graphics card: ' + facts);
  await page.getByText('Validation accuracy', { exact: true }).waitFor();
  const accuracy = await page.getByText(/^\d+(\.\d)?%$/).filter({ hasText: /%/ }).allInnerTexts();
  expectThat(accuracy.some(text => Number.parseFloat(text) >= 90), 'The head should be right on at least 90% of the validation pictures: ' + accuracy.join(' | '));
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.waitForTimeout(400);
  await shot('result');
  await page.setViewportSize({ width: 1440, height: 1000 });

  // ── Deployment: the picture is read by the encoder, then classified ──────
  await page.waitForTimeout(1200);
  await page.goto(new URL('/studio/fine-tune', origin).href);
  await page.getByRole('heading', { name: 'Fine-Tune', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('navigation', { name: 'Fine-tuning runs' }).getByRole('button', { name: /^colour-head/ }).click();
  await page.getByRole('button', { name: 'Use in Deployment', exact: true }).click();
  await page.getByTestId('encoder-note').waitFor({ timeout: 60000 });
  expectThat(/reads a picture through/.test(await page.getByTestId('encoder-note').innerText()), 'The note should say it reads a picture through the encoder.');
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  await page.getByRole('heading', { name: 'Inference Playground', exact: true }).waitFor({ timeout: 180000 });
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles(warmPicture);
  await page.getByRole('button', { name: 'Run Inference', exact: true }).click();
  await page.getByText(/^warm$/i).first().waitFor({ timeout: 120000 });
  const answer = await page.locator('body').innerText();
  expectThat(/warm\s+(9\d|8\d)(\.\d)?%/i.test(answer), 'The playground should rank warm first, with a confident score: ' + answer.slice(-500));
  await shot('deployment');

  expectThat(smoke.failures.length === 0, 'The page raised errors: ' + smoke.failures.join(' | '));
  console.log('Head-tune pictures smoke test passed (' + theme + ').');
});
