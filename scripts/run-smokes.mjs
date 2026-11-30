// Runs the browser smoke tests one after another and says which passed.
//
//   node scripts/run-smokes.mjs                      every smoke, in the light theme
//   node scripts/run-smokes.mjs storage fine-tune    only those (names as in the list below)
//   node scripts/run-smokes.mjs --theme light,dark   each one in both themes
//   node scripts/run-smokes.mjs --skip-network       leave out the ones that download a model from the Hugging Face Hub
//   KERNEL_URL=… node scripts/run-smokes.mjs kernel-lora   the LoRA-on-a-kernel one, which needs a Jupyter server (it is skipped when KERNEL_URL is not set)
//   node scripts/run-smokes.mjs --retries 2          how often to run a test again after the dev server failed to compile (default 3)
//
// RESEARCH_TEST_URL (the Studio URL of a running `next dev`) and RESEARCH_BROWSER_PATH are passed on to each test.
//
// A test that fails because the dev server could not compile the app ends with exit code 75 (see smoke-helpers.mjs): someone was saving a file
// that did not parse yet. That is not the page failing, so the test is run again after a wait. Any other failure is reported at once.

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { EXIT_DEV_SERVER } from './smoke-helpers.mjs';

const SMOKES = [
  { name: 'storage', file: 'storage-ui-smoke.mjs' },
  { name: 'model-builder', file: 'model-builder-ui-smoke.mjs' },
  // Error analysis: a two-class model's Errors tab, the threshold explorer's cut-off kept on the model, and Deployment saying it uses it.
  { name: 'errors', file: 'errors-ui-smoke.mjs' },
  { name: 'builder-hub', file: 'builder-hub-smoke.mjs' },
  { name: 'builder-handoff', file: 'builder-handoff-smoke.mjs' },
  { name: 'fine-tune', file: 'fine-tune-ui-smoke.mjs' },
  { name: 'head-tune', file: 'head-tune-ui-smoke.mjs', network: true },
  { name: 'head-tune-images', file: 'head-tune-images-smoke.mjs', network: true },
  { name: 'head-tune-images-gpu', file: 'head-tune-images-smoke.mjs', network: true, env: { SMOKE_ENCODER_DTYPE: 'fp32' } },
  { name: 'head-graph', file: 'head-graph-ui-smoke.mjs', network: true },
  { name: 'explain-words', file: 'explain-words-ui-smoke.mjs', network: true },
  { name: 'head-graph-pictures', file: 'head-graph-pictures-ui-smoke.mjs', network: true },
  { name: 'explain-regions', file: 'explain-regions-ui-smoke.mjs', network: true },
  { name: 'imagefolder-table', file: 'imagefolder-table-ui-smoke.mjs', network: true },
  // Deployment: the page and every target (the downloaded sites load TensorFlow.js from jsDelivr), then publishing, with Hugging Face and GitHub answered by the test itself.
  { name: 'deploy', file: 'deploy-ui-smoke.mjs', network: true },
  // The ONNX side: the export held to TensorFlow.js in a sandboxed frame, pages on ONNX Runtime Web, smaller weights, files brought in. Writes the files it brings in with the unit tests' own code.
  { name: 'deploy-onnx', file: 'deploy-onnx-smoke.mjs', network: true },
  // The WebGPU choice: off by default, on puts the back end in the page, and the downloaded page runs on it (the page loads TF.js from jsDelivr).
  { name: 'deploy-webgpu-ui', file: 'deploy-webgpu-ui-smoke.mjs', network: true },
  { name: 'deploy-publish', file: 'deploy-publish-smoke.mjs' },
  { name: 'deploy-prep', file: 'deploy-prep-smoke.mjs' },
  { name: 'deploy-heldout', file: 'deploy-heldout-smoke.mjs' },
  // A Hugging Face model: its page in the Studio (the model, transformers.js and a sample recording come from the network).
  { name: 'deploy-hub', file: 'deploy-hub-ui-smoke.mjs', network: true },
  // The pages of Hugging Face models from a plain static server, on a phone-sized screen. They need the bundles written first:
  //   DLWAY_HUB_FIXTURE=.research-validation/hub-fixture npx vitest run __tests__/deploy/hubFixture.test.ts
  // and are left out when DLWAY_HUB_FIXTURE is not set. The graphics chip one stops where the browser has no WebGPU.
  { name: 'deploy-hub-bundle', file: 'deploy-hub-bundle-smoke.mjs', network: true, needs: 'DLWAY_HUB_FIXTURE' },
  { name: 'deploy-hub-tasks', file: 'deploy-hub-tasks-smoke.mjs', network: true, needs: 'DLWAY_HUB_FIXTURE' },
  { name: 'deploy-hub-gpu', file: 'deploy-hub-gpu-smoke.mjs', network: true, needs: 'DLWAY_HUB_FIXTURE' },
  { name: 'datahub-hf-signin', file: 'datahub-hf-signin-smoke.mjs' },
  // The Python targets, run for real in a Python with the pinned libraries (see the top of the file); left out when DLWAY_PYTHON is not set.
  { name: 'deploy-python', file: 'deploy-python-smoke.mjs', needs: 'DLWAY_PYTHON' },
  // A LoRA run on a real Jupyter server: it needs KERNEL_URL (see the top of the file) and is left out when there is none.
  { name: 'kernel-lora', file: 'kernel-lora-smoke.mjs', network: true, needs: 'KERNEL_URL' },
];

const args = process.argv.slice(2);
const option = name => { const at = args.indexOf(name); return at < 0 ? null : args.splice(at, 2)[1]; };
const flag = name => { const at = args.indexOf(name); if (at < 0) return false; args.splice(at, 1); return true; };
const themes = (option('--theme') ?? 'light').split(',').map(theme => theme.trim()).filter(Boolean);
const retries = Number(option('--retries') ?? 3);
const skipNetwork = flag('--skip-network');
const unknown = args.filter(arg => !SMOKES.some(smoke => smoke.name === arg));
if (unknown.length) { console.error(`Unknown smoke test: ${unknown.join(', ')}. Known: ${SMOKES.map(smoke => smoke.name).join(', ')}.`); process.exit(2); }
const chosen = SMOKES.filter(smoke => (args.length ? args.includes(smoke.name) : true) && !(skipNetwork && smoke.network && !args.includes(smoke.name)) && !(smoke.needs && !process.env[smoke.needs] && !args.includes(smoke.name)));
for (const smoke of SMOKES) if (smoke.needs && !process.env[smoke.needs] && !args.includes(smoke.name)) console.log(`SKIP  ${smoke.name}: ${smoke.needs} is not set`);

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function runOnce(file, theme, env = {}) {
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(process.execPath, [fileURLToPath(new URL(file, import.meta.url))], { env: { ...process.env, RESEARCH_THEME: theme, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('close', code => resolve({ code, output, seconds: Math.round((Date.now() - started) / 1000) }));
  });
}

const results = [];
for (const smoke of chosen) {
  for (const theme of themes) {
    let attempt = 0;
    let result;
    for (;;) {
      result = await runOnce(smoke.file, theme, smoke.env);
      if (result.code !== EXIT_DEV_SERVER || attempt >= retries) break;
      attempt++;
      console.log(`  ${smoke.name} (${theme}): the dev server could not compile the app; waiting 20 s, then run ${attempt + 1} of ${retries + 1}`);
      await wait(20000);
    }
    const passed = result.code === 0;
    results.push({ ...smoke, theme, passed, devServer: result.code === EXIT_DEV_SERVER, seconds: result.seconds, attempts: attempt + 1 });
    console.log(`${passed ? 'PASS' : 'FAIL'}  ${smoke.name} (${theme}) ${result.seconds} s${attempt ? `, run ${attempt + 1}` : ''}`);
    if (!passed) console.log(result.output.trim().split('\n').slice(-25).map(line => '      ' + line).join('\n'));
  }
}

const failed = results.filter(result => !result.passed);
console.log(`\n${results.length - failed.length} of ${results.length} passed${failed.length ? `; failed: ${failed.map(result => `${result.name} (${result.theme})${result.devServer ? ' [dev server]' : ''}`).join(', ')}` : '.'}`);
process.exitCode = failed.length ? 1 : 0;
