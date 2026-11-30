// The ONNX Runtime WebGPU spike (module plan M11 Phase 2, decision D3): how fast a published page answers on ONNX Runtime's WebGPU engine, against its WebAssembly engine
// (what pages use today) and TensorFlow.js on WebGL and WebGPU, on the same models in the same browser, and whether the answers agree. It decides nothing: the numbers are for D3.
//
//   1. write the models:  DLWAY_ORT_SPIKE_OUT=<dir> npx vitest run __tests__/live/ortSpikeFixtures.live.test.ts
//   2. time them:         node scripts/ort-webgpu-spike.mjs --models <dir> [--label rtx3050] [--out result.json] [--runs 30]
//
// The page is served from localhost (a secure context, so WebGPU is offered); ONNX Runtime and TensorFlow.js come from jsDelivr at the versions the Studio pins.
// Chromium is Playwright's (QA_CHROMIUM overrides it), started with the flags the earlier GPU spikes used.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const dir = opt("--models", null);
if (!dir) throw new Error("--models <folder written by ortSpikeFixtures.live.test.ts>");
const label = opt("--label", "this-computer");
const outFile = opt("--out", null);
const runs = Number(opt("--runs", 30));
const QA_TOOLS = process.env.QA_TOOLS ?? "D:/dlway-qa-tools";
const chromePath = process.env.QA_CHROMIUM ?? path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright", "chromium-1243", "chrome-win64", "chrome.exe");
const { chromium } = await import(pathToFileURL(path.join(QA_TOOLS, "node_modules", "playwright-core", "index.mjs")).href);

const pins = fs.readFileSync(path.join(process.cwd(), "lib", "deploy", "pins.ts"), "utf8");
const ORT_VERSION = /ORT_VERSION = "([^"]+)"/.exec(pins)[1];
const TFJS_VERSION = /TFJS_VERSION = "([^"]+)"/.exec(pins)[1];

const models = fs.readdirSync(dir).filter((name) => fs.existsSync(path.join(dir, name, "info.json")));
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]);
  if (url === "/") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end("<!doctype html><meta charset=utf-8><title>ort spike</title><body>spike</body>");
  }
  const file = path.join(dir, url.replace(/^\/models\//, ""));
  if (!file.startsWith(path.resolve(dir)) || !fs.existsSync(file)) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "content-type": file.endsWith(".json") ? "application/json" : "application/octet-stream" });
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://localhost:${server.address().port}`;

const browser = await chromium.launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox", "--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--ignore-gpu-blocklist", "--use-angle=d3d11", "--enable-gpu", ...(args.includes("--high-performance") ? ["--force_high_performance_gpu"] : [])] });
const page = await browser.newPage();
const logs = [];
page.on("console", (m) => logs.push(m.text().slice(0, 300)));
await page.goto(`${base}/`);

const result = await page.evaluate(
  async ({ base, models, runs, ORT_VERSION, TFJS_VERSION }) => {
    const load = (src) => new Promise((resolve, reject) => { const s = document.createElement("script"); s.src = src; s.onload = resolve; s.onerror = () => reject(new Error(`could not load ${src}`)); document.head.append(s); });
    await load(`https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@${TFJS_VERSION}/dist/tf.min.js`);
    await load(`https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-webgpu@${TFJS_VERSION}/dist/tf-backend-webgpu.min.js`);
    await load(`https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/ort.webgpu.min.js`);
    const ort = window.ort;
    ort.env.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
    const out = { adapter: adapter ? { vendor: adapter.info?.vendor, architecture: adapter.info?.architecture, description: adapter.info?.description } : null, models: [] };
    const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const randomInput = (n) => { let s = 7; return Float32Array.from({ length: n }, () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }); };

    for (const name of models) {
      const info = await (await fetch(`${base}/models/${name}/info.json`)).json();
      const onnxBytes = new Uint8Array(await (await fetch(`${base}/models/${name}/model.onnx`)).arrayBuffer());
      const row = { name, params: info.params, input: info.input, engines: [] };
      for (const batch of [1, 32]) {
        const shape = [batch, ...info.input];
        const data = randomInput(shape.reduce((a, b) => a * b, 1));
        let reference = null;
        const time = async (engine, fn) => {
          const entry = { engine, batch };
          try {
            const started = performance.now();
            const first = await fn();
            entry.firstMs = performance.now() - started;
            const times = [];
            let last = first;
            for (let i = 0; i < runs; i++) { const t = performance.now(); last = await fn(); times.push(performance.now() - t); }
            entry.medianMs = median(times);
            if (!reference) reference = last;
            else entry.maxDiff = last.reduce((m, v, i) => Math.max(m, Math.abs(v - reference[i])), 0);
          } catch (error) {
            entry.error = String(error && error.message ? error.message : error).slice(0, 200);
          }
          row.engines.push(entry);
        };
        // ONNX Runtime: WebAssembly (today's pages), then WebGPU.
        for (const provider of ["wasm", "webgpu"]) {
          let session = null;
          await time(`ort-${provider}`, async () => {
            session ??= await ort.InferenceSession.create(onnxBytes, { executionProviders: [provider] });
            const feeds = { [session.inputNames[0]]: new ort.Tensor("float32", data, shape) };
            const results = await session.run(feeds);
            return Array.from(results[session.outputNames[0]].data);
          });
          await session?.release?.();
        }
        // TensorFlow.js: WebGL (today's pages), then WebGPU.
        for (const backend of ["webgl", "webgpu"]) {
          let model = null;
          await time(`tfjs-${backend}`, async () => {
            if (!model) {
              await tf.setBackend(backend);
              await tf.ready();
              model = await tf.loadLayersModel(`${base}/models/${name}/model.json`);
            }
            const x = tf.tensor(data, shape);
            const y = model.predict(x);
            const values = Array.from(await y.data());
            x.dispose();
            y.dispose();
            return values;
          });
          model?.dispose();
        }
      }
      out.models.push(row);
    }
    return out;
  },
  { base, models, runs, ORT_VERSION, TFJS_VERSION },
);
await browser.close();
server.close();

const report = { label, at: new Date().toISOString(), ortVersion: ORT_VERSION, tfjsVersion: TFJS_VERSION, runs, ...result, logs: logs.filter((l) => /error|warn/i.test(l)).slice(0, 20) };
if (outFile) fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
console.log(`adapter: ${JSON.stringify(report.adapter)}`);
for (const m of report.models) {
  console.log(`\n${m.name} (${m.params.toLocaleString()} weights, input ${m.input.join("×")})`);
  for (const e of m.engines) console.log(`  batch ${String(e.batch).padStart(2)}  ${e.engine.padEnd(12)} ${e.error ? `error: ${e.error}` : `first ${e.firstMs.toFixed(1)} ms, median ${e.medianMs.toFixed(2)} ms${e.maxDiff !== undefined ? `, largest difference from ort-wasm ${e.maxDiff.toExponential(1)}` : ""}`}`);
}
