// The web app target: the page that opens a bundle, and the README beside it. The page is the runtime's own shell
// (lib/deploy/runtime/shell.ts) mounted on the bundle's files, so every model gets a working page without configuring one.

import { TFJS_INTEGRITY, TFJS_URL } from "../pins";
import type { BundleManifest } from "../bundle/manifest";
import type { SignatureInput, SignatureOutput } from "../signature/types";
import { escapeHtml } from "./html";

export const RUNTIME_PATH = "runtime/dlway-runtime.js";

/** `index.html` for a bundle served as a folder. */
export function indexHtml(name: string): string {
  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(name)}</title>`,
    `<script src="${TFJS_URL}" integrity="${TFJS_INTEGRITY}" crossorigin="anonymous"></script>`,
    `<script src="${RUNTIME_PATH}"></script>`,
    "</head>",
    "<body>",
    '<div id="app"></div>',
    "<script>DLWAY.mountApp(document.getElementById('app'));</script>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

function describeInput(input: SignatureInput): string {
  switch (input.kind) {
    case "tabular":
      return `${input.fields.length} value${input.fields.length === 1 ? "" : "s"}: ${input.fields.map((f) => f.name).join(", ")}`;
    case "image":
      return `a picture, scaled to ${input.width} × ${input.height} with ${input.channels} channel${input.channels === 1 ? "" : "s"}`;
    case "text":
      return `text, up to ${input.maxLength} words`;
    case "encoded":
      return `${input.source === "text" ? "text" : "a picture"}, read first by ${input.encoder.modelId} (downloaded from Hugging Face the first time)`;
    case "audio":
      return "audio";
    case "tensor":
      return `a tensor of shape ${input.shape.join(" × ")}`;
  }
}

function describeOutput(output: SignatureOutput): string {
  switch (output.kind) {
    case "classes":
      return `${output.name}: one of ${output.labels.join(", ")}`;
    case "binary":
      return `${output.name}: ${output.labels[0]} or ${output.labels[1]}`;
    case "number":
      return `${output.name}: a number`;
    default:
      return `${output.name}: ${output.kind}`;
  }
}

/** A short README: what the model takes and gives, and how to host or use the folder. */
export function readme(manifest: BundleManifest): string {
  const { signature } = manifest;
  return [
    `# ${manifest.name}`,
    "",
    "A model made with [DLWAY](https://dlway.org), with the page and the code to run it in a browser.",
    "",
    "## What it takes and gives",
    "",
    `- **Takes:** ${describeInput(signature.input)}`,
    ...signature.outputs.map((o) => `- **Gives:** ${describeOutput(o)}`),
    "",
    "## Run it",
    "",
    "Put this folder on any static host (GitHub Pages, a Hugging Face static Space, Netlify, your own server), or serve it locally:",
    "",
    "```",
    "npx serve .",
    "```",
    "",
    "Open `index.html` from that address. A browser will not run it from a file on disk; for that, use the single-file page.",
    "The model runs on the visitor's device. Nothing they enter is sent anywhere.",
    "",
    "## Use it from your own page",
    "",
    "```html",
    `<script src="${TFJS_URL}" integrity="${TFJS_INTEGRITY}" crossorigin="anonymous"></script>`,
    `<script src="${RUNTIME_PATH}"></script>`,
    "<script>",
    '  DLWAY.load("./").then(async (model) => {',
    "    const answer = await model.predict(/* your input */);",
    "    console.log(answer);",
    "  });",
    "</script>",
    "```",
    "",
    "## Files",
    "",
    "- `model/model.json` and its `.bin` files: the model, in the standard TensorFlow.js format. `tf.loadLayersModel('model/model.json')` loads it without DLWAY.",
    "- `dlway.json`: what the model takes and gives, and the hash of every file.",
    "- `tests.json`: sample inputs with the answers DLWAY got, which any copy must reproduce.",
    "- `runtime/`: the code that runs it.",
    "",
    "Anyone who can open this page can also download the model. Do not publish a model that must stay private.",
    "",
  ].join("\n");
}
