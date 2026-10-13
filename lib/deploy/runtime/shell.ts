// The basic web app a bundle's page shows: a form made from the model's signature, a button, and the answer. Plain DOM calls
// throughout, so nothing a model, a field or a class is called is ever read as markup.
//
// This is the page every model gets without configuring anything. The web app builder (a later phase) edits what it shows;
// it does not replace what it is built from.

import type { SignatureField, SignatureOutput } from "../signature/types";
import { fetchSource, memorySource, type FileSource, type MemoryFile } from "./files";
import { loadModel, type LoadedModel, type PredictInput } from "./model";
import type { OutputResult } from "./decode";
import { outOfRange, type FieldValues, type Tf } from "./prep";

export interface MountOptions {
  /** Where the bundle's files are fetched from. Defaults to the page's own address. */
  base?: string;
  /** The files themselves, by path, for a page that carries them (a single-file page, the Studio's preview). */
  files?: Record<string, MemoryFile>;
  source?: FileSource;
  tf?: Tf;
}

type Child = Node | string | null | undefined | false;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) node.setAttribute(key, value);
  for (const child of children) if (child) node.append(child);
  return node;
}

const STYLES = `
:root{color-scheme:light dark;--bg:#fff;--fg:#0f172a;--muted:#64748b;--card:#f8fafc;--line:#cbd5e1;--accent:#6366f1;--accent-fg:#fff;--bar:#e2e8f0;--bad:#b91c1c}
@media (prefers-color-scheme:dark){:root{--bg:#0f1117;--fg:#f8fafc;--muted:#94a3b8;--card:#111827;--line:#334155;--bar:#1e293b;--bad:#fca5a5}}
body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;margin:0;background:var(--bg);color:var(--fg)}
.dlway-app{max-width:720px;margin:0 auto;padding:32px 20px}
.dlway-app h1{font-size:24px;margin:0 0 4px}
.dlway-app .meta{color:var(--muted);font-size:13px}
.dlway-app label.field{display:block;margin-top:12px;font-size:13px}
.dlway-app label.field .help{display:block;color:var(--muted);font-size:12px}
.dlway-app input[type=number],.dlway-app input[type=text],.dlway-app textarea{width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--fg);padding:10px;margin-top:4px;font:inherit}
.dlway-app textarea{min-height:100px}
.dlway-app button{border:0;border-radius:6px;background:var(--accent);color:var(--accent-fg);padding:10px 16px;font-weight:600;cursor:pointer;margin-top:16px;font:inherit}
.dlway-app button:disabled{opacity:.5;cursor:not-allowed}
.dlway-app .result{margin-top:16px;border:1px solid var(--line);border-radius:8px;background:var(--card);padding:14px}
.dlway-app .result h2{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:0 0 8px}
.dlway-app .result+.result{margin-top:10px}
.dlway-app .big{font-size:28px;font-weight:600}
.dlway-app .row{display:flex;align-items:center;gap:10px;margin-top:6px;font-size:14px}
.dlway-app .row .name{width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dlway-app .row .track{flex:1;height:14px;border-radius:7px;background:var(--bar);overflow:hidden}
.dlway-app .row .fill{height:100%;background:var(--accent)}
.dlway-app .row .pct{width:56px;text-align:right;font-variant-numeric:tabular-nums;font-size:13px}
.dlway-app .error{color:var(--bad);margin-top:12px;font-size:14px}
.dlway-app .note{color:var(--muted);font-size:12px;margin-top:10px}
.dlway-app pre{white-space:pre-wrap;margin:0;font-size:13px}
.dlway-app img.preview{max-width:100%;max-height:240px;border-radius:8px;margin-top:8px}
`;

const percent = (p: number) => `${(Math.max(0, Math.min(1, p)) * 100).toFixed(1)}%`;

function bars(top: { label: string; score: number }[]): HTMLElement {
  const box = el("div");
  for (const { label, score } of top) {
    const fill = el("div", { class: "fill" });
    fill.style.width = `${Math.max(0, Math.min(1, score)) * 100}%`;
    box.append(el("div", { class: "row" }, el("span", { class: "name", title: label }, label), el("div", { class: "track" }, fill), el("span", { class: "pct" }, percent(score))));
  }
  return box;
}

function renderResult(result: OutputResult, output: SignatureOutput, showName: boolean): HTMLElement {
  const card = el("div", { class: "result" }, showName ? el("h2", {}, result.name) : null);
  switch (result.kind) {
    case "classes":
    case "binary":
      card.append(el("div", { class: "big" }, result.label), el("div", { class: "meta" }, `${percent(result.confidence)} sure`), bars(result.top));
      break;
    case "number": {
      const decimals = output.kind === "number" ? output.decimals : 4;
      const unit = output.kind === "number" && output.unit ? ` ${output.unit}` : "";
      card.append(el("div", { class: "big" }, `${result.value.toFixed(decimals)}${unit}`));
      break;
    }
    default:
      card.append(el("pre", {}, JSON.stringify(result.values.slice(0, 64))));
  }
  return card;
}

/** The control for one tabular field, and how to read its value. */
function fieldControl(field: SignatureField): { node: HTMLElement; read: () => number | boolean | string | undefined } {
  const label = el("label", { class: "field" }, field.label + (field.unit ? ` (${field.unit})` : ""));
  if (field.help) label.append(el("span", { class: "help" }, field.help));
  if (field.type === "boolean") {
    const box = el("input", { type: "checkbox" });
    box.checked = field.default === true;
    label.append(" ", box);
    return { node: label, read: () => box.checked };
  }
  const input = el("input", { type: "number", step: "any", "data-field": field.name });
  if (field.min !== undefined && field.max !== undefined) input.placeholder = `${field.min} to ${field.max}`;
  if (field.default !== undefined) input.value = String(field.default);
  label.append(input);
  return { node: label, read: () => (input.value === "" ? undefined : input.value) };
}

/**
 * Loads the bundle the page was served with and shows its app in `root`. Returns the loaded model, which is also left on
 * `window.dlwayModel` for the page's own scripts (and for tests).
 */
export async function mountApp(root: HTMLElement, options: MountOptions = {}): Promise<LoadedModel> {
  if (!document.getElementById("dlway-app-styles")) document.head.append(el("style", { id: "dlway-app-styles" }, STYLES));
  root.classList.add("dlway-app");
  root.textContent = "";
  const status = el("p", { class: "meta" }, "Loading the model…");
  root.append(status);

  const tf = options.tf ?? (globalThis as { tf?: Tf }).tf;
  if (!tf) throw new Error("TensorFlow.js is not loaded on this page.");
  const source = options.source ?? (options.files ? memorySource(options.files) : fetchSource(options.base ?? "./"));
  let model: LoadedModel;
  try {
    model = await loadModel({ tf, source, onProgress: (message) => (status.textContent = message) });
  } catch (error) {
    status.textContent = "";
    root.append(el("p", { class: "error" }, `Could not load the model: ${error instanceof Error ? error.message : String(error)}`));
    throw error;
  }
  (globalThis as { dlwayModel?: LoadedModel }).dlwayModel = model;

  const { signature, manifest } = model;
  document.title = manifest.name;
  root.textContent = "";
  root.append(el("h1", {}, manifest.name));
  root.append(el("p", { class: "meta" }, `${model.parameterCount.toLocaleString()} parameters · runs on this device (${model.backend}) · nothing you enter is sent anywhere`));

  // ── The form, from the signature ──
  const form = el("div");
  const input = signature.input;

  const textControl = (): { read: () => PredictInput } => {
    const box = el("textarea", { placeholder: "Enter text" });
    form.append(box);
    return { read: () => box.value };
  };
  const pictureControl = (): { read: () => PredictInput } => {
    const file = el("input", { type: "file", accept: "image/*" });
    const preview = el("img", { class: "preview", alt: "The picture you chose" });
    preview.hidden = true;
    file.addEventListener("change", () => {
      const chosen = file.files?.[0];
      preview.hidden = !chosen;
      if (chosen) preview.src = URL.createObjectURL(chosen);
    });
    form.append(file, preview);
    return {
      read: () => {
        const chosen = file.files?.[0];
        if (!chosen) throw new Error("Choose a picture first.");
        return chosen;
      },
    };
  };

  let control: { read: () => PredictInput };
  switch (input.kind) {
    case "tabular": {
      const controls = input.fields.map(fieldControl);
      for (const one of controls) form.append(one.node);
      control = {
        read: () => {
          const values: FieldValues = {};
          input.fields.forEach((field, i) => (values[field.name] = controls[i].read()));
          return values;
        },
      };
      break;
    }
    case "text":
      control = textControl();
      break;
    case "image":
      control = pictureControl();
      break;
    case "encoded":
      control = input.source === "text" ? textControl() : pictureControl();
      break;
    case "tensor": {
      const box = el("textarea", { placeholder: `Numbers, separated by commas (${input.shape.join(" × ")} of them)` });
      form.append(box);
      control = { read: () => ({ tensor: box.value.split(/[\s,]+/).filter(Boolean).map(Number), shape: input.shape }) };
      break;
    }
    case "audio":
      form.append(el("p", { class: "error" }, "This model takes audio, which is not supported yet."));
      control = { read: () => ({}) };
      break;
  }
  const read = control.read;
  root.append(form);

  const run = el("button", { type: "button" }, "Run");
  run.disabled = input.kind === "audio";
  const answer = el("div");
  const warning = el("p", { class: "note" });
  root.append(run, warning, answer);

  run.addEventListener("click", async () => {
    answer.textContent = "";
    warning.textContent = "";
    run.disabled = true;
    try {
      const value = read();
      if (input.kind === "tabular") {
        const outside = outOfRange(input.fields, value as FieldValues);
        if (outside.length > 0) warning.textContent = `Outside what the model was trained on: ${outside.map(({ field, value: v }) => `${field.label} (${v})`).join(", ")}. The answer may be less reliable.`;
      }
      const results = await model.predict(value);
      signature.outputs.forEach((output, i) => {
        const result = Object.values(results)[i];
        if (result) answer.append(renderResult(result, output, signature.outputs.length > 1));
      });
    } catch (error) {
      answer.append(el("p", { class: "error" }, error instanceof Error ? error.message : String(error)));
    } finally {
      run.disabled = false;
    }
  });

  return model;
}
