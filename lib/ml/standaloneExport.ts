// The standalone inference page a trained model exports as: one HTML file, no build step, that loads
// the model from an embedded copy of its artifact. Shared by the Deployment view's "Export playground"
// and the pipeline package step, so both build their page with the same code.

import type { ModelArtifactFile } from "./modelArtifact";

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
    "function buildInputUI() {",
    "  if (MODALITY_INPUT === 'image') {",
    "    inputArea.innerHTML = '<input type=\"file\" id=\"fileInput\" accept=\"image/*\" />';",
    "  } else if (MODALITY_INPUT === 'text') {",
    "    inputArea.innerHTML = '<textarea id=\"textInput\" placeholder=\"Enter text\"></textarea>';",
    "  } else if (MODALITY_INPUT === 'tabular') {",
    "    var names = (ARTIFACT.featureNames && ARTIFACT.featureNames.length) ? ARTIFACT.featureNames : ARTIFACT.inputShape.map(function(_, i) { return 'feature_' + i; });",
    "    inputArea.innerHTML = names.map(function(n) {",
    "      return '<label class=\"field\">' + n + '<input type=\"number\" data-feature=\"' + n + '\" /></label>';",
    "    }).join('');",
    "  } else {",
    "    inputArea.innerHTML = '<p class=\"meta\">This model\\'s input modality (\"' + MODALITY_INPUT + '\") is not supported in the standalone export.</p>';",
    "    runBtn.disabled = true;",
    "  }",
    "}",
    "async function getInputTensor() {",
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
    "async function formatOutput(t) {",
    "  var data = Array.from(await t.data());",
    "  if (MODALITY_OUTPUT === 'classification') {",
    "    var names = (ARTIFACT.classNames && ARTIFACT.classNames.length === data.length) ? ARTIFACT.classNames : data.map(function(_, i) { return 'class_' + i; });",
    "    var ranked = names.map(function(label, i) { return { label: label, score: data[i] }; }).sort(function(a, b) { return b.score - a.score; });",
    "    return ranked.map(function(r) { return r.label + ': ' + (r.score * 100).toFixed(1) + '%'; }).join('\\n');",
    "  }",
    "  if (MODALITY_OUTPUT === 'regression') return 'Predicted value: ' + data[0];",
    "  if (MODALITY_OUTPUT === 'text') return 'Token IDs (no vocabulary available to decode): ' + data.slice(0, 32).join(', ');",
    "  return JSON.stringify(data);",
    "}",
    "runBtn.onclick = async function() {",
    "  output.textContent = 'Running...';",
    "  try {",
    "    if (!model) throw new Error('Model still loading');",
    "    var xs = await getInputTensor();",
    "    var result = model.predict(xs);",
    "    var t = Array.isArray(result) ? result[0] : result;",
    "    output.textContent = await formatOutput(t);",
    "    xs.dispose();",
    "    (Array.isArray(result) ? result : [result]).forEach(function(r) { r.dispose(); });",
    "  } catch (e) {",
    "    output.textContent = 'Error: ' + (e && e.message ? e.message : e);",
    "  }",
    "};",
    "(async function() {",
    "  buildInputUI();",
    "  var weightData = base64ToArrayBuffer(ARTIFACT.weightDataBase64);",
    "  model = await tf.loadLayersModel(tf.io.fromMemory(ARTIFACT.topology, ARTIFACT.weightSpecs, weightData));",
    "  output.textContent = 'Model ready - ' + model.countParams().toLocaleString() + ' parameters.';",
    "})();",
  ];

  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(artifact.modelName)} — DLWAY Deployment</title>`,
    '<script src="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js"></' + "script>",
    "<style>",
    "body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;margin:0;background:#0f1117;color:#f8fafc}",
    "main{max-width:720px;margin:0 auto;padding:32px}",
    "textarea,input[type=file],input[type=number]{width:100%;box-sizing:border-box;border:1px solid #334155;border-radius:8px;background:#111827;color:#e5e7eb;padding:10px}",
    "textarea{min-height:100px}",
    ".field{display:block;margin-top:8px;font-size:12px;color:#94a3b8}",
    "button{border:0;border-radius:6px;background:#6366f1;color:white;padding:10px 16px;font-weight:600;cursor:pointer;margin-top:14px}",
    "button:disabled{opacity:.5;cursor:not-allowed}",
    "pre{white-space:pre-wrap;background:#111827;border:1px solid #334155;border-radius:8px;padding:14px;margin-top:14px}",
    ".meta{color:#94a3b8;font-size:13px}",
    "</style>",
    "</head>",
    "<body>",
    "<main>",
    `<h1>${escapeHtml(artifact.modelName)}</h1>`,
    `<p class="meta">Input: ${escapeHtml(artifact.modality.input)} · Output: ${escapeHtml(artifact.modality.output)} · Exported from DLWAY</p>`,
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
