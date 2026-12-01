// Phase 4 of the offline-copilot plan (docs/module-plans/M12-offline-canvas-copilot.md, "Route 2: in the browser, spike first"): can a small model run in the browser on WebGPU well enough to
// edit a canvas? It loads each candidate with WebLLM (MLC), times the load and the answers, and asks it for the structured edit the canvas commands need, under a JSON schema, for a set of
// tasks whose right answer is known. What it records per model: download-and-compile time, tokens a second, how many answers were valid JSON, and how many were the right edit.
//
//   node scripts/webllm-spike.mjs --models Qwen2.5-0.5B-Instruct-q4f16_1-MLC,Qwen2.5-1.5B-Instruct-q4f16_1-MLC --out spike.json
//
// Needs playwright-core (QA_TOOLS) and a Chromium (QA_CHROMIUM). Downloads the model files from Hugging Face (a few hundred MB to about 1 GB each) and WebLLM from jsDelivr; nothing else leaves
// the machine, and no prompt is anything but the fixed tasks below. Run with nothing else using the GPU.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const models = opt("--models", "Qwen2.5-0.5B-Instruct-q4f16_1-MLC").split(",");
const outFile = opt("--out", null);
const loadSeconds = Number(opt("--load-seconds", 900));
const QA_TOOLS = process.env.QA_TOOLS ?? "D:/dlway-qa-tools";
const chromePath = process.env.QA_CHROMIUM ?? path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright", "chromium-1243", "chrome-win64", "chrome.exe");
const { chromium } = await import(pathToFileURL(path.join(QA_TOOLS, "node_modules", "playwright-core", "index.mjs")).href);

// The canvas the model is told about: a short description of the layers by their canvas names, the way `builder.describe` would give it.
const CANVAS = ["Input 28x28x1", "Conv2D 1 (32 filters, 3x3, relu)", "MaxPool2D 1 (2x2)", "Conv2D 2 (64 filters, 3x3, relu)", "MaxPool2D 2 (2x2)", "Flatten 1", "Dense 1 (128 units, relu)", "Dropout 1 (rate 0.5)", "Dense 2 (10 units, softmax)", "Output 1 (classification, target label)"].join("\n");

// One edit as the canvas command layer understands it: an operation with the fields that operation needs and no others (a schema that lists every field of every operation lets a small
// model fill the last one in and stop, which is what the first version of this spike measured: valid JSON, 1 right edit in 8).
const FIELDS = { type: "object", additionalProperties: true };
const SCHEMA = {
  anyOf: [
    { type: "object", properties: { op: { const: "addBlock" }, block: { enum: ["conv", "residual", "classifierHead", "dropout"] }, after: { type: "string" }, fields: FIELDS }, required: ["op", "block", "after"] },
    { type: "object", properties: { op: { const: "setFields" }, layer: { type: "string" }, fields: FIELDS }, required: ["op", "layer", "fields"] },
    { type: "object", properties: { op: { const: "removeLayer" }, layer: { type: "string" } }, required: ["op", "layer"] },
    { type: "object", properties: { op: { const: "setTraining" }, fields: FIELDS }, required: ["op", "fields"] },
    { type: "object", properties: { op: { const: "clarify" }, question: { type: "string" } }, required: ["op", "question"] },
  ],
};

// Tasks with a known right answer: the operation, and the fields that must be present with these values (the layer names are compared as written on the canvas).
const TASKS = [
  { say: "add a conv block with 64 filters after MaxPool2D 1", expect: { op: "addBlock", block: "conv", after: "MaxPool2D 1", fields: { filters: 64 } } },
  { say: "make Dense 1 narrower, 64 units", expect: { op: "setFields", layer: "Dense 1", fields: { units: 64 } } },
  { say: "remove Dropout 1", expect: { op: "removeLayer", layer: "Dropout 1" } },
  { say: "set the dropout rate to 0.3", expect: { op: "setFields", layer: "Dropout 1", fields: { rate: 0.3 } } },
  { say: "put a dropout after Dense 1", expect: { op: "addBlock", block: "dropout", after: "Dense 1" } },
  { say: "train for 20 epochs with batch size 64", expect: { op: "setTraining", fields: { epochs: 20, batchSize: 64 } } },
  { say: "change Conv2D 2 to 128 filters", expect: { op: "setFields", layer: "Conv2D 2", fields: { filters: 128 } } },
  { say: "make the Dense narrower", expect: { op: "clarify" } }, // two layers are called Dense: a question, not a guess
];

const html = `<!doctype html><meta charset=utf-8><title>webllm</title><body>spike</body>`;
const server = http.createServer((req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html); });
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://localhost:${server.address().port}/`;

// a profile that is kept, so the model's files (hundreds of MB) are downloaded once, not for every run of this script
const profile = opt("--profile", "D:/dlway-webllm-profile");
const browser = await chromium.launchPersistentContext(profile, {
  executablePath: chromePath,
  headless: true,
  args: ["--no-sandbox", "--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--ignore-gpu-blocklist", "--use-angle=d3d11", "--enable-gpu"],
});

const report = { webllm: null, adapter: null, models: [] };
for (const model of models) {
  const page = await browser.newPage();
  const logs = [];
  page.on("console", (m) => logs.push(m.text().slice(0, 200)));
  await page.goto(url, { waitUntil: "load" });
  const started = Date.now();
  const result = await Promise.race([
    page.evaluate(async ({ model, canvas, schema, tasks }) => {
      const out = { model };
      try {
        const webllm = await import("https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.79/+esm");
        out.available = webllm.prebuiltAppConfig.model_list.some((m) => m.model_id === model);
        if (!out.available) return { ...out, error: "the model is not in WebLLM's prebuilt list: " + webllm.prebuiltAppConfig.model_list.map((m) => m.model_id).filter((id) => /Qwen2.5|Llama-3.2|gemma|Phi/.test(id)).slice(0, 20).join(", ") };
        const adapter = await navigator.gpu?.requestAdapter();
        out.adapter = adapter ? { vendor: adapter.info?.vendor, architecture: adapter.info?.architecture, f16: adapter.features.has("shader-f16") } : null;
        const t0 = performance.now();
        let last = 0;
        const engine = await webllm.CreateMLCEngine(model, { initProgressCallback: (p) => { if (p.progress - last > 0.1) { last = p.progress; console.log("load " + Math.round(p.progress * 100) + "% " + String(p.text).slice(0, 80)); } } });
        out.loadSeconds = (performance.now() - t0) / 1000;
        const system = "You edit a neural-network canvas. Answer with one JSON object describing the edit, using the layer names exactly as written on the canvas. If a layer name is ambiguous, answer {\"op\":\"clarify\",\"question\":...}.\nThe canvas:\n" + canvas;
        out.answers = [];
        let tokens = 0, ms = 0;
        for (const task of tasks) {
          const t = performance.now();
          let text = "", error = null;
          try {
            const reply = await engine.chat.completions.create({ messages: [{ role: "system", content: system }, { role: "user", content: task.say }], temperature: 0, max_tokens: 160, response_format: { type: "json_object", schema: JSON.stringify(schema) } });
            text = reply.choices[0].message.content ?? "";
            tokens += reply.usage?.completion_tokens ?? 0;
          } catch (e) { error = String(e).slice(0, 160); }
          const took = performance.now() - t;
          ms += took;
          let parsed = null;
          try { parsed = JSON.parse(text); } catch { /* invalid */ }
          out.answers.push({ say: task.say, text: text.slice(0, 300), parsed, error, ms: Math.round(took) });
        }
        out.tokensPerSecond = ms > 0 ? tokens / (ms / 1000) : null;
        await engine.unload();
      } catch (e) {
        out.error = String(e?.message ?? e).slice(0, 300);
      }
      return out;
    }, { model, canvas: CANVAS, schema: SCHEMA, tasks: TASKS }),
    new Promise((resolve) => setTimeout(() => resolve({ model, error: `did not finish within ${loadSeconds} s` }), loadSeconds * 1000)),
  ]);
  result.wallSeconds = (Date.now() - started) / 1000;
  // score: valid JSON with the right op, the right layer name where one is expected, and the fields that were asked for
  const score = (answer, expect) => {
    const p = answer.parsed;
    if (!p || typeof p !== "object") return { valid: false, right: false };
    const same = (a, b) => (typeof b === "number" ? Number(a) === b : String(a) === String(b));
    let right = p.op === expect.op;
    for (const key of ["after", "layer", "block"]) if (expect[key] !== undefined) right = right && same(p[key], expect[key]);
    for (const [k, v] of Object.entries(expect.fields ?? {})) {
      const fields = p.fields ?? {};
      const alias = { filters: ["filters", "out_channels"], units: ["units"], rate: ["rate", "p", "dropout"], epochs: ["epochs"], batchSize: ["batchSize", "batch_size"] }[k] ?? [k];
      right = right && alias.some((a) => fields[a] !== undefined && same(fields[a], v));
    }
    return { valid: true, right };
  };
  result.scores = (result.answers ?? []).map((a, i) => ({ say: a.say, ...score(a, TASKS[i].expect) }));
  result.validJson = result.scores.filter((s) => s.valid).length;
  result.rightEdit = result.scores.filter((s) => s.right).length;
  result.tasks = TASKS.length;
  result.consoleTail = logs.slice(-4);
  report.models.push(result);
  console.log(`${model}: ${result.error ? "ERROR " + result.error : `load ${result.loadSeconds?.toFixed(0)} s, ${result.tokensPerSecond?.toFixed(1)} tok/s, valid JSON ${result.validJson}/${TASKS.length}, right edit ${result.rightEdit}/${TASKS.length}`}`);
  await page.close().catch(() => {});
}
if (outFile) fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
await browser.close().catch(() => {});
server.close();
process.exit(0);
