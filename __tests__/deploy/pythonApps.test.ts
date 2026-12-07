// The Python targets: a Streamlit app, a Gradio app, a REST API with a Dockerfile, and a notebook, made from a bundle and the Python runtime. What is checked here needs no Python: the
// files each target carries, that the generated sources are what they say they are, the names a column becomes in an API, and what a model that cannot run in Python is told.
// Whether the apps RUN, and give the answers TensorFlow.js gave, is checked with real Python by scripts/deploy-python-smoke.mjs, which this file also writes the bundles for
// (DLWAY_PY_APPS=<directory>).
//
//   DLWAY_PY_APPS=.research-validation/py-apps npx vitest run __tests__/deploy/pythonApps.test.ts

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import * as tf from "@tensorflow/tfjs";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { BLOCK_ORDER } from "@/lib/deploy/app/spec";
import { buildBundle, type BuiltBundle } from "@/lib/deploy/bundle/build";
import { decodeText } from "@/lib/deploy/bundle/files";
import { loadPythonRuntime, type PythonRuntimeFiles } from "@/lib/deploy/bundle/runtimeFiles";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import { buildTarget, ALL_TARGETS, TARGETS } from "@/lib/deploy/targets";
import { PYTHON_PINS, PYTHON_TARGETS, pythonSupport, type PythonTargetId } from "@/lib/deploy/targets/python";
import { pyIdent, pyLiteral } from "@/lib/deploy/targets/python/common";
import { apiApp } from "@/lib/deploy/targets/python/api";
import { HUB_TASKS } from "@/lib/deploy/hub/tasks";
import { HUB_PYTHON_TARGETS, hubPythonFiles, hubPythonSupport, type HubPythonInput } from "@/lib/deploy/targets/python/hub";
import { toPython } from "@/lib/deploy/targets/python/notebook";
import { runtimeDir, runtimeFromDisk, trainedArtifact, type Kind } from "./helpers";
import { bundleOf as preparedBundle } from "./prepHelpers";

const writeTo = process.env.DLWAY_PY_APPS;

async function pythonFromDisk(): Promise<PythonRuntimeFiles> {
  return loadPythonRuntime(async (path) => new Uint8Array(await readFile(join(runtimeDir, path))));
}

const numeric = (header: string, min: number, max: number, median: number) => ({ header, kind: "numeric" as const, numeric: { min, max, median } }) as never;

async function tabular(kind: Kind, backend?: "onnx") {
  const artifact = await trainedArtifact(kind);
  const { signature } = resolveSignature({ artifact, profile: [numeric("x", 0, 1, 0.5), numeric("y", 0, 1, 0.4)] });
  return buildBundle({ artifact, signature, runtime: await runtimeFromDisk(), backend }, tf);
}

/** A table model with a field of every kind a form has a control for. */
async function customer(backend?: "onnx"): Promise<BuiltBundle> {
  tf.randomUniform([1]).dispose();
  const model = tf.sequential({ layers: [tf.layers.dense({ units: 5, activation: "relu", inputShape: [5] }), tf.layers.dense({ units: 3, activation: "softmax" })] });
  const artifact = await serializeModelArtifact(model, { modelName: "customer", kind: "model", modality: { input: "tabular", output: "classification" }, featureNames: ["age", "income", "member", "plan", "score"], classNames: ["stays", "unsure", "leaves"] });
  const { signature } = resolveSignature({
    artifact,
    corrections: {
      fields: {
        age: { type: "integer", min: 18, max: 90, default: 40, unit: "years" },
        income: { type: "number", min: 0, max: 200000, default: 52000, label: "Yearly income", help: "Before tax" },
        member: { type: "boolean", default: false },
        plan: { type: "category", options: ["1", "2", "3"], default: "2" },
        score: { type: "number", min: 0, max: 10, default: 5 },
      },
    },
  });
  const app = { blocks: BLOCK_ORDER.map((id) => ({ id, enabled: true })), fields: { score: { control: "slider" }, income: { control: "number" } }, examples: [{ label: "A typical customer", values: { age: 41, income: 60000, member: true, plan: "2", score: 6.5 } }] };
  return buildBundle({ artifact, signature, app, runtime: await runtimeFromDisk(), backend }, tf);
}

async function text(backend?: "onnx"): Promise<BuiltBundle> {
  const model = tf.sequential({ layers: [tf.layers.embedding({ inputDim: 100, outputDim: 4, inputLength: 8 }), tf.layers.globalAveragePooling1d({}), tf.layers.dense({ units: 1, activation: "sigmoid" })] });
  const artifact = await serializeModelArtifact(model, { modelName: "review", kind: "model", modality: { input: "text", output: "classification" }, classNames: ["negative", "positive"], tokenizer: { scheme: "hashing-v1", vocabSize: 100 } });
  const { signature } = resolveSignature({ artifact });
  return buildBundle({ artifact, signature, app: { examples: [{ label: "A happy review", text: "great product would buy again" }] }, runtime: await runtimeFromDisk(), backend }, tf);
}

async function picture(backend?: "onnx"): Promise<BuiltBundle> {
  const model = tf.sequential({ layers: [tf.layers.conv2d({ filters: 3, kernelSize: 3, activation: "relu", inputShape: [8, 8, 3] }), tf.layers.globalAveragePooling2d({}), tf.layers.dense({ units: 3, activation: "softmax" })] });
  const artifact = await serializeModelArtifact(model, { modelName: "colours", kind: "model", modality: { input: "image", output: "classification" }, classNames: ["red", "green", "blue"] });
  const { signature } = resolveSignature({ artifact });
  return buildBundle({ artifact, signature, runtime: await runtimeFromDisk(), backend }, tf);
}

async function tensorModel(): Promise<BuiltBundle> {
  const model = tf.sequential({ layers: [tf.layers.dense({ units: 4, activation: "relu", inputShape: [6] }), tf.layers.dense({ units: 1 })] });
  const artifact = await serializeModelArtifact(model, { modelName: "raw", kind: "model", modality: { input: "tabular", output: "regression" } });
  const { signature } = resolveSignature({ artifact });
  // A signature the resolver would call a table is hand-made into a raw tensor, the fallback for a developer.
  return buildBundle({ artifact, signature: { ...signature, input: { kind: "tensor", shape: [6], dtype: "float32" } }, runtime: await runtimeFromDisk() }, tf);
}

const files = (bundle: BuiltBundle, python: PythonRuntimeFiles, id: PythonTargetId) => buildTarget(id, bundle, {}, python).files;
const paths = (list: { path: string }[]) => list.map((f) => f.path);
const textOf = (list: { path: string; bytes: Uint8Array; contentType: string }[], path: string) => {
  const file = list.find((f) => f.path === path);
  if (!file) throw new Error(`no ${path} in ${paths(list).join(", ")}`);
  return decodeText(file);
};

describe("the Python targets", () => {
  it("are listed beside the web targets, with the four a Python person asks for", () => {
    expect(PYTHON_TARGETS.map((t) => t.id)).toEqual(["streamlit", "gradio", "api", "notebook"]);
    expect(ALL_TARGETS.map((t) => t.id)).toEqual([...TARGETS.map((t) => t.id), "streamlit", "gradio", "api", "notebook"]);
  });

  it("carry the model, what it takes and gives, its tests, the page's description and the runtime, and none of the web page", async () => {
    const bundle = await customer();
    const python = await pythonFromDisk();
    for (const id of ["streamlit", "gradio", "api", "notebook"] as const) {
      const out = paths(files(bundle, python, id));
      for (const path of ["dlway.json", "app.json", "tests.json", "model/model.json", "dlway_runtime.py", "dlway_app.py", "selftest.py", "requirements.txt", "README.md"]) expect(out, `${id} holds ${path}`).toContain(path);
      expect(out.some((p) => p.startsWith("model/") && p.endsWith(".bin"))).toBe(true);
      expect(out).not.toContain("index.html");
      expect(out.some((p) => p.startsWith("runtime/"))).toBe(false);
    }
    expect(paths(files(bundle, python, "streamlit"))).toEqual(expect.arrayContaining(["streamlit_app.py", "Dockerfile"]));
    // A number box that is cleared stays empty and says so (`value=None`); without it Streamlit puts 0.00 back and the model is asked about a 0 the person never typed
    // (seen in a real browser on 7 December 2026, the Streamlit app of a PyTorch run's ONNX file).
    expect(decodeText(files(bundle, python, "streamlit").find((f) => f.path === "streamlit_app.py")!)).toContain("st.number_input(label, value=None, key=key");
    expect(paths(files(bundle, python, "gradio"))).toContain("app.py");
    expect(paths(files(bundle, python, "api"))).toEqual(expect.arrayContaining(["api.py", "Dockerfile"]));
    expect(paths(files(bundle, python, "notebook"))).toContain("model.ipynb");
  });

  it("is made the same way every time, and downloads as a zip named for the target", async () => {
    const bundle = await customer();
    const python = await pythonFromDisk();
    const a = buildTarget("streamlit", bundle, {}, python);
    const b = buildTarget("streamlit", bundle, {}, python);
    expect(a.files.map((f) => decodeText(f).length)).toEqual(b.files.map((f) => decodeText(f).length));
    expect(a.downloadName).toBe(`${bundle.stem}-streamlit.zip`);
    expect(a.zipped).toBe(true);
    expect(() => buildTarget("streamlit", bundle)).toThrow(/Python runtime has not been loaded/);
  });

  it("pins the libraries it was tested with, and asks for tf-keras because Keras 3 cannot read what TensorFlow.js writes", async () => {
    const bundle = await customer();
    const python = await pythonFromDisk();
    const requirements = textOf(files(bundle, python, "streamlit"), "requirements.txt");
    expect(requirements).toContain(`tensorflow==${PYTHON_PINS.tensorflow}`);
    expect(requirements).toContain(`tf-keras==${PYTHON_PINS.tfKeras}`);
    expect(requirements).toContain(`streamlit==${PYTHON_PINS.streamlit}`);
    expect(requirements).not.toContain("pillow");
    expect(textOf(files(bundle, python, "gradio"), "requirements.txt")).toContain(`gradio==${PYTHON_PINS.gradio}`);
    const api = textOf(files(bundle, python, "api"), "requirements.txt");
    expect(api).toContain(`fastapi==${PYTHON_PINS.fastapi}`);
    expect(api).toContain(`uvicorn==${PYTHON_PINS.uvicorn}`);
    expect(textOf(files(bundle, python, "streamlit"), "README.md")).toContain("Keras 3 cannot read");
    // A picture model needs Pillow, and an API that takes an upload needs python-multipart.
    const pictureBundle = await picture();
    expect(textOf(files(pictureBundle, python, "streamlit"), "requirements.txt")).toContain("pillow");
    expect(textOf(files(pictureBundle, python, "api"), "requirements.txt")).toContain(`python-multipart==${PYTHON_PINS.multipart}`);
  });

  it("drops TensorFlow from a model that was exported to ONNX: ONNX Runtime in the requirements, the ONNX file in the folder, and the words of every target say so", async () => {
    const bundle = await picture("onnx");
    const python = await pythonFromDisk();
    for (const id of ["streamlit", "gradio", "api", "notebook"] as const) {
      const out = files(bundle, python, id);
      const requirements = textOf(out, "requirements.txt");
      expect(requirements, `${id} requires onnxruntime`).toContain(`onnxruntime==${PYTHON_PINS.onnxruntime}`);
      expect(requirements).toContain("pillow");
      expect(requirements).not.toMatch(/tensorflow|tf-keras/);
      expect(paths(out)).toEqual(expect.arrayContaining(["model/model.onnx", "dlway.json", "dlway_runtime.py"]));
      expect(paths(out).some((p) => p.endsWith(".bin") || p === "model/model.json")).toBe(false);
      expect(textOf(out, "README.md")).toContain("ONNX Runtime");
      expect(textOf(out, "README.md")).not.toContain("tf-keras");
    }
    expect(textOf(files(bundle, python, "gradio"), "requirements.txt")).toContain(`gradio==${PYTHON_PINS.gradio}`);
    const notebook = textOf(files(bundle, python, "notebook"), "model.ipynb");
    expect(notebook).toContain("onnxruntime");
    expect(notebook).not.toContain("tensorflow");
    expect(JSON.parse(textOf(files(bundle, python, "streamlit"), "dlway.json")).model.format).toBe("onnx");
  });

  it("writes an API request type from the signature: a field for each column, the starting value as its default, a column name a Python name cannot be kept as an alias", async () => {
    const bundle = await customer();
    const api = apiApp(bundle.manifest.signature);
    expect(api).toContain("class Row(BaseModel):");
    expect(api).toMatch(/age: Optional\[int\] = Field\(40, description="in years; seen in training: 18 to 90"\)/);
    expect(api).toMatch(/member: Optional\[bool\] = Field\(False/);
    expect(api).toMatch(/plan: Optional\[str\] = Field\("2"/);
    expect(api).toContain("@app.post(\"/predict/batch\"");
    expect(api).toContain("DLWAY_API_KEY");
    // Names that are not Python names.
    const used = new Set<string>();
    expect([pyIdent("sepal length (cm)", used), pyIdent("class", used), pyIdent("2nd place", used), pyIdent("Sepal Length (cm)", used), pyIdent("日本語", used)]).toEqual(["sepal_length_cm", "class_", "f_2nd_place", "sepal_length_cm_2", "f_"]);
  });

  it("writes a picture API as an upload and a text API as a text, and neither takes a batch of pictures", async () => {
    expect(apiApp((await picture()).manifest.signature)).toContain("UploadFile");
    expect(apiApp((await picture()).manifest.signature)).not.toContain("/predict/batch");
    const textApi = apiApp((await text()).manifest.signature);
    expect(textApi).toContain("class Item(BaseModel):");
    expect(textApi).toContain("/predict/batch");
  });

  it("writes Python literals, not JSON ones", () => {
    expect(pyLiteral(true)).toBe("True");
    expect(pyLiteral(false)).toBe("False");
    expect(pyLiteral("a \"quoted\" word")).toBe('"a \\"quoted\\" word"');
    expect(toPython({ a: [1, null, true], b: "x" })).toBe('{"a": [1, None, True], "b": "x"}');
  });

  it("tells a model that reads through a Hugging Face encoder that Python cannot run it yet, and why", () => {
    const encoded = pythonSupport({ version: 1, input: { kind: "encoded", source: "text", encoder: { kind: "text", modelId: "x", dtype: "q8", dimension: 4 } as never }, outputs: [] });
    expect(encoded.ok).toBe(false);
    expect(encoded.reason).toMatch(/Hugging Face encoder/);
    expect(pythonSupport({ version: 1, input: { kind: "audio", sampleRate: 16000, seconds: 1 }, outputs: [] }).ok).toBe(false);
    expect(pythonSupport({ version: 1, input: { kind: "tensor", shape: [2], dtype: "float32" }, outputs: [] }).ok).toBe(true);
  });

  it("writes a notebook that is valid, loads the model, and checks it", async () => {
    const bundle = await customer();
    const python = await pythonFromDisk();
    const notebook = JSON.parse(textOf(files(bundle, python, "notebook"), "model.ipynb"));
    expect(notebook.nbformat).toBe(4);
    const source = notebook.cells.map((c: { source: string[] }) => c.source.join("")).join("\n");
    expect(source).toContain("runtime.load()");
    expect(source).toContain("selftest.check()");
    expect(source).toContain('"age": 41');
    expect(notebook.cells.every((c: { id: string }) => /^[A-Za-z0-9_-]{1,64}$/.test(c.id))).toBe(true);
    expect(new Set(notebook.cells.map((c: { id: string }) => c.id)).size).toBe(notebook.cells.length);
  });
});

describe("a Hugging Face model as a Python app", () => {
  const input = { modelId: "hf-internal-testing/tiny-random-DistilBertForSequenceClassification", task: "text-classification" };

  it("is a Streamlit app, a Gradio app or an API around transformers' pipeline, with the model's id and task in one module the three share", () => {
    for (const { id } of HUB_PYTHON_TARGETS) {
      const files = hubPythonFiles(id, input);
      const paths = files.map((f) => f.path);
      expect(paths).toEqual(expect.arrayContaining(["hub_model.py", "requirements.txt", "README.md", id === "streamlit" ? "streamlit_app.py" : id === "gradio" ? "app.py" : "api.py"]));
      const model = decodeText(files.find((f) => f.path === "hub_model.py")!);
      expect(model).toContain('MODEL_ID = "hf-internal-testing/tiny-random-DistilBertForSequenceClassification"');
      expect(model).toContain('TASK = "text-classification"');
      expect(model).toContain('INPUT = "text"');
      const requirements = decodeText(files.find((f) => f.path === "requirements.txt")!);
      expect(requirements).toContain(`transformers==${PYTHON_PINS.transformers}`);
      expect(requirements).toContain(`torch==${PYTHON_PINS.torch}`);
    }
  });

  it("reads a picture or an audio file where the task does, with the options the task needs", () => {
    expect(decodeText(hubPythonFiles("gradio", { modelId: "a/b", task: "image-classification" }).find((f) => f.path === "app.py")!)).toContain('gr.Image(type="pil"');
    expect(decodeText(hubPythonFiles("gradio", { modelId: "a/b", task: "automatic-speech-recognition" }).find((f) => f.path === "app.py")!)).toContain('gr.Audio(type="filepath"');
    expect(decodeText(hubPythonFiles("api", { modelId: "a/b", task: "image-classification" }).find((f) => f.path === "requirements.txt")!)).toContain("python-multipart");
    expect(decodeText(hubPythonFiles("api", { modelId: "a/b", task: "text-classification" }).find((f) => f.path === "requirements.txt")!)).not.toContain("python-multipart");
    expect(decodeText(hubPythonFiles("streamlit", { modelId: "a/b", task: "token-classification" }).find((f) => f.path === "hub_model.py")!)).toContain('{"aggregation_strategy": "simple"}');
    expect(decodeText(hubPythonFiles("streamlit", { modelId: "a/b", task: "automatic-speech-recognition" }).find((f) => f.path === "README.md")!)).toContain("ffmpeg");
  });

  it("refuses a task that is not a Hub task, and an id that is not a model id", () => {
    expect(hubPythonSupport("text-classification").ok).toBe(true);
    expect(hubPythonSupport("unheard-of").ok).toBe(false);
    expect(hubPythonSupport("text-to-image").ok).toBe(false);
    expect(() => hubPythonFiles("api", { modelId: "a/b", task: "unheard-of" })).toThrow(/not one the Python apps cover/);
    expect(() => hubPythonFiles("api", { modelId: "not a model; rm -rf", task: "text-classification" })).toThrow(/does not look like a Hugging Face model id/);
  });

  it("covers every task the page serves, in every app, and writes no hole into the source", () => {
    for (const task of HUB_TASKS) {
      expect(hubPythonSupport(task.id), task.id).toEqual({ ok: true });
      for (const { id } of HUB_PYTHON_TARGETS) {
        const files = hubPythonFiles(id, { modelId: "a/b", task: task.id, options: task.id === "zero-shot-classification" || task.id === "zero-shot-image-classification" ? { labels: "a, b" } : undefined, translation: task.id === "translation" ? "nllb" : null });
        for (const file of files) {
          const source = decodeText(file);
          expect(source, `${task.id}/${id}/${file.path}`).not.toMatch(/undefined|\[object |NaN/);
          // The Python is indented with four spaces and has no tab or stray template marker.
          if (file.path.endsWith(".py")) expect(source, `${task.id}/${id}/${file.path}`).not.toMatch(/\t|\$\{/);
        }
      }
    }
  });

  const file = (target: "streamlit" | "gradio" | "api", input: HubPythonInput, path: string) => decodeText(hubPythonFiles(target, input).find((f) => f.path === path)!);

  it("asks for the labels beside a text, starting from the ones set on the deployment, and sorts into them", () => {
    const input = { modelId: "a/b", task: "zero-shot-classification", options: { labels: "sports, politics", multi_label: true, hypothesis_template: "This text is about {}." } };
    const model = file("gradio", input, "hub_model.py");
    expect(model).toContain('EXTRA = {"labels": "sports, politics", "multi_label": True}');
    expect(model).toContain('HYPOTHESIS = "This text is about {}."');
    expect(model).toContain('pipe(value, candidate_labels=split_labels(extra.get("labels")), multi_label=bool(extra.get("multi_label")), hypothesis_template=HYPOTHESIS, **OPTIONS)');
    // The pipeline answers with two lists; the apps read one list, as for any classifier.
    expect(model).toContain('[{"label": label, "score": score} for label, score in zip(result["labels"], result["scores"])]');
    const gradio = file("gradio", input, "app.py");
    expect(gradio).toContain("def predict(value, labels, multi_label):");
    expect(gradio).toContain('hub_model.run(value, labels=labels, multi_label=multi_label)');
    expect(gradio).toContain('gr.Textbox(label="Labels", value=hub_model.EXTRA["labels"], info="Separate them with commas.")');
    expect(gradio).toContain('gr.Checkbox(label="More than one label can be true", value=hub_model.EXTRA["multi_label"])');
    const streamlit = file("streamlit", input, "streamlit_app.py");
    expect(streamlit).toContain('labels = st.text_input("Labels", value=hub_model.EXTRA["labels"], help="Separate them with commas.")');
    expect(streamlit).toContain("ready = bool(value.strip()) and bool(labels.strip())");
    expect(streamlit).toContain("hub_model.run(value, labels=labels, multi_label=multi_label)");
    const api = file("api", input, "api.py");
    expect(api).toContain('class Item(BaseModel):\n    text: str\n    labels: str = hub_model.EXTRA["labels"]\n    multi_label: bool = hub_model.EXTRA["multi_label"]\n');
    expect(api).toContain("hub_model.run(item.text, labels=item.labels, multi_label=item.multi_label)");
    // A picture to sort into labels asks for the labels as form fields beside the upload.
    const image = { modelId: "a/b", task: "zero-shot-image-classification", options: { labels: "a cat, a dog" } };
    expect(file("api", image, "api.py")).toContain('labels: str = Form(default=hub_model.EXTRA["labels"])');
    expect(file("api", image, "requirements.txt")).toContain("python-multipart");
    expect(file("gradio", image, "app.py")).toContain('inputs=[gr.Image(type="pil", label="Picture"), gr.Textbox(label="Labels", value=hub_model.EXTRA["labels"]');
    expect(file("gradio", image, "hub_model.py")).toContain('HYPOTHESIS = "This is a photo of {}."');
  });

  it("asks for a question and the passage it is about, and is pinned to the transformers that still has the pipeline", () => {
    const input = { modelId: "a/b", task: "question-answering" };
    expect(file("streamlit", input, "streamlit_app.py")).toContain('value = st.text_input("Question", help=hub_model.HINT or None)\ncontext = st.text_area("Passage", value=hub_model.EXTRA["context"], height=200, help="The text the answer is to be found in.")\nready = bool(value.strip()) and bool(context.strip())');
    expect(file("api", input, "api.py")).toContain('class Item(BaseModel):\n    question: str\n    context: str = hub_model.EXTRA["context"]\n');
    expect(file("api", input, "api.py")).toContain("hub_model.run(item.question, context=item.context)");
    expect(file("gradio", input, "hub_model.py")).toContain('return pipe(question=value, context=extra["context"], **OPTIONS)');
    // transformers 5 removed this pipeline; the app is pinned to the last version that has it, and (for Gradio) the Gradio that works with it.
    expect(file("streamlit", input, "requirements.txt")).toContain(`transformers==${PYTHON_PINS.transformersLegacy}`);
    expect(file("streamlit", input, "requirements.txt")).not.toContain(`transformers==${PYTHON_PINS.transformers}`);
    expect(file("gradio", input, "requirements.txt")).toContain(`gradio==${PYTHON_PINS.gradioLegacy}`);
    expect(file("gradio", input, "README.md")).toContain(`pinned to transformers ${PYTHON_PINS.transformersLegacy}`);
    expect(file("streamlit", input, "requirements.txt")).toContain(`streamlit==${PYTHON_PINS.streamlit}`);
    for (const task of ["summarization", "translation", "image-to-text"]) expect(file("api", { modelId: "a/b", task }, "requirements.txt"), task).toContain(`transformers==${PYTHON_PINS.transformersLegacy}`);
    for (const task of ["text-classification", "zero-shot-classification", "object-detection", "text-generation", "automatic-speech-recognition"]) expect(file("api", { modelId: "a/b", task }, "requirements.txt"), task).toContain(`transformers==${PYTHON_PINS.transformers}`);
  });

  it("draws the boxes an object detector finds, and lets the person say how sure a box must be", () => {
    const input = { modelId: "a/b", task: "object-detection", options: { threshold: 0.3 } };
    expect(file("streamlit", input, "streamlit_app.py")).toContain('threshold = st.slider("Least sure to show", min_value=0.05, max_value=0.99, value=hub_model.EXTRA["threshold"], step=0.05)');
    expect(file("streamlit", input, "streamlit_app.py")).toContain("st.image(hub_model.annotate(value, result))");
    const gradio = file("gradio", input, "app.py");
    expect(gradio).toContain('return hub_model.headline(result), result, hub_model.annotate(value, result)');
    expect(gradio).toContain('outputs=[gr.Textbox(label="Answer"), gr.JSON(label="Details"), gr.Image(label="Objects found")]');
    expect(file("api", input, "api.py")).toContain('threshold: float = Form(default=hub_model.EXTRA["threshold"])');
    const model = file("api", input, "hub_model.py");
    expect(model).toContain("THRESHOLD = 0.3");
    expect(model).toContain("def annotate(image, result):");
    expect(file("api", input, "requirements.txt")).toContain("timm");
    // Only a detector draws.
    expect(file("gradio", { modelId: "a/b", task: "image-classification" }, "app.py")).not.toContain("annotate");
  });

  it("carries the deployment's settings into the app: how many answers, how long, the languages, the system prompt, the temperature", () => {
    expect(file("gradio", { modelId: "a/b", task: "text-classification", options: { top_k: 7 } }, "hub_model.py")).toContain('OPTIONS = {"top_k": 7}');
    expect(file("gradio", { modelId: "a/b", task: "text-classification" }, "hub_model.py")).toContain('OPTIONS = {"top_k": 3}');
    expect(file("gradio", { modelId: "a/b", task: "summarization", options: { max_new_tokens: 40 } }, "hub_model.py")).toContain('OPTIONS = {"max_new_tokens": 40}');
    const chat = file("api", { modelId: "a/b", task: "text-generation", options: { system: "Answer in rhyme.", temperature: 0.2, max_new_tokens: 64 } }, "hub_model.py");
    expect(chat).toContain('MODE = "chat"');
    expect(chat).toContain('SYSTEM = "Answer in rhyme."');
    expect(chat).toContain('OPTIONS = {"max_new_tokens": 64, "do_sample": True, "temperature": 0.2}');
    expect(chat).toContain('messages = ([{"role": "system", "content": SYSTEM}] if SYSTEM.strip() else []) + [{"role": "user", "content": value}]');
    expect(file("api", { modelId: "a/b", task: "text-generation", options: { mode: "complete" } }, "hub_model.py")).toContain('MODE = "complete"');
    // No temperature is the likeliest word each time, even for a model whose own settings sample (GPT-2's do).
    expect(file("api", { modelId: "a/b", task: "text-generation", options: { temperature: 0 } }, "hub_model.py")).toContain('"do_sample": False');
    // The slider offers 0.05 to 0.99, so the app does not start outside it.
    expect(file("api", { modelId: "a/b", task: "object-detection", options: { threshold: 0.001 } }, "hub_model.py")).toContain("THRESHOLD = 0.05");
    expect(file("gradio", { modelId: "a/b", task: "text-generation", options: { mode: "complete" } }, "app.py")).toContain('label="Text to continue"');
    const speech = file("api", { modelId: "a/b", task: "automatic-speech-recognition", options: { language: "french", translate: true, timestamps: true } }, "hub_model.py");
    expect(speech).toContain('OPTIONS = {"return_timestamps": True, "generate_kwargs": {"language": "french", "task": "translate"}}');
    // A model that translates between many languages asks for them, with the codes its family reads; one that translates between two does not.
    const many = { modelId: "a/b", task: "translation", translation: "nllb" as const, options: { src_lang: "eng_Latn", tgt_lang: "fra_Latn" } };
    expect(file("streamlit", many, "streamlit_app.py")).toContain('src_lang = st.text_input("From", value=hub_model.EXTRA["src_lang"], help="Language codes of this family look like eng_Latn, fra_Latn, deu_Latn.")');
    expect(file("streamlit", many, "streamlit_app.py")).toContain("ready = bool(value.strip()) and bool(tgt_lang.strip())");
    expect(file("api", many, "hub_model.py")).toContain('EXTRA = {"src_lang": "eng_Latn", "tgt_lang": "fra_Latn"}');
    expect(file("streamlit", { modelId: "a/b", task: "translation" }, "streamlit_app.py")).not.toContain("src_lang");
    expect(file("api", { modelId: "a/b", task: "translation" }, "requirements.txt")).toContain("sentencepiece");
  });

  it("reads the answer of every kind of task in a few words", () => {
    // The Python is run by scripts/deploy-python-smoke.mjs; here, that the module says which answers it can read.
    const model = file("api", { modelId: "a/b", task: "question-answering" }, "hub_model.py");
    expect(model).toContain('if "answer" in first:');
    expect(model).toContain("found = [item for item in items if isinstance(item, dict) and \"box\" in item]");
    expect(model).toContain('"Nothing found above the threshold."');
    expect(model).toContain('return str(said[-1]["content"]) if isinstance(said, list)');
  });
});

describe.skipIf(!writeTo)("bundles and apps for scripts/deploy-python-smoke.mjs", () => {
  it("writes a Hugging Face model's apps, for each kind of task: one input, several inputs, boxes", async () => {
    const apps: [string, HubPythonInput][] = [
      ["hub-text", { modelId: "hf-internal-testing/tiny-random-DistilBertForSequenceClassification", task: "text-classification" }],
      ["hub-image", { modelId: "hf-internal-testing/tiny-random-ViTForImageClassification", task: "image-classification" }],
      ["hub-zeroshot", { modelId: "MoritzLaurer/xtremedistil-l6-h256-zeroshot-v1.1-all-33", task: "zero-shot-classification", options: { labels: "sports, politics, cooking" } }],
      ["hub-zeroshot-image", { modelId: "hf-internal-testing/tiny-random-clip-zero-shot-image-classification", task: "zero-shot-image-classification", options: { labels: "a cat, a dog" } }],
      ["hub-detect", { modelId: "hf-internal-testing/tiny-detr-mobilenetsv3", task: "object-detection", options: { threshold: 0.05 } }],
      ["hub-fill", { modelId: "hf-internal-testing/tiny-random-DistilBertForMaskedLM", task: "fill-mask" }],
      ["hub-entities", { modelId: "hf-internal-testing/tiny-random-DistilBertForTokenClassification", task: "token-classification" }],
      ["hub-generate", { modelId: "sshleifer/tiny-gpt2", task: "text-generation", options: { mode: "complete", max_new_tokens: 8, temperature: 0 } }],
      // The tasks transformers 5 removed: their apps are pinned to the last 4.x.
      ["hub-qa", { modelId: "sshleifer/tiny-distilbert-base-cased-distilled-squad", task: "question-answering" }],
      ["hub-translate", { modelId: "sshleifer/tiny-marian-en-de", task: "translation" }],
      // A model that translates between many languages asks for the two, with the codes its family reads.
      ["hub-translate-many", { modelId: "hf-internal-testing/tiny-random-M2M100ForConditionalGeneration", task: "translation", translation: "m2m100", options: { src_lang: "en", tgt_lang: "fr", max_new_tokens: 8 } }],
      ["hub-summarize", { modelId: "hf-internal-testing/tiny-random-T5ForConditionalGeneration", task: "summarization", options: { max_new_tokens: 8 } }],
      ["hub-caption", { modelId: "hf-internal-testing/tiny-random-VisionEncoderDecoderModel-vit-gpt2", task: "image-to-text", options: { max_new_tokens: 8 } }],
    ];
    for (const [name, spec] of apps) {
      for (const { id } of HUB_PYTHON_TARGETS) {
        for (const file of hubPythonFiles(id, spec)) {
          const full = join(writeTo!, name, id, file.path);
          await mkdir(dirname(full), { recursive: true });
          await writeFile(full, file.bytes);
        }
      }
    }
  });

  it("writes each kind of model's four Python targets", async () => {
    const python = await pythonFromDisk();
    const bundles: [string, BuiltBundle][] = [
      ["churn", await tabular("binary")],
      ["species", await tabular("softmax")],
      ["price", await tabular("regression")],
      ["multi", await tabular("multi")],
      ["customer", await customer()],
      ["prepared", (await preparedBundle(true)).bundle],
      ["review", await text()],
      ["colours", await picture()],
      ["raw", await tensorModel()],
      // The same kinds of model exported to ONNX, whose apps run on ONNX Runtime with no TensorFlow installed.
      ["churn-onnx", await tabular("binary", "onnx")],
      ["multi-onnx", await tabular("multi", "onnx")],
      ["customer-onnx", await customer("onnx")],
      ["review-onnx", await text("onnx")],
      ["colours-onnx", await picture("onnx")],
    ];
    for (const [name, bundle] of bundles) {
      for (const { id } of PYTHON_TARGETS) {
        for (const file of buildTarget(id, bundle, {}, python).files) {
          const full = join(writeTo!, name, id, file.path);
          await mkdir(dirname(full), { recursive: true });
          await writeFile(full, file.bytes);
        }
      }
      // The web bundle's own test answers are the ones the Python runtime must reproduce.
      expect(bundle.testCount).toBeGreaterThan(0);
    }
  });
});
