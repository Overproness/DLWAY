// Phase 5 of the OOM-recovery plan (docs/module-plans/M7-oom-recovery.md): can TensorFlow.js report an allocation failure on WebGPU and on WebGL as an error a program can
// catch, without losing the device? It allocates until something gives, on each backend, in a real browser on the computer's own GPU, and records what happened:
// the adapter, how much was allocated, whether an exception reached the page, whether the device or the context was lost, and whether the backend still works afterwards.
//
//   node scripts/webgpu-oom-spike.mjs [--out spike.json] [--mb 256] [--limit-gb 24]
//
// Needs playwright-core (QA_TOOLS, default D:/dlway-qa-tools) and a Chromium (QA_CHROMIUM). Opens a window-less Chromium with the GPU on; nothing is sent anywhere except the
// two TensorFlow.js files fetched from jsDelivr. Run it with nothing else using the GPU.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const outFile = opt("--out", null);
const chunkMb = Number(opt("--mb", 256));
const limitGb = Number(opt("--limit-gb", 24));
const TFJS = opt("--tfjs", "4.22.0");
const trialSeconds = Number(opt("--trial-seconds", 150));
const QA_TOOLS = process.env.QA_TOOLS ?? "D:/dlway-qa-tools";
const chromePath = process.env.QA_CHROMIUM ?? path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright", "chromium-1243", "chrome-win64", "chrome.exe");
const { chromium } = await import(pathToFileURL(path.join(QA_TOOLS, "node_modules", "playwright-core", "index.mjs")).href);

const html = `<!doctype html><meta charset=utf-8><title>spike</title>
<script src="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@${TFJS}/dist/tf.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-webgpu@${TFJS}/dist/tf-backend-webgpu.min.js"></script>
<body>spike</body>`;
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
const page = await browser.newPage();
const logs = [];
page.on("console", (m) => logs.push(`${m.type()}: ${m.text().slice(0, 300)}`));
page.on("pageerror", (e) => logs.push(`pageerror: ${String(e).slice(0, 300)}`));
await page.goto(url, { waitUntil: "load" });

const report = { tfjs: TFJS, chunkMb, limitGb, userAgent: await page.evaluate(() => navigator.userAgent) };
report.environment = await page.evaluate(async () => {
  const out = { hasWebGpu: !!navigator.gpu, secureContext: window.isSecureContext };
  if (navigator.gpu) {
    const adapter = await navigator.gpu.requestAdapter();
    out.adapter = adapter ? { vendor: adapter.info?.vendor, architecture: adapter.info?.architecture, description: adapter.info?.description, device: adapter.info?.device, isFallback: adapter.isFallbackAdapter, maxBufferSize: Number(adapter.limits.maxBufferSize), maxStorageBufferBindingSize: Number(adapter.limits.maxStorageBufferBindingSize) } : null;
  }
  return out;
});

/** One backend: allocate `chunkMb` tensors (and touch them with an op, so they are really made) until an error, the limit, or a lost device. */
async function trial(page, backend) {
  return page.evaluate(async ({ backend, chunkMb, limitGb }) => {
    const result = { backend };
    const lost = [];
    const errors = [];
    try {
      const ok = await tf.setBackend(backend);
      await tf.ready();
      result.backendSet = ok;
      result.active = tf.getBackend();
      if (result.active !== backend) return { ...result, skipped: `the ${backend} backend is not available here (active: ${result.active})` };
    } catch (error) {
      return { ...result, skipped: `could not start the ${backend} backend: ${String(error).slice(0, 200)}` };
    }
    if (backend === "webgpu") {
      const device = tf.backend().device;
      device.lost.then((info) => lost.push({ reason: info.reason, message: String(info.message).slice(0, 300) }));
      device.addEventListener("uncapturederror", (event) => errors.push(String(event.error?.message ?? event.error).slice(0, 300)));
    } else {
      const canvas = tf.backend().gpgpu?.gl?.canvas;
      canvas?.addEventListener("webglcontextlost", () => lost.push({ reason: "webglcontextlost" }));
    }
    const side = Math.round(Math.sqrt((chunkMb * 1024 * 1024) / 4));
    const held = [];
    let thrown = null;
    const started = performance.now();
    try {
      while (held.length * chunkMb < limitGb * 1024 && lost.length === 0 && errors.length === 0) {
        const t = tf.ones([side, side]).mul(2);
        held.push(t);
        await t.data(); // makes the work happen, and brings any failure back
      }
    } catch (error) {
      thrown = { name: error?.name, message: String(error?.message ?? error).slice(0, 400) };
    }
    result.allocatedMb = held.length * chunkMb;
    result.seconds = (performance.now() - started) / 1000;
    result.thrown = thrown;
    result.uncapturedErrors = errors;
    result.lost = lost;
    result.stoppedBecause = thrown ? "an exception reached the page" : lost.length ? "the device or context was lost" : errors.length ? "an uncaptured GPU error" : "the limit was reached with nothing going wrong";
    // what is left of the backend: let the tensors go and do a small piece of work
    await new Promise((r) => setTimeout(r, 300));
    try {
      held.forEach((t) => t.dispose());
      result.tensorsAfterDispose = tf.memory().numTensors;
      const probe = tf.tensor1d([1, 2, 3]).mul(2);
      result.afterwards = { works: Array.from(await probe.data()).join(",") === "2,4,6", backend: tf.getBackend() };
      probe.dispose();
    } catch (error) {
      result.afterwards = { works: false, error: String(error?.message ?? error).slice(0, 300) };
    }
    return result;
  }, { backend, chunkMb, limitGb });
}

report.trials = [];
for (const backend of ["webgpu", "webgl"]) {
  // a fresh page per backend: a lost device, or a crashed tab, cannot be recovered in the same page
  const fresh = await browser.newPage();
  fresh.on("console", (m) => logs.push(`${m.type()}: ${m.text().slice(0, 300)}`));
  await fresh.goto(url, { waitUntil: "load" });
  try {
    // a page that stops answering (a lost GPU process can leave it hung) is a result too
    report.trials.push(await Promise.race([trial(fresh, backend), new Promise((resolve) => setTimeout(() => resolve({ backend, hung: `the page did not answer within ${trialSeconds} s` }), trialSeconds * 1000))]));
  } catch (error) {
    report.trials.push({ backend, crashed: String(error).slice(0, 300) });
  }
  await fresh.close().catch(() => {});
}
report.consoleTail = logs.slice(-12);
console.log(JSON.stringify(report, null, 2));
if (outFile) fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
await browser.close().catch(() => {});
server.close();
process.exit(0);
