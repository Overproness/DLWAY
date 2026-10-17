// Runs the Python targets for real: Keras rebuilds each family of layers from what TensorFlow.js saved and gives TensorFlow.js's numbers, and each generated app (Streamlit,
// Gradio, FastAPI, a notebook) runs and gives the model's answer. It needs a Python with the libraries the apps are pinned to (lib/deploy/targets/python/pins.ts); a clean
// environment makes one:
//
//   python -m venv .venv-deploy
//   .venv-deploy/Scripts/python -m pip install tensorflow==2.21.0 tf-keras==2.21.0 pillow streamlit==1.66.0 gradio==6.30.0 fastapi==0.143.2 uvicorn==0.54.0 python-multipart==0.0.32 torch==2.14.1 transformers==5.20.0 httpx nbclient nbformat ipykernel
//   DLWAY_PYTHON=.venv-deploy/Scripts/python node scripts/deploy-python-smoke.mjs
//
// The Hugging Face apps download tiny models from the Hub, so that part needs the network.
//
// transformers 5 removed the pipelines for summarisation, translation, question answering and picture captioning, so the apps for those tasks are pinned to transformers 4.57.6 and the
// Gradio that works with it (lib/deploy/targets/python/pins.ts). They run in a second environment, named by DLWAY_PYTHON_HUB4:
//
//   python -m venv .venv-deploy-hub4
//   .venv-deploy-hub4/Scripts/python -m pip install torch==2.14.1 transformers==4.57.6 gradio==6.17.3 streamlit==1.66.0 fastapi==0.143.2 uvicorn==0.54.0 python-multipart==0.0.32 pillow timm sentencepiece protobuf httpx
//
// The Hugging Face apps alone (no TensorFlow) run with DLWAY_PYTHON_HUB_ONLY=1, in an environment that has torch and transformers 5.20.0 and none of TensorFlow:
//
//   python -m venv .venv-deploy-hub
//   .venv-deploy-hub/Scripts/python -m pip install torch==2.14.1 transformers==5.20.0 streamlit==1.66.0 gradio==6.30.0 fastapi==0.143.2 uvicorn==0.54.0 python-multipart==0.0.32 pillow timm sentencepiece protobuf httpx
//   DLWAY_PYTHON_HUB_ONLY=1 DLWAY_PYTHON=.venv-deploy-hub/Scripts/python DLWAY_PYTHON_HUB4=.venv-deploy-hub4/Scripts/python node scripts/deploy-python-smoke.mjs
//
// A model exported to ONNX runs on ONNX Runtime, and its apps are installed without TensorFlow. DLWAY_PYTHON_ONNX_ONLY=1 checks just that, in an environment that has no TensorFlow at all:
//
//   python -m venv .venv-deploy-onnx
//   .venv-deploy-onnx/Scripts/python -m pip install onnxruntime pillow streamlit==1.66.0 gradio==6.30.0 fastapi==0.143.2 uvicorn==0.54.0 python-multipart==0.0.32 httpx nbclient nbformat ipykernel
//   DLWAY_PYTHON_ONNX_ONLY=1 DLWAY_PYTHON=.venv-deploy-onnx/Scripts/python node scripts/deploy-python-smoke.mjs
// It first checks that what is installed is what the pins say, because an app is only known to work at the versions it was run with.
import { spawn, spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const python = process.env.DLWAY_PYTHON && /[\\/]/.test(process.env.DLWAY_PYTHON) ? resolve(process.env.DLWAY_PYTHON) : process.env.DLWAY_PYTHON;
const onnxOnly = process.env.DLWAY_PYTHON_ONNX_ONLY === '1';
const hubOnly = process.env.DLWAY_PYTHON_HUB_ONLY === '1';
const hub4 = process.env.DLWAY_PYTHON_HUB4 && /[\\/]/.test(process.env.DLWAY_PYTHON_HUB4) ? resolve(process.env.DLWAY_PYTHON_HUB4) : process.env.DLWAY_PYTHON_HUB4;
if (!python) {
  console.log('SKIP deploy-python-smoke: set DLWAY_PYTHON to a Python with the libraries in lib/deploy/targets/python/pins.ts (see the top of this file).');
  process.exit(0);
}
const root = resolve('.research-validation');
const families = join(root, 'py-fixtures');
const apps = join(root, 'py-apps');
const env = { ...process.env, TF_CPP_MIN_LOG_LEVEL: '3', TF_ENABLE_ONEDNN_OPTS: '0', PYTHONIOENCODING: 'utf-8' };
const failures = [];
const step = name => console.log(`· ${name}`);

function run(command, args, options = {}) {
  return new Promise(done => {
    const child = spawn(command, args, { env, ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('close', code => done({ code, output }));
  });
}
/** Output without the libraries' own chatter. */
const tidy = text => text.split('\n').filter(line => !/^(WARNING|I0000|W0000)|oneDNN|ScriptRunContext|Proactor|_get_loop|IPKernelApp|^\s*$|Closing server|^\s+(- \[|Parameters:|Returns:|Attributes:|path:|url:|size:|orig_name:|mime_type:|is_stream:|meta:)/.test(line)).join('\n');

// ── The versions are the pinned ones ────────────────────────────────────────
step('the installed libraries are the pinned ones');
const pins = await readFile('lib/deploy/targets/python/pins.ts', 'utf8');
const pinned = Object.fromEntries([...pins.matchAll(/^\s+(\w+): "([^"]+)",?$/gm)].map(m => [m[1], m[2]]));
const wanted = hubOnly ? ['torch', 'transformers', 'streamlit', 'gradio', 'fastapi', 'uvicorn', 'python-multipart'] : onnxOnly ? ['onnxruntime', 'streamlit', 'gradio', 'fastapi', 'uvicorn', 'python-multipart'] : ['tensorflow', 'tf-keras', 'onnxruntime', 'streamlit', 'gradio', 'fastapi', 'uvicorn', 'python-multipart', 'torch', 'transformers'];
const probe = spawnSync(python, ['-c', `import importlib.metadata as m, json; print(json.dumps({n: m.version(n) for n in ${JSON.stringify(wanted)}}))`], { env, encoding: 'utf8' });
if (probe.status !== 0) { console.log(probe.stderr); console.log('FAIL: the Python in DLWAY_PYTHON is missing a library.'); process.exit(1); }
const installed = JSON.parse(probe.stdout.trim().split('\n').pop());
for (const [name, key] of [['tensorflow', 'tensorflow'], ['tf-keras', 'tfKeras'], ['onnxruntime', 'onnxruntime'], ['streamlit', 'streamlit'], ['gradio', 'gradio'], ['fastapi', 'fastapi'], ['uvicorn', 'uvicorn'], ['python-multipart', 'multipart'], ['torch', 'torch'], ['transformers', 'transformers']]) {
  if (!(name in installed)) continue;
  if (installed[name] !== pinned[key]) failures.push(`${name} ${installed[name]} is installed and the apps are pinned to ${pinned[key]}`);
}
if (hub4) {
  const legacy = spawnSync(hub4, ['-c', "import importlib.metadata as m, json; print(json.dumps({n: m.version(n) for n in ['transformers', 'gradio', 'torch']}))"], { env, encoding: 'utf8' });
  if (legacy.status !== 0) failures.push('the Python in DLWAY_PYTHON_HUB4 is missing transformers, gradio or torch');
  else {
    const seen = JSON.parse(legacy.stdout.trim().split('\n').pop());
    if (seen.transformers !== pinned.transformersLegacy) failures.push(`transformers ${seen.transformers} is installed in DLWAY_PYTHON_HUB4 and the legacy apps are pinned to ${pinned.transformersLegacy}`);
    if (seen.gradio !== pinned.gradioLegacy) failures.push(`gradio ${seen.gradio} is installed in DLWAY_PYTHON_HUB4 and the legacy apps are pinned to ${pinned.gradioLegacy}`);
    if (seen.torch !== pinned.torch) failures.push(`torch ${seen.torch} is installed in DLWAY_PYTHON_HUB4 and the apps are pinned to ${pinned.torch}`);
  }
}
if (failures.length) { console.log('FAIL:\n  ' + failures.join('\n  ')); process.exit(1); }

// ── Bundles, from the Studio's own code ─────────────────────────────────────
step('write the bundles of every family of layers, and the apps of every kind of model');
await rm(families, { recursive: true, force: true });
await rm(apps, { recursive: true, force: true });
const vitest = join('node_modules', '.bin', process.platform === 'win32' ? 'vitest.cmd' : 'vitest');
for (const [file, variable, folder] of [['__tests__/deploy/pythonFixtures.test.ts', 'DLWAY_PY_FIXTURES', families], ['__tests__/deploy/prep.test.ts', 'DLWAY_PY_FIXTURES', families], ['__tests__/deploy/prepBundle.test.ts', 'DLWAY_PY_FIXTURES', families], ['__tests__/deploy/pythonApps.test.ts', 'DLWAY_PY_APPS', apps]].filter(([file]) => !hubOnly || file.endsWith('pythonApps.test.ts'))) {
  const made = await run(vitest, ['run', file], { env: { ...env, [variable]: folder }, shell: process.platform === 'win32' });
  if (made.code !== 0) { console.log(made.output); console.log(`FAIL: could not write the bundles (${file}).`); process.exit(1); }
}

// ── Keras reads what TensorFlow.js wrote ────────────────────────────────────
step('Keras rebuilds each family of layers and gives TensorFlow.js\'s numbers');
const families_ = hubOnly ? { code: 0, output: '  (not run: only the Hugging Face apps are)' } : await run(python, ['scripts/deploy-python-check.py', families, '--backend', onnxOnly ? 'onnx' : 'both']);
console.log(tidy(families_.output));
if (onnxOnly) {
  const tf = spawnSync(python, ['-c', 'import importlib.util as u; print(u.find_spec("tensorflow") is None)'], { env, encoding: 'utf8' });
  if (tf.stdout.trim() !== 'True') failures.push('TensorFlow is installed, so this run does not show that the ONNX apps need none');
}
if (families_.code !== 0) failures.push('a family of layers does not give TensorFlow.js\'s numbers');

// ── The apps ─────────────────────────────────────────────────────────────────
const MATRIX = {
  customer: ['streamlit', 'gradio', 'api', 'notebook'],
  // A model whose preparation travels with it: raw columns (a category, a date, a blank that is filled), checked in every app.
  prepared: ['streamlit', 'gradio', 'api', 'notebook'],
  review: ['streamlit', 'gradio', 'api', 'notebook'],
  colours: ['streamlit', 'gradio', 'api', 'notebook'],
  churn: ['streamlit', 'api'],
  species: ['gradio', 'api'],
  price: ['streamlit', 'api'],
  multi: ['streamlit', 'gradio', 'api'],
  raw: ['streamlit', 'api'],
  // The same kinds of model exported to ONNX: their apps run on ONNX Runtime and are installed without TensorFlow.
  'churn-onnx': ['streamlit', 'api'],
  'multi-onnx': ['gradio', 'api'],
  'customer-onnx': ['streamlit', 'gradio', 'api', 'notebook'],
  'review-onnx': ['streamlit', 'gradio', 'api'],
  'colours-onnx': ['streamlit', 'gradio', 'api', 'notebook'],
  // A Hugging Face model as an app: a tiny model of each kind, which the Hub serves, run through transformers.
  'hub-text': ['streamlit', 'gradio', 'api'],
  'hub-image': ['streamlit', 'gradio', 'api'],
  // Tasks that ask for more than one thing: the labels to sort into, a picture with labels, a picture with how sure a box must be, a prompt.
  'hub-zeroshot': ['streamlit', 'gradio', 'api'],
  'hub-zeroshot-image': ['streamlit', 'gradio', 'api'],
  'hub-detect': ['streamlit', 'gradio', 'api'],
  'hub-fill': ['streamlit', 'api'],
  'hub-entities': ['gradio', 'api'],
  'hub-generate': ['streamlit', 'api'],
  // The tasks transformers 5 removed: pinned to transformers 4.57.6 and run in the second environment.
  'hub-qa': ['streamlit', 'gradio', 'api'],
  'hub-translate': ['streamlit', 'api'],
  'hub-translate-many': ['streamlit', 'gradio', 'api'],
  'hub-summarize': ['gradio', 'api'],
  'hub-caption': ['streamlit', 'gradio', 'api'],
};
const LEGACY = new Set(['hub-qa', 'hub-translate', 'hub-translate-many', 'hub-summarize', 'hub-caption']);
step('every generated app runs and answers as the model does');
if (!hub4 && Object.keys(MATRIX).some(b => LEGACY.has(b))) console.log('  (the summarising, translating, question answering and captioning apps are not run: set DLWAY_PYTHON_HUB4, see the top of this file)');
const jobs = Object.entries(MATRIX).filter(([bundle]) => (!onnxOnly || bundle.endsWith('-onnx')) && (!hubOnly || bundle.startsWith('hub-')) && (!LEGACY.has(bundle) || hub4) && (!process.env.DLWAY_PYTHON_ONLY || process.env.DLWAY_PYTHON_ONLY.split(',').includes(bundle))).flatMap(([bundle, targets]) => targets.map(target => ({ bundle, target })));
const results = [];
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const job = jobs[next++];
    const result = await run(LEGACY.has(job.bundle) ? hub4 : python, ['scripts/deploy-python-apps-check.py', join(apps, job.bundle, job.target), job.target]);
    results.push({ ...job, ...result });
  }
}
await Promise.all([worker(), worker()]);
for (const result of results.sort((a, b) => (a.bundle + a.target < b.bundle + b.target ? -1 : 1))) {
  console.log(tidy(result.output));
  if (result.code !== 0) failures.push(`${result.bundle}/${result.target} failed`);
}

// ── A damaged model is said, not answered with ───────────────────────────────
if (!hubOnly) {
step('a changed weight file is refused with its name');
const copy = join(root, 'py-tampered');
await rm(copy, { recursive: true, force: true });
await mkdir(join(copy, 'model'), { recursive: true });
const source = join(apps, onnxOnly ? 'churn-onnx' : 'churn', 'streamlit');
for (const name of await readdir(source)) if (name.endsWith('.py') || name.endsWith('.json')) await copyFile(join(source, name), join(copy, name));
for (const name of await readdir(join(source, 'model'))) await copyFile(join(source, 'model', name), join(copy, 'model', name));
const shard = (await readdir(join(copy, 'model'))).find(n => n.endsWith('.bin') || n.endsWith('.onnx'));
const bytes = await readFile(join(copy, 'model', shard));
bytes[0] ^= 0xff;
await writeFile(join(copy, 'model', shard), bytes);
const damaged = await run(python, ['selftest.py'], { cwd: copy });
if (damaged.code === 1 && damaged.output.includes(`model/${shard}`) && /hash differs/.test(damaged.output)) console.log(`  selftest.py says model/${shard} is not the file DLWAY made, and exits 1`);
else failures.push(`a changed weight file was not refused by name: ${tidy(damaged.output)}`);
const whole = await run(python, ['selftest.py'], { cwd: source });
if (whole.code === 0 && /give the answers DLWAY got/.test(whole.output)) console.log('  and the same folder untouched passes: ' + whole.output.trim().split('\n').pop());
else failures.push(`the untouched app did not pass its own self-test: ${tidy(whole.output)}`);
}

if (!failures.length && hubOnly) console.log(`\nPython (Hugging Face apps only): ${Object.keys(installed).length} libraries at the pinned versions → ${results.length} generated apps run and answer as their pipeline does.`);
else console.log(failures.length ? `\nFAIL:\n  ${failures.join('\n  ')}` : `\nPython: ${Object.keys(installed).length} libraries at the pinned versions → every family of layers gives TensorFlow.js's numbers → the prep program and the text tokenizers give what the real preprocessing gives → ${results.length} generated apps (Streamlit, Gradio, FastAPI, notebooks) run and answer as the model does → a damaged model is refused by name.`);
process.exit(failures.length ? 1 : 0);
