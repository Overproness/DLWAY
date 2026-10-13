// The standalone inference pages a model exports as: one HTML file each, no build step. A trained model's page
// loads the model from an embedded copy of its artifact; a Hugging Face model's page fetches it from the Hub.
// Shared by the Deployment view's "Export playground" and the pipeline package step, so both build their page
// with the same code.

import type { ModelArtifactFile } from "./modelArtifact";
import { inferModalityFromTask, type HFModelSelection } from "./huggingFacePipeline";

/** Escapes text placed in HTML markup (a model name is user-chosen). */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** JSON safe to place inside a <script> element: a "</script>" (or "<!--") inside a class name or
 *  feature name must not end the script or open a comment. */
function embedJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function safeFileName(name: string): string {
  return (name || "dlway-model").replace(/[^a-z0-9-_]+/gi, "-").replace(/^-|-$/g, "");
}

/** The TF.js build a trained model's page loads. The hash is of that exact file (the same bytes as the installed
 *  @tensorflow/tfjs 4.22.0 dist/tf.min.js), so a changed or tampered file is refused by the browser. Change the version and the
 *  hash together: __tests__/lib/ml/standaloneExport.test.ts checks them against the installed package. */
export const TFJS_PAGE_VERSION = "4.22.0";
export const TFJS_PAGE_URL = `https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@${TFJS_PAGE_VERSION}/dist/tf.min.js`;
export const TFJS_PAGE_INTEGRITY = "sha384-vE8hbVJ4lezako5rlvE7bY0BVzWlFhZncPlckrqNwcUQpVtgbENTgZ8TBbnPjZre";

/** The transformers.js a Hugging Face model's page imports. Pinned, so a new major version cannot break an exported page.
 *  A module import cannot carry an integrity hash, which is why this one has none. */
export const TRANSFORMERS_JS_PAGE_VERSION = "4.2.0";

// Page script shared by both pages. Plain DOM calls: nothing a model, feature or class is called is ever parsed as markup.
const MAKE_HELPER = [
  "function make(tag, props) {",
  "  var node = document.createElement(tag);",
  "  Object.keys(props || {}).forEach(function(key) { node.setAttribute(key, props[key]); });",
  "  return node;",
  "}",
];

const PAGE_STYLES = [
  "body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;margin:0;background:#0f1117;color:#f8fafc}",
  "main{max-width:720px;margin:0 auto;padding:32px}",
  "textarea,input[type=file],input[type=number]{width:100%;box-sizing:border-box;border:1px solid #334155;border-radius:8px;background:#111827;color:#e5e7eb;padding:10px}",
  "textarea{min-height:100px}",
  ".field{display:block;margin-top:8px;font-size:12px;color:#94a3b8}",
  "button{border:0;border-radius:6px;background:#6366f1;color:white;padding:10px 16px;font-weight:600;cursor:pointer;margin-top:14px}",
  "button:disabled{opacity:.5;cursor:not-allowed}",
  "pre{white-space:pre-wrap;background:#111827;border:1px solid #334155;border-radius:8px;padding:14px;margin-top:14px}",
  ".meta{color:#94a3b8;font-size:13px}",
];

/** What a page needs to read a head's input: the encoder run first, in the page, from transformers.js (a module import, with the same
 *  pin the Hugging Face page uses). `poolTokens` is the page's copy of lib/ml/encoders.ts's: the export test runs both on the same
 *  numbers, so keep the two in step. */
const ENCODER_PAGE_LINES = [
  "var ENCODER = ARTIFACT.encoder;",
  "function poolTokens(data, dims, pooling, normalize) {",
  "  var n = dims[0], tokens = dims.length === 3 ? dims[1] : 1, size = dims[dims.length - 1];",
  "  var out = new Float32Array(n * size);",
  "  for (var i = 0; i < n; i++) {",
  "    var base = i * tokens * size;",
  "    if (dims.length === 2 || pooling === 'cls') {",
  "      for (var d = 0; d < size; d++) out[i * size + d] = data[base + d];",
  "    } else {",
  "      for (var t = 0; t < tokens; t++) for (var e = 0; e < size; e++) out[i * size + e] += data[base + t * size + e];",
  "      for (var f = 0; f < size; f++) out[i * size + f] /= tokens;",
  "    }",
  "  }",
  "  if (normalize) {",
  "    for (var o = 0; o < out.length; o += size) {",
  "      var sum = 0;",
  "      for (var k = 0; k < size; k++) sum += out[o + k] * out[o + k];",
  "      var length = Math.sqrt(sum) || 1;",
  "      for (var m = 0; m < size; m++) out[o + m] /= length;",
  "    }",
  "  }",
  "  return out;",
  "}",
  "var encoderPromise = null;",
  "function loadEncoder() {",
  "  if (!encoderPromise) {",
  `    encoderPromise = import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@${TRANSFORMERS_JS_PAGE_VERSION}").then(function(hf) {`,
  "      var task = ENCODER.kind === 'text' ? 'feature-extraction' : 'image-feature-extraction';",
  "      return hf.pipeline(task, ENCODER.modelId, { dtype: ENCODER.dtype, progress_callback: function(p) { output.textContent = 'Loading the encoder ' + ENCODER.modelId + ': ' + (p.file || p.status || ''); } }).then(function(pipe) { return { hf: hf, pipe: pipe }; });",
  "    });",
  "  }",
  "  return encoderPromise;",
  "}",
  "// One input at a time: a quantized encoder's vector depends on its batch, and training embedded one at a time.",
  "async function embedInput() {",
  "  var encoder = await loadEncoder();",
  "  var vector;",
  "  if (ENCODER.kind === 'text') {",
  "    var text = document.getElementById('textInput').value;",
  "    if (!text.trim()) throw new Error('Enter some text first.');",
  "    var answered = await encoder.pipe([text], { pooling: ENCODER.pooling || 'mean', normalize: !!ENCODER.normalize });",
  "    vector = Array.from(answered.data);",
  "  } else {",
  "    var file = document.getElementById('fileInput').files[0];",
  "    if (!file) throw new Error('Choose an image file first.');",
  "    var image = await encoder.hf.RawImage.fromBlob(file);",
  "    var tokens = await encoder.pipe([image]);",
  "    vector = Array.from(poolTokens(tokens.data, tokens.dims, ENCODER.pooling || 'cls', !!ENCODER.normalize));",
  "  }",
  "  if (vector.length !== ENCODER.dimension) throw new Error('The encoder answered with ' + vector.length + ' numbers; this model was trained on ' + ENCODER.dimension + '.');",
  "  return tf.tensor2d([vector], [1, vector.length]);",
  "}",
];

// ── Standalone export: a real, self-contained inference HTML (no build step) ─
// Built from plain string lines (never backtick template literals) so this
// generator never has to worry about escaping nested template syntax.
export function buildTrainedStandaloneHtml(artifact: ModelArtifactFile): string {
  const scriptLines = [
    "const ARTIFACT = " + embedJson(artifact) + ";",
    "function base64ToArrayBuffer(base64) {",
    "  var binary = atob(base64);",
    "  var bytes = new Uint8Array(binary.length);",
    "  for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);",
    "  return bytes.buffer;",
    "}",
    "function hashToken(token, vocabSize) {",
    "  var hash = 0;",
    "  for (var i = 0; i < token.length; i++) hash = (hash * 31 + token.charCodeAt(i)) >>> 0;",
    "  return (hash % (vocabSize - 1)) + 1;",
    "}",
    "function tokenizeText(text, sequenceLength, vocabSize) {",
    "  var tokens = text.toLowerCase().match(/[a-z0-9]+/g) || [];",
    "  var ids = tokens.slice(0, sequenceLength).map(function(t) { return hashToken(t, vocabSize); });",
    "  while (ids.length < sequenceLength) ids.push(0);",
    "  return ids;",
    "}",
    "var model = null;",
    "var inputArea = document.getElementById('inputArea');",
    "var output = document.getElementById('output');",
    "var runBtn = document.getElementById('run');",
    "var MODALITY_INPUT = ARTIFACT.modality.input;",
    "var MODALITY_OUTPUT = ARTIFACT.modality.output;",
    ...(artifact.encoder ? ENCODER_PAGE_LINES : []),
    ...MAKE_HELPER,
    "function buildInputUI() {",
    "  inputArea.textContent = '';",
    "  if (MODALITY_INPUT === 'image') {",
    "    inputArea.appendChild(make('input', { type: 'file', id: 'fileInput', accept: 'image/*' }));",
    "  } else if (MODALITY_INPUT === 'text') {",
    "    inputArea.appendChild(make('textarea', { id: 'textInput', placeholder: 'Enter text' }));",
    "  } else if (MODALITY_INPUT === 'tabular') {",
    "    var names = (ARTIFACT.featureNames && ARTIFACT.featureNames.length) ? ARTIFACT.featureNames : ARTIFACT.inputShape.map(function(_, i) { return 'feature_' + i; });",
    "    names.forEach(function(n) {",
    "      var label = make('label', { 'class': 'field' });",
    "      label.appendChild(document.createTextNode(n));",
    "      label.appendChild(make('input', { type: 'number', 'data-feature': n }));",
    "      inputArea.appendChild(label);",
    "    });",
    "  } else {",
    "    var note = make('p', { 'class': 'meta' });",
    "    note.textContent = 'This model\\'s input modality (\"' + MODALITY_INPUT + '\") is not supported in the standalone export.';",
    "    inputArea.appendChild(note);",
    "    runBtn.disabled = true;",
    "  }",
    "}",
    "async function getInputTensor() {",
    ...(artifact.encoder ? ["  if (ENCODER) return await embedInput();"] : []),
    "  if (MODALITY_INPUT === 'image') {",
    "    var file = document.getElementById('fileInput').files[0];",
    "    if (!file) throw new Error('Choose an image file first.');",
    "    var el = await new Promise(function(resolve, reject) {",
    "      var url = URL.createObjectURL(file);",
    "      var img = new Image();",
    "      img.onload = function() { URL.revokeObjectURL(url); resolve(img); };",
    "      img.onerror = reject;",
    "      img.src = url;",
    "    });",
    "    var dims = ARTIFACT.inputShape.filter(function(d) { return d > 1; });",
    "    var h = dims[0] || 224, w = dims[1] || 224;",
    "    var lastDim = ARTIFACT.inputShape[ARTIFACT.inputShape.length - 1];",
    "    var channels = (lastDim === 1 || lastDim === 3 || lastDim === 4) ? lastDim : 3;",
    "    return tf.tidy(function() {",
    "      return tf.image.resizeBilinear(tf.browser.fromPixels(el, channels), [h, w]).toFloat().div(255).expandDims(0);",
    "    });",
    "  }",
    "  if (MODALITY_INPUT === 'text') {",
    "    var text = document.getElementById('textInput').value;",
    "    var seqLen = ARTIFACT.inputShape[0] || 128;",
    "    var vocabSize = (ARTIFACT.tokenizer && ARTIFACT.tokenizer.vocabSize) || 10000;",
    "    var ids = tokenizeText(text, seqLen, vocabSize);",
    "    return tf.tensor2d([ids], [1, seqLen], 'int32');",
    "  }",
    "  if (MODALITY_INPUT === 'tabular') {",
    "    var fields = Array.prototype.slice.call(document.querySelectorAll('[data-feature]'));",
    "    var values = fields.map(function(el) { return Number(el.value) || 0; });",
    "    return tf.tensor2d([values], [1, values.length]);",
    "  }",
    "  throw new Error('Unsupported input modality: ' + MODALITY_INPUT);",
    "}",
    // The page's copy of lib/ml/decodeOutputs.ts. One sigmoid unit is a binary model: its value is the probability of
    // the second class. Keep the two in step; the export test runs both on the same rows.
    "function decodeScores(data, classNames) {",
    "  var scores = data.length === 1 ? [1 - data[0], data[0]] : data;",
    "  var names = (classNames && classNames.length === scores.length) ? classNames : scores.map(function(_, i) { return 'class_' + i; });",
    "  return names.map(function(label, i) { return { label: label, score: scores[i] }; }).sort(function(a, b) { return b.score - a.score; });",
    "}",
    "function rankedLines(ranked) {",
    "  return ranked.map(function(r) { return r.label + ': ' + (r.score * 100).toFixed(1) + '%'; }).join('\\n');",
    "}",
    "async function formatOutput(t) {",
    "  var data = Array.from(await t.data());",
    "  if (MODALITY_OUTPUT === 'classification') return rankedLines(decodeScores(data, ARTIFACT.classNames));",
    "  if (MODALITY_OUTPUT === 'regression') return 'Predicted value: ' + data[0];",
    "  if (MODALITY_OUTPUT === 'text') return 'Token IDs (no vocabulary available to decode): ' + data.slice(0, 32).join(', ');",
    "  return JSON.stringify(data);",
    "}",
    "function formatHead(head, data) {",
    "  if (head.taskType === 'regression') return 'Predicted value: ' + data[0];",
    "  return rankedLines(decodeScores(data, head.classNames));",
    "}",
    "runBtn.onclick = async function() {",
    "  output.textContent = 'Running...';",
    "  try {",
    "    if (!model) throw new Error('Model still loading');",
    "    var xs = await getInputTensor();",
    "    var result = model.predict(xs);",
    "    var list = Array.isArray(result) ? result : [result];",
    "    if (ARTIFACT.heads && ARTIFACT.heads.length > 1 && list.length === ARTIFACT.heads.length) {",
    "      var parts = [];",
    "      for (var h = 0; h < list.length; h++) {",
    "        parts.push(ARTIFACT.heads[h].name + ' (' + ARTIFACT.heads[h].targetColumn + ')\\n' + formatHead(ARTIFACT.heads[h], Array.from(await list[h].data())));",
    "      }",
    "      output.textContent = parts.join('\\n\\n');",
    "    } else {",
    "      output.textContent = await formatOutput(list[0]);",
    "    }",
    "    xs.dispose();",
    "    list.forEach(function(r) { r.dispose(); });",
    "  } catch (e) {",
    "    output.textContent = 'Error: ' + (e && e.message ? e.message : e);",
    "  }",
    "};",
    "(async function() {",
    "  buildInputUI();",
    "  var weightData = base64ToArrayBuffer(ARTIFACT.weightDataBase64);",
    "  model = await tf.loadLayersModel(tf.io.fromMemory(ARTIFACT.topology, ARTIFACT.weightSpecs, weightData));",
    "  output.textContent = 'Model ready - ' + model.countParams().toLocaleString() + ' parameters.'" + (artifact.encoder ? " + ' The first run also downloads the encoder, ' + ENCODER.modelId + '.'" : "") + ";",
    "})();",
  ];

  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(artifact.modelName)}: DLWAY Deployment</title>`,
    `<script src="${TFJS_PAGE_URL}" integrity="${TFJS_PAGE_INTEGRITY}" crossorigin="anonymous"></` + "script>",
    "<style>",
    ...PAGE_STYLES,
    "</style>",
    "</head>",
    "<body>",
    "<main>",
    `<h1>${escapeHtml(artifact.modelName)}</h1>`,
    `<p class="meta">Input: ${escapeHtml(artifact.modality.input)}${artifact.encoder ? ` (read by ${escapeHtml(artifact.encoder.modelId)}, then classified here)` : ""} · Output: ${escapeHtml(artifact.heads && artifact.heads.length > 1 ? `${artifact.heads.length} outputs (${artifact.heads.map((h) => h.name).join(", ")})` : artifact.modality.output)} · Exported from DLWAY</p>`,
    '<div id="inputArea"></div>',
    '<button id="run">Run Inference</button>',
    '<pre id="output">Loading model…</pre>',
    "<script>",
    scriptLines.join("\n"),
    "</" + "script>",
    "</main>",
    "</body>",
    "</html>",
  ].join("\n");
}

// ── Standalone export of a pretrained Hugging Face model, run in the browser by transformers.js ────────────────────────
export function buildHubStandaloneHtml(selection: HFModelSelection): string {
  const modality = inferModalityFromTask(selection.task);
  const scriptLines = [
    `import { pipeline } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@${TRANSFORMERS_JS_PAGE_VERSION}";`,
    "var MODALITY_INPUT = " + embedJson(modality.input) + ";",
    "var inputArea = document.getElementById('inputArea');",
    "var output = document.getElementById('output');",
    "var runBtn = document.getElementById('run');",
    ...MAKE_HELPER,
    "function buildInputUI() {",
    "  inputArea.textContent = '';",
    "  if (MODALITY_INPUT === 'image') inputArea.appendChild(make('input', { type: 'file', id: 'fileInput', accept: 'image/*' }));",
    "  else if (MODALITY_INPUT === 'audio') inputArea.appendChild(make('input', { type: 'file', id: 'fileInput', accept: 'audio/*' }));",
    "  else inputArea.appendChild(make('textarea', { id: 'textInput', placeholder: 'Enter text' }));",
    "}",
    "var pipe = null;",
    "buildInputUI();",
    "runBtn.disabled = true;",
    "pipeline(" + embedJson(selection.task) + ", " + embedJson(selection.modelId) + ", {",
    "  progress_callback: function(p) { output.textContent = 'Loading: ' + (p.status || '') + ' ' + (p.file || ''); },",
    "}).then(function(p) {",
    "  pipe = p; runBtn.disabled = false; output.textContent = 'Model ready.';",
    "}).catch(function(e) {",
    "  output.textContent = 'Could not load the model: ' + (e && e.message ? e.message : e);",
    "});",
    "runBtn.onclick = async function() {",
    "  output.textContent = 'Running...';",
    "  try {",
    "    var input;",
    "    if (MODALITY_INPUT === 'image' || MODALITY_INPUT === 'audio') {",
    "      var file = document.getElementById('fileInput').files[0];",
    "      if (!file) throw new Error('Choose a file first.');",
    "      input = URL.createObjectURL(file);",
    "    } else {",
    "      input = document.getElementById('textInput').value;",
    "    }",
    "    var result = await pipe(input);",
    "    output.textContent = JSON.stringify(result, null, 2);",
    "  } catch (e) {",
    "    output.textContent = 'Error: ' + (e && e.message ? e.message : e);",
    "  }",
    "};",
  ];

  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(selection.modelId)}: DLWAY Deployment</title>`,
    "<style>",
    ...PAGE_STYLES,
    "</style>",
    "</head>",
    "<body>",
    "<main>",
    `<h1>${escapeHtml(selection.modelId)}</h1>`,
    `<p class="meta">Task: ${escapeHtml(selection.task)} · Input: ${escapeHtml(modality.input)} · Output: ${escapeHtml(modality.output)} · Exported from DLWAY</p>`,
    '<div id="inputArea">Loading model…</div>',
    '<button id="run">Run Inference</button>',
    '<pre id="output"></pre>',
    '<script type="module">',
    scriptLines.join("\n"),
    "</" + "script>",
    "</main>",
    "</body>",
    "</html>",
  ].join("\n");
}
