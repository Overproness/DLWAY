// The model card: what a person reading a published model needs to know before trusting it. Written from the signature, the app
// description (where the person says what the model is for and where it fails) and what the project recorded about the run; whatever was
// not recorded is said to be unknown, never filled in.

import type { AppSpec } from "./app/spec";
import type { BundleManifest } from "./bundle/manifest";
import { describeInput, describeOutput } from "./runtime/describe";
import { libraryOfManifest } from "./targets/library";

/** What the project recorded about how the model was made. Every field is optional: older models record less. */
export interface CardFacts {
  /** The dataset the model was trained on. */
  trainedOn?: string;
  datasetVersion?: number;
  targetColumn?: string;
  epochs?: number;
  /** When the training run finished, in milliseconds since 1970. */
  trainedAt?: number;
  /** The last epoch's numbers. Validation figures are from the data held back during training. */
  metrics?: { loss?: number; accuracy?: number; valLoss?: number; valAccuracy?: number };
}

const fixed = (n: number | undefined, digits = 4) => (typeof n === "number" && Number.isFinite(n) ? n.toFixed(digits) : null);

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The card as Markdown. */
export function modelCardMarkdown(manifest: BundleManifest, app: AppSpec, facts: CardFacts = {}): string {
  const weights = manifest.files.filter((f) => f.path.startsWith("model/") && (f.path.endsWith(".bin") || f.path.endsWith(".onnx"))).reduce((sum, f) => sum + f.size, 0);
  const library = libraryOfManifest(manifest);
  const lines: string[] = [`# ${app.page.title}`, ""];
  if (app.card.summary.trim()) lines.push(app.card.summary.trim(), "");

  lines.push("## Model", "", `- **Takes:** ${describeInput(manifest.signature.input)}`);
  for (const output of manifest.signature.outputs) lines.push(`- **Gives:** ${describeOutput(output)}`);
  lines.push(`- **Format:** ${manifest.model.format === "onnx" ? `ONNX model, ${formatBytes(weights)}` : `TensorFlow.js layers model, ${formatBytes(weights)} of weights`}`, `- **Licence:** ${app.card.license.trim() || "not stated"}`, "");

  lines.push("## Intended use", "", app.card.intendedUse.trim() || "Not stated.", "");
  lines.push("## Limits", "", app.card.limits.trim() || "Not stated. A model is only as good as the data it was trained on; check its answers on cases that matter before relying on them.", "");

  lines.push("## Training", "");
  const training: string[] = [];
  if (facts.trainedOn) training.push(`- **Data:** ${facts.trainedOn}${facts.datasetVersion ? `, version ${facts.datasetVersion}` : ""}`);
  if (facts.targetColumn) training.push(`- **Predicts the column:** ${facts.targetColumn}`);
  if (facts.epochs) training.push(`- **Trained for:** ${facts.epochs} epoch${facts.epochs === 1 ? "" : "s"}`);
  if (facts.trainedAt) training.push(`- **Trained on:** ${new Date(facts.trainedAt).toISOString().slice(0, 10)}`);
  lines.push(...(training.length > 0 ? training : ["Not recorded."]), "");

  const m = facts.metrics;
  const figures = [
    fixed(m?.accuracy) && `- Accuracy on the training data: ${fixed(m?.accuracy)}`,
    fixed(m?.valAccuracy) && `- Accuracy on the data held back during training: ${fixed(m?.valAccuracy)}`,
    fixed(m?.loss) && `- Loss on the training data: ${fixed(m?.loss)}`,
    fixed(m?.valLoss) && `- Loss on the data held back during training: ${fixed(m?.valLoss)}`,
  ].filter((line): line is string => !!line);
  lines.push("## Evaluation", "", ...(figures.length > 0 ? [...figures, "", "These are the numbers of the last training epoch as the Studio recorded them, not a separate test."] : ["Not recorded."]), "");

  lines.push("## How it runs", "", `In the visitor's browser, with ${library.name}. Nothing they enter is sent anywhere. Anyone who can open the page can also download the model.`, "", "Made with [DLWAY](https://dlway.org).", "");
  return lines.join("\n");
}
