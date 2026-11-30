// Phase 5 of the reproducibility plan (docs/module-plans/M4-reproducibility-capsule.md): how far apart do two backends (CPU, WebAssembly, WebGL, WebGPU) and two GPUs end
// up when they train the same model from the same seed on the same rows? The capsule's Verify says "matches within tolerance" or not; this measures the tolerance.
//
//   node scripts/backend-spread.mjs --label rtx3050 --out spread-rtx3050.json [--repeats 2] [--backends cpu,wasm,webgl,webgpu]
//
// Five model families (a dense network, a small CNN, a residual block with batch-norm, an LSTM, an autoencoder) are trained for a few epochs from a seeded Math.random, the way
// the Studio's worker seeds a run (public/tfjs-worker.js, `seedMathRandom`), each on every backend, `--repeats` times. What is recorded for each: the loss and accuracy per epoch,
// and the predicted class of 400 held-out rows. `scripts/backend-spread-report.mjs` turns the files into the spreads.
//
// Which GPU a browser uses is Windows' choice per program; this script only labels the file. Needs playwright-core (QA_TOOLS) and a Chromium (QA_CHROMIUM); fetches TensorFlow.js
// from jsDelivr.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const label = opt("--label", "device");
const outFile = opt("--out", null);
const repeats = Number(opt("--repeats", 2));
const backends = opt("--backends", "cpu,wasm,webgl,webgpu").split(",");
const epochs = Number(opt("--epochs", 6));
const TFJS = opt("--tfjs", "4.22.0");
const QA_TOOLS = process.env.QA_TOOLS ?? "D:/dlway-qa-tools";
const chromePath = process.env.QA_CHROMIUM ?? path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright", "chromium-1243", "chrome-win64", "chrome.exe");
const { chromium } = await import(pathToFileURL(path.join(QA_TOOLS, "node_modules", "playwright-core", "index.mjs")).href);

const html = `<!doctype html><meta charset=utf-8><title>spread</title>
<script src="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@${TFJS}/dist/tf.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-webgpu@${TFJS}/dist/tf-backend-webgpu.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@${TFJS}/dist/tf-backend-wasm.min.js"></script>
<body>spread</body>`;
const server = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(html);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://localhost:${server.address().port}/`;

const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: ["--no-sandbox", "--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--ignore-gpu-blocklist", "--use-angle=d3d11", "--enable-gpu"],
});

/** Everything that runs in the page. */
async function runCase(page, { backend, family, seed, epochs }) {
  return page.evaluate(async ({ backend, family, seed, epochs }) => {
    // the Studio worker's seeded Math.random (mulberry32)
    const real = Math.random;
    let a = Number(seed) >>> 0;
    const seeded = () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const out = { backend, family, seed };
    try {
      if (backend === "wasm") tf.wasm.setWasmPaths(`https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@${tf.version.tfjs}/dist/`);
      const ok = await tf.setBackend(backend);
      await tf.ready();
      if (!ok || tf.getBackend() !== backend) return { ...out, skipped: `the ${backend} backend did not start (active: ${tf.getBackend()})` };
    } catch (error) {
      return { ...out, skipped: `could not start ${backend}: ${String(error).slice(0, 160)}` };
    }
    if (backend === "webgpu") {
      const info = tf.backend().adapterInfo ?? {};
      out.adapter = { vendor: info.vendor, architecture: info.architecture, description: info.description };
    } else if (backend === "webgl") {
      const gl = tf.backend().gpgpu?.gl;
      const ext = gl?.getExtension("WEBGL_debug_renderer_info");
      out.adapter = { renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null, floatTextures: tf.env().getNumber("WEBGL_VERSION") };
    }
    Math.random = seeded;
    try {
      const data = (() => {
        const rand = (() => { let s = 12345; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
        const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
        const N = 1200, T = 400;
        const make = (n, make1) => { const xs = [], ys = []; for (let i = 0; i < n; i++) { const [x, y] = make1(i); xs.push(x); ys.push(y); } return { xs, ys }; };
        if (family === "dense") return { classes: 2, ...make(N + T, () => { const f = Array.from({ length: 20 }, gauss); const y = f[0] + 0.7 * f[1] - 0.5 * f[2] * f[3] + 0.3 * gauss() > 0 ? 1 : 0; return [f, y]; }), shape: [20] };
        if (family === "cnn" || family === "resnet") return { classes: 4, ...make(N + T, (i) => { const k = i % 4; const img = Array.from({ length: 16 }, (_, r) => Array.from({ length: 16 }, (_, c) => { const on = k === 0 ? r % 4 === 0 : k === 1 ? c % 4 === 0 : k === 2 ? (r + c) % 5 === 0 : (r - c + 16) % 5 === 0; return [(on ? 1 : 0) + 0.35 * gauss()]; })); return [img, k]; }), shape: [16, 16, 1] };
        if (family === "lstm") return { classes: 3, ...make(N + T, (i) => { const k = i % 3; const f = [0.15, 0.3, 0.6][k]; const ph = rand() * 6.28; return [Array.from({ length: 20 }, (_, t) => [Math.sin(f * t * 2 + ph) + 0.25 * gauss(), Math.cos(f * t * 2 + ph) + 0.25 * gauss()]), k]; }), shape: [20, 2] };
        return { classes: 0, ...make(N + T, () => { const z = [gauss(), gauss(), gauss()]; return [[z[0], z[1], z[2], z[0] + z[1], z[1] - z[2], z[0] * 0.5 + z[2], z[2], z[0] - z[1]], 0]; }), shape: [8] };
      })();
      const N = 1200;
      const xAll = tf.tensor(data.xs);
      const xTrain = xAll.slice([0], [N]);
      const xTest = xAll.slice([N], [data.xs.length - N]);
      const yAll = data.classes ? tf.oneHot(tf.tensor1d(data.ys, "int32"), data.classes) : xAll;
      const yTrain = data.classes ? yAll.slice([0], [N]) : xTrain;
      const L = tf.layers;
      let model;
      if (family === "dense") {
        model = tf.sequential({ layers: [L.dense({ units: 64, activation: "relu", inputShape: data.shape }), L.dropout({ rate: 0.1 }), L.dense({ units: 32, activation: "relu" }), L.dense({ units: 2, activation: "softmax" })] });
      } else if (family === "cnn") {
        model = tf.sequential({ layers: [L.conv2d({ filters: 8, kernelSize: 3, activation: "relu", padding: "same", inputShape: data.shape }), L.maxPooling2d({ poolSize: 2 }), L.conv2d({ filters: 16, kernelSize: 3, activation: "relu", padding: "same" }), L.maxPooling2d({ poolSize: 2 }), L.flatten(), L.dense({ units: 4, activation: "softmax" })] });
      } else if (family === "resnet") {
        const input = tf.input({ shape: data.shape });
        let x = L.conv2d({ filters: 8, kernelSize: 3, padding: "same" }).apply(input);
        const skip = x;
        x = L.batchNormalization().apply(x);
        x = L.activation({ activation: "relu" }).apply(x);
        x = L.conv2d({ filters: 8, kernelSize: 3, padding: "same" }).apply(x);
        x = L.batchNormalization().apply(x);
        x = L.add().apply([x, skip]);
        x = L.activation({ activation: "relu" }).apply(x);
        x = L.globalAveragePooling2d({ dataFormat: "channelsLast" }).apply(x);
        model = tf.model({ inputs: input, outputs: L.dense({ units: 4, activation: "softmax" }).apply(x) });
      } else if (family === "lstm") {
        model = tf.sequential({ layers: [L.lstm({ units: 16, inputShape: data.shape }), L.dense({ units: 3, activation: "softmax" })] });
      } else {
        model = tf.sequential({ layers: [L.dense({ units: 12, activation: "relu", inputShape: data.shape }), L.dense({ units: 3, activation: "relu" }), L.dense({ units: 12, activation: "relu" }), L.dense({ units: 8 })] });
      }
      model.compile({ optimizer: tf.train.adam(0.01), loss: data.classes ? "categoricalCrossentropy" : "meanSquaredError", metrics: data.classes ? ["accuracy"] : [] });
      const history = await model.fit(xTrain, yTrain, { epochs, batchSize: 32, shuffle: true, verbose: 0 });
      out.loss = history.history.loss.map(Number);
      out.accuracy = (history.history.acc ?? history.history.accuracy ?? []).map(Number);
      const pred = model.predict(xTest);
      if (data.classes) {
        out.predictions = Array.from(await pred.argMax(-1).data()).join("");
        const labels = data.ys.slice(N);
        out.heldOutAccuracy = out.predictions.split("").filter((p, i) => Number(p) === labels[i]).length / labels.length;
      } else {
        const err = await tf.losses.meanSquaredError(xTest, pred).data();
        out.heldOutLoss = Number(err[0]);
      }
      tf.dispose([xAll, xTrain, xTest, yAll, pred]);
    } catch (error) {
      out.error = String(error?.message ?? error).slice(0, 300);
    } finally {
      Math.random = real;
    }
    return out;
  }, { backend, family, seed, epochs });
}

const families = opt("--families", "dense,cnn,resnet,lstm,autoencoder").split(",");
const report = { label, tfjs: TFJS, epochs, repeats, seed: 42, runs: [] };
for (const backend of backends) {
  // a fresh page per backend: a backend that fails to start can leave the page unusable
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: "load" });
  if (backend === backends[0]) report.userAgent = await page.evaluate(() => navigator.userAgent);
  for (const family of families) {
    for (let repeat = 0; repeat < repeats; repeat++) {
      const started = Date.now();
      let result;
      try {
        result = await runCase(page, { backend, family, seed: 42, epochs });
      } catch (error) {
        result = { backend, family, error: String(error).slice(0, 200) };
      }
      result.repeat = repeat;
      result.seconds = (Date.now() - started) / 1000;
      report.runs.push(result);
      console.log(`${backend.padEnd(7)} ${family.padEnd(12)} #${repeat}  ${result.skipped ? "skipped: " + result.skipped : result.error ? "error: " + result.error : `loss ${result.loss?.at(-1)?.toFixed(5)}  acc ${result.accuracy?.at(-1)?.toFixed(4) ?? "-"}  ${result.seconds.toFixed(1)}s`}`);
      if (result.skipped) break;
    }
  }
  await page.close();
}
if (outFile) fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
await browser.close().catch(() => {});
server.close();
process.exit(0);
