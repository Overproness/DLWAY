// The web app a bundle's page shows: drawn from the app description (`app.json`) and the model's signature, with plain DOM calls
// throughout, so nothing a model, a field, a class or a person's wording is called is ever read as markup.
//
// Every model gets a working page with no setting touched (`defaultAppSpec` makes the starting description from the signature). The
// builder in the Studio edits the description beside a live preview of this very code; `update()` redraws the page from a new description
// without loading the model again, and keeps what the visitor has entered.

import { APP_PATH, blockShown, fillString, resolveAppSpec, safeImageUrl, type AppExample, type AppSpec, type BlockId } from "../app/spec";
import { defaultAppSpec } from "../app/defaults";
import type { SignatureField } from "../signature/types";
import { batchBlock } from "./batch";
import { cameraAvailable, captureFromCamera } from "./capture";
import { fieldControl, pictureControl, textControl, type ControlValue, type FieldControl, type PictureControl, type TextControl } from "./controls";
import { describeInput, describeOutput } from "./describe";
import type { OutputResult } from "./decode";
import { el, setStyle } from "./dom";
import { canExplain } from "./explain";
import { whyPanel } from "./why";
import { fetchSource, memorySource, type FileSource, type MemoryFile } from "./files";
import { speedCheckPanel } from "./deviceCheck";
import { renderMarkdown } from "./markdown";
import { loadModel, type LoadedModel, type PredictInput } from "./model";
import type { Ort, OrtOptions } from "./onnx";
import { outOfRange, type FieldValues, type Tf } from "./prep";
import { renderResult, shownResult } from "./results";
import { styleSheetText } from "./styles";

export interface MountOptions {
  /** Where the bundle's files are fetched from. Defaults to the page's own address. */
  base?: string;
  /** The files themselves, by path, for a page that carries them (a single-file page, the Studio's preview). */
  files?: Record<string, MemoryFile>;
  source?: FileSource;
  /** TensorFlow.js or ONNX Runtime, whichever the bundle's model runs on. Absent, the page's own `tf` or `ort`. */
  tf?: Tf;
  ort?: Ort;
  /** ONNX Runtime's own settings for this page (the preview frame points it at the engine files it was handed). */
  onnx?: OrtOptions;
  /** Run on the WebGPU build the bundle names, where the browser has WebGPU (model.ts). On unless turned off: the Studio's preview turns it off, and shows the usual engine. */
  webgpu?: boolean;
  /** An app description to draw instead of the bundle's `app.json`. */
  spec?: unknown;
  /** Takes a photo for a page that cannot ask for the camera itself (the Studio's preview frame, which the browser withholds it from). */
  capture?: () => Promise<Blob | null>;
  /** Draw the page to fill the window (its own address) or as a block inside another page (a widget). Defaults to the first unless the page is in a shadow root. */
  fullPage?: boolean;
  /** Tell the page that frames this one how tall it is, so an embed can size itself. Defaults to on when the page is framed. */
  reportHeight?: boolean;
  onLoaded?: (info: { backend: string; loadMs: number; parameterCount: number }) => void;
  onPredict?: (info: { ms: number; backend: string }) => void;
}

/** What `mountApp` returns: the loaded model, and a way to redraw the page. */
export interface AppHandle {
  model: LoadedModel;
  readonly spec: AppSpec;
  /** Draws the page again from a new description. The model is not loaded again and what the visitor entered stays. */
  update(spec: unknown): void;
  /** What is in the form now: a value for each field of a table, or the text. The builder turns it into an example. */
  entered(): { values: Record<string, string | number | boolean>; text: string };
  destroy(): void;
}

interface Rendered {
  /** The input as the model takes it. Throws a sentence a visitor can act on. */
  read(): PredictInput;
  /** The value a control holds, for keeping it across a redraw. */
  snapshot(): void;
  fill(example: AppExample): void;
  destroy(): void;
}

async function readSpecFile(source: FileSource): Promise<unknown> {
  try {
    return JSON.parse(await source.readText(APP_PATH));
  } catch {
    // A bundle made before the builder, or one whose app.json is unreadable, gets the starting page.
    return undefined;
  }
}

function hasExamples(spec: AppSpec, model: LoadedModel): boolean {
  const input = model.signature.input;
  const usable = spec.examples.filter((e) => (input.kind === "tabular" ? !!e.values : e.text !== undefined));
  return usable.length > 0 && (input.kind === "tabular" || input.kind === "text" || (input.kind === "encoded" && input.source === "text"));
}

/**
 * Loads the bundle the page was served with and draws its app in `root`. The loaded model is also left on `window.dlwayModel` for the
 * page's own scripts (and for tests), and the handle on `window.dlwayApp`.
 */
export async function mountApp(root: HTMLElement, options: MountOptions = {}): Promise<AppHandle> {
  root.classList.add("dlway-app");
  root.textContent = "";
  const inShadow = root.getRootNode() instanceof ShadowRoot;
  const fullPage = options.fullPage ?? !inShadow;
  // Until the description is known the page speaks with the defaults and the default look.
  const starting = defaultAppSpec({ version: 1, input: { kind: "tensor", shape: [1], dtype: "float32" }, outputs: [] }, "");
  root.dataset.theme = "auto";
  setStyle(root, "dlway-app-styles", styleSheetText(starting, { fullPage }));
  const status = el("p", { class: "meta", role: "status" }, starting.strings.loading);
  const progress = el("progress", { max: "1" });
  progress.hidden = true;
  root.append(el("div", { class: "page" }, status, progress));

  const globals = globalThis as { tf?: Tf; ort?: Ort };
  const source = options.source ?? (options.files ? memorySource(options.files) : fetchSource(options.base ?? "./"));

  const started = performance.now();
  let model: LoadedModel;
  try {
    model = await loadModel({
      tf: options.tf ?? globals.tf,
      ort: options.ort ?? globals.ort,
      onnx: options.onnx,
      webgpu: options.webgpu ?? true,
      source,
      onProgress: (message, fraction) => {
        status.textContent = message;
        if (fraction !== undefined) {
          progress.hidden = false;
          progress.value = fraction;
        }
      },
    });
  } catch (error) {
    root.textContent = "";
    root.append(el("div", { class: "page" }, el("p", { class: "error", role: "alert" }, `Could not load the model: ${error instanceof Error ? error.message : String(error)}`)));
    throw error;
  }
  const loadMs = performance.now() - started;
  (globalThis as { dlwayModel?: LoadedModel }).dlwayModel = model;

  const { signature, manifest } = model;
  const base = defaultAppSpec(signature, manifest.name);
  let spec = resolveAppSpec(options.spec ?? (await readSpecFile(source)), base);
  let rendered: Rendered | null = null;
  const cleanup: (() => void)[] = [];

  // What the visitor has entered and been told, kept across a redraw.
  const kept: { values: Record<string, ControlValue>; text: string; picture: Blob | null; answer: Record<string, OutputResult> | null; asked: PredictInput | null; warning: string; error: string } = {
    values: {},
    text: "",
    picture: null,
    answer: null,
    asked: null,
    warning: "",
    error: "",
  };

  const render = () => {
    rendered?.snapshot();
    rendered?.destroy();
    root.textContent = "";
    root.dataset.theme = spec.look.theme;
    if (fullPage) {
      document.title = spec.page.title;
      document.documentElement.lang = spec.page.language;
    }
    setStyle(root, "dlway-app-styles", styleSheetText(spec, { fullPage }));

    const page = el("div", { class: "page" });
    const input = signature.input;
    const fields: SignatureField[] = input.kind === "tabular" ? input.fields : [];

    // ── Controls, made once for this draw ──
    let fieldControls: FieldControl[] = [];
    let text: TextControl | null = null;
    let picture: PictureControl | null = null;
    let tensor: HTMLTextAreaElement | null = null;
    const inputsNode = el("div");
    if (input.kind === "tabular") {
      fieldControls = fields.map((field) => fieldControl(field, spec.fields[field.name]?.control ?? "auto"));
      for (const control of fieldControls) inputsNode.append(control.node);
    } else if (input.kind === "text" || (input.kind === "encoded" && input.source === "text")) {
      text = textControl(spec.strings);
      inputsNode.append(text.node);
    } else if (input.kind === "image" || input.kind === "encoded") {
      picture = pictureControl({
        strings: spec.strings,
        capture: options.capture,
        captureHere: () => captureFromCamera(root, spec.strings),
        cameraAvailable: cameraAvailable(),
      });
      inputsNode.append(picture.node);
    } else if (input.kind === "tensor") {
      tensor = el("textarea", { placeholder: `Numbers, separated by commas (${input.shape.join(" × ")} of them)`, "aria-label": "Numbers", "data-input": "tensor" });
      inputsNode.append(tensor);
    } else {
      inputsNode.append(el("p", { class: "error" }, "This model takes audio, which is not supported yet."));
    }

    // Put back what was entered before the redraw.
    fields.forEach((field, i) => {
      if (field.name in kept.values && kept.values[field.name] !== undefined) fieldControls[i].write(kept.values[field.name]);
    });
    if (text && kept.text) text.write(kept.text);
    if (picture && kept.picture) picture.write(kept.picture);

    const read = (): PredictInput => {
      if (input.kind === "tabular") {
        const values: FieldValues = {};
        fields.forEach((field, i) => (values[field.name] = fieldControls[i].read()));
        return values;
      }
      if (text) return text.read();
      if (picture) return picture.read();
      if (tensor && input.kind === "tensor") return { tensor: tensor.value.split(/[\s,]+/).filter(Boolean).map(Number), shape: input.shape };
      throw new Error("This model takes audio, which is not supported yet.");
    };

    // ── Blocks ──
    const resultsNode = el("div", { "aria-live": "polite", "data-results": "" });
    // What the visitor is told about this answer (an out-of-range value, a missing one). Present only while there is something to say.
    const notesNode = el("div", { "data-notes": "" });
    const showAnswer = () => {
      resultsNode.textContent = "";
      const answer = kept.answer;
      if (!answer) {
        resultsNode.append(el("div", { class: "empty" }, spec.strings.noAnswer));
        return;
      }
      signature.outputs.forEach((output, i) => {
        const result = Object.values(answer)[i];
        if (result) resultsNode.append(renderResult(shownResult(result, output, spec.results[output.name]), spec, signature.outputs.length > 1));
      });
      const first = Object.values(answer)[0];
      if (spec.explain && kept.asked !== null && first && canExplain(signature)) {
        const shown = shownResult(first, signature.outputs[0], spec.results[signature.outputs[0].name]);
        resultsNode.append(whyPanel({ model, input: kept.asked, label: shown.kind === "classes" ? shown.label : undefined, spec }));
      }
    };
    const setNotes = () => {
      notesNode.textContent = "";
      if (kept.warning) notesNode.append(el("p", { class: "warn", role: "note" }, kept.warning));
      if (kept.error) notesNode.append(el("p", { class: "error", role: "alert" }, kept.error));
    };

    const run = el("button", { type: "button", "data-action": "run" }, spec.strings.run);
    run.disabled = input.kind === "audio";
    const clear = el("button", { type: "button", class: "secondary", "data-action": "clear" }, spec.strings.clear);
    const ask = async () => {
      kept.error = "";
      kept.warning = "";
      run.disabled = true;
      run.textContent = spec.strings.running;
      try {
        const value = read();
        if (input.kind === "tabular") {
          const outside = outOfRange(input.fields, value as FieldValues);
          if (outside.length > 0) kept.warning = fillString(spec.strings.outsideRange, { fields: outside.map(({ field, value: v }) => `${field.label} (${v})`).join(", ") });
        }
        const t0 = performance.now();
        kept.answer = await model.predict(value);
        kept.asked = value;
        options.onPredict?.({ ms: performance.now() - t0, backend: model.backend });
      } catch (error) {
        kept.answer = null;
        kept.asked = null;
        kept.error = error instanceof Error ? error.message : String(error);
      } finally {
        run.disabled = input.kind === "audio";
        run.textContent = spec.strings.run;
        showAnswer();
        setNotes();
      }
    };
    run.addEventListener("click", ask);
    clear.addEventListener("click", () => {
      // Drop the controls without keeping what they hold, then draw the page again from nothing.
      rendered?.destroy();
      rendered = null;
      kept.answer = null;
      kept.asked = null;
      kept.warning = "";
      kept.error = "";
      kept.values = {};
      kept.text = "";
      kept.picture = null;
      render();
    });

    const fill = (example: AppExample) => {
      if (example.values) for (const [name, value] of Object.entries(example.values)) fieldControls[fields.findIndex((f) => f.name === name)]?.write(value);
      if (example.text !== undefined && text) text.write(example.text);
    };

    const blockNode = (id: BlockId): HTMLElement | null => {
      switch (id) {
        case "header":
          return null; // drawn above, before the blocks
        case "description":
          return spec.page.description.trim() ? el("section", { class: "block prose" }, renderMarkdown(spec.page.description)) : null;
        case "inputs":
          return el("section", { class: "block", "aria-label": "Inputs" }, inputsNode, el("div", { class: "actions" }, run, clear), notesNode);
        case "results":
          return el("section", { class: "block", "aria-label": "Results" }, resultsNode);
        case "examples": {
          if (!hasExamples(spec, model)) return null;
          const chips = el("div", { class: "chips" });
          for (const example of spec.examples) {
            if (input.kind === "tabular" ? !example.values : example.text === undefined) continue;
            const chip = el("button", { type: "button", class: "chip", "data-example": example.label }, example.label);
            chip.addEventListener("click", () => {
              fill(example);
              void ask();
            });
            chips.append(chip);
          }
          return el("section", { class: "block", "aria-label": spec.strings.examples }, el("h2", { class: "title" }, spec.strings.examples), chips);
        }
        case "batch":
          return input.kind === "tabular" ? el("section", { class: "block", "aria-label": spec.strings.batchTitle }, el("h2", { class: "title" }, spec.strings.batchTitle), batchBlock(model, spec)) : null;
        case "details": {
          const about = el("dl");
          const row = (term: string, detail: string) => about.append(el("dt", {}, term), el("dd", {}, detail));
          row("Takes", describeInput(input));
          signature.outputs.forEach((output, i) => row(i === 0 ? "Gives" : "", describeOutput(output)));
          row("Size", fillString(spec.strings.parameters, { count: model.parameterCount.toLocaleString() }));
          row("Hardware", fillString(spec.strings.hardware, { backend: model.backend }));
          if (model.engineNote) row("", model.engineNote);
          const card = el("div", { class: "prose" });
          const part = (title: string, body: string) => {
            if (body.trim()) card.append(el("h3", {}, title), renderMarkdown(body));
          };
          part("What it is", spec.card.summary);
          part("Intended use", spec.card.intendedUse);
          part("Limits", spec.card.limits);
          if (spec.card.license.trim()) row("Licence", spec.card.license);
          return el("section", { class: "block", "aria-label": spec.strings.details }, el("h2", { class: "title" }, spec.strings.details), about, spec.speedCheck ? speedCheckPanel(model, spec) : null, card);
        }
        case "disclaimer":
          return spec.disclaimer.trim() ? el("section", { class: "block disclaimer" }, renderMarkdown(spec.disclaimer)) : null;
      }
    };

    if (blockShown(spec, "header")) {
      const logo = safeImageUrl(spec.page.logo);
      const brand = el("div", { class: "brand" }, logo ? el("img", { src: logo, alt: "" }) : null, el("h1", {}, spec.page.title));
      page.append(brand);
      if (spec.page.tagline) page.append(el("p", { class: "tagline" }, spec.page.tagline));
    }
    page.append(el("p", { class: "privacy" }, spec.strings.privacy));
    for (const { id, enabled } of spec.blocks) {
      if (!enabled) continue;
      const node = blockNode(id);
      if (node) page.append(node);
    }
    if (spec.footer.trim()) page.append(el("footer", {}, spec.footer));
    root.append(page);
    showAnswer();
    setNotes();

    rendered = {
      read,
      snapshot: () => {
        fields.forEach((field, i) => (kept.values[field.name] = fieldControls[i].read()));
        if (text) kept.text = text.read();
        if (picture) {
          try {
            kept.picture = picture.read();
          } catch {
            kept.picture = null;
          }
        }
      },
      fill,
      destroy: () => picture?.destroy(),
    };
  };

  render();
  options.onLoaded?.({ backend: model.backend, loadMs, parameterCount: model.parameterCount });

  // A page inside another page (an iframe embed) tells it how tall it is, so the embedding page can fit it.
  const framed = typeof window !== "undefined" && window.parent !== window;
  if ((options.reportHeight ?? framed) && typeof ResizeObserver !== "undefined") {
    const tell = () => window.parent.postMessage({ dlway: "resize", height: Math.ceil(root.scrollHeight) }, "*");
    const observer = new ResizeObserver(tell);
    observer.observe(root);
    cleanup.push(() => observer.disconnect());
    tell();
  }

  const handle: AppHandle = {
    model,
    get spec() {
      return spec;
    },
    update(next) {
      spec = resolveAppSpec(next, base);
      render();
    },
    entered() {
      rendered?.snapshot();
      const values: Record<string, string | number | boolean> = {};
      for (const [name, value] of Object.entries(kept.values)) if (value !== undefined) values[name] = value;
      return { values, text: kept.text };
    },
    destroy() {
      rendered?.destroy();
      cleanup.forEach((fn) => fn());
    },
  };
  (globalThis as { dlwayApp?: AppHandle }).dlwayApp = handle;
  return handle;
}
