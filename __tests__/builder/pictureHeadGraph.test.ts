// The same head as headGraph.test.ts, on a picture encoder: Picture input → Pretrained model → ordinary layers → Output. There is no LoRA script for pictures,
// so a graph that starts at a Picture input is a head from its first block. What may connect, what is wrong with such a graph, the ordinary graph and
// table it trains as, the pictures read through an encoder, and a run for real on TensorFlow.js.

import { afterEach, describe, expect, it } from "vitest";
import { connectionRefusal, headDatasetShell, headGraphFromSettings, headGraphToModelGraph, headInputKind, hubColumns, hubFamily, hubGraphProblems, inputColumnOf, HEAD_VECTOR_ID, type HubData } from "../../components/studio/builder/hubGraph";
import { getDefaultConfig } from "../../components/studio/builder/layerRegistry";
import { generateTFJSCode } from "../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection, ModelGraph, SharedDataset } from "../../components/studio/builder/types";
import { validateGraph } from "../../components/studio/builder/validation";
import { embedGraphRows, graphEncoderSpec } from "../../lib/fineTune/head/graphData";
import { clearEncoderCaches, loadEncoder, setEncoderRuntimeFactory, type EncoderSpec, type RuntimeFactory } from "../../lib/ml/encoders";
import { deserializeModelArtifact, isValidModelArtifactFile, serializeModelArtifact, type ModelArtifactFile } from "../../lib/ml/modelArtifact";

const node = (id: string, type: string, config: BuilderNodeData["config"] = {}, y = 0): BuilderNodeData => ({ id, type, x: 0, y, config: { ...getDefaultConfig(type), ...config } });
const link = (from: string, to: string): Connection => ({ id: `${from}-${to}`, fromNode: from, fromPort: 0, toNode: to, toPort: 0 });

const VISION: EncoderSpec = { kind: "image", modelId: "test/fake-vision", dtype: "q8", pooling: "cls", normalize: true };

/** Picture input → Pretrained model → Dense(2, softmax) → Output, drawn the way a person draws a linear probe on pictures. */
function pictureGraph(overrides: { picture?: BuilderNodeData["config"]; model?: BuilderNodeData["config"]; dense?: BuilderNodeData["config"]; output?: BuilderNodeData["config"] } = {}): ModelGraph {
  return {
    nodes: [
      node("p", "hf_image", { column: "media_ref", ...overrides.picture }, 0),
      node("m", "hf_pretrained", { modelId: "test/fake-vision", ...overrides.model }, 100),
      node("d", "dense", { units: 2, activation: "softmax", ...overrides.dense }, 200),
      node("o", "output", { name: "label", targetColumn: "label", taskType: "classification", lossFn: "categorical_crossentropy", ...overrides.output }, 300),
    ],
    connections: [link("p", "m"), link("m", "d"), link("d", "o")],
  };
}

/** The manifest a folder of pictures dropped on the Data Hub leaves: a row for each file, `media_ref` naming it, the folder as `label`. */
function pictureTable(each = 30): HubData & SharedDataset {
  const records = ["cat", "dog"].flatMap((label) => Array.from({ length: each }, (_, i) => ({ sample_id: `${label}-${i}`, media_ref: `${label}-${i}`, label })));
  return { name: "animals", headers: ["sample_id", "media_ref", "label"], rows: records.map((r) => [r.sample_id, r.media_ref, r.label]), records };
}

function reviews(): HubData {
  const records = [{ review: "I love it", sentiment: "positive" }, { review: "I hate it", sentiment: "negative" }];
  return { name: "reviews.csv", headers: ["review", "sentiment"], rows: records.map((r) => [r.review, r.sentiment]), records };
}

const textGraph = (): ModelGraph => ({
  nodes: [node("t", "hf_text", { column: "review" }), node("m", "hf_pretrained", { modelId: "test/fake-encoder" }), node("d", "dense", { units: 2, activation: "softmax" }), node("o", "output", { name: "sentiment", targetColumn: "sentiment", taskType: "classification", lossFn: "categorical_crossentropy" })],
  connections: [link("t", "m"), link("m", "d"), link("d", "o")],
});

const errors = (graph: ModelGraph, data: HubData | null = pictureTable(), context = {}) => hubGraphProblems(graph, data, context).filter((p) => p.severity === "error").map((p) => p.message);

/** A picture's "file" is a blob saying its class, and the encoder's vector for it is that class's direction. */
const fileFor = (ref: string) => new Blob([ref.startsWith("cat") ? "cat" : "dog"]);
const visionRuntime = (log: unknown[][] = []): RuntimeFactory => async () => ({
  async run(inputs) {
    log.push(inputs);
    const data = (inputs as string[]).flatMap((tag) => (tag === "cat" ? [1, 0.1, 0, 0] : [0.1, 1, 0, 0]));
    return { data, dims: [inputs.length, 4] };
  },
  probe: async () => "probe",
  prepare: async (input) => (typeof input === "string" ? input : (input as Blob).text()),
});

afterEach(() => {
  setEncoderRuntimeFactory(null);
  clearEncoderCaches();
});

describe("which blocks connect, and what kind of graph it is", () => {
  const graph = pictureGraph();

  it("lets a Picture input feed the Pretrained model, and nothing else", () => {
    expect(connectionRefusal(graph.nodes, "p", "m", graph.connections)).toBeNull();
    const nodes = [node("p", "hf_image"), node("m", "hf_pretrained"), node("dense", "dense")];
    expect(connectionRefusal(nodes, "p", "dense")).toMatch(/Dense cannot follow a Picture input/);
    expect(connectionRefusal(nodes, "dense", "p")).toMatch(/Picture input starts a Hugging Face model; it takes no input/);
    expect(connectionRefusal([node("m", "hf_pretrained"), node("l", "hf_lora")], "l", "m")).toMatch(/Pretrained model takes a Text input or a Picture input/);
  });

  it("refuses a LoRA adapter or a Task head on a graph that reads pictures, since DLWAY writes no script for them", () => {
    const nodes = [...graph.nodes, node("l", "hf_lora"), node("h", "hf_head")];
    expect(connectionRefusal(nodes, "m", "l", [link("p", "m")])).toMatch(/LoRA adapter belongs to a LoRA fine-tune, which DLWAY writes for text only/);
    expect(connectionRefusal(nodes, "m", "h", [link("p", "m")])).toMatch(/Task head belongs to a LoRA fine-tune, which DLWAY writes for text only/);
  });

  it("is a head from its first block, and a LoRA graph only when an adapter has been put in beside the picture", () => {
    expect(hubFamily([node("p", "hf_image"), node("m", "hf_pretrained")])).toBe("head");
    expect(hubFamily(graph.nodes)).toBe("head");
    expect(hubFamily([...graph.nodes, node("l", "hf_lora")])).toBe("lora");
  });

  it("reads the kind from the input it has", () => {
    expect(headInputKind(graph)).toBe("image");
    expect(headInputKind(textGraph())).toBe("text");
    expect(headInputKind({ nodes: [] })).toBe("text");
  });
});

describe("the problems of a head on a picture encoder", () => {
  const encoder = (kind: "text" | "image") => ({ encoder: { usable: true, reason: "", kind } });

  it("has none when it is complete and its encoder reads pictures", () => {
    expect(errors(pictureGraph(), pictureTable(), encoder("image"))).toEqual([]);
  });

  it("says a text encoder cannot read a Picture input, and the reverse", () => {
    expect(errors(pictureGraph(), pictureTable(), encoder("text"))).toEqual([expect.stringMatching(/test\/fake-vision reads text, and the Picture input reads pictures.*Xenova\/dinov2-small/)]);
    expect(errors(textGraph(), reviews(), encoder("image"))).toEqual([expect.stringMatching(/reads pictures, and the Text input reads text/)]);
  });

  it("asks for an input, and for one only", () => {
    const g = pictureGraph();
    const without: ModelGraph = { nodes: g.nodes.filter((n) => n.id !== "p"), connections: g.connections.filter((c) => c.fromNode !== "p") };
    expect(errors(without)).toEqual(expect.arrayContaining([expect.stringMatching(/no Text input or Picture input/)]));
    const both: ModelGraph = { nodes: [...g.nodes, node("t", "hf_text", { column: "label" })], connections: [...g.connections, link("t", "m")] };
    expect(errors(both)).toEqual(expect.arrayContaining([expect.stringMatching(/2 inputs; a head on an encoder reads one/)]));
    const unconnected: ModelGraph = { ...g, connections: g.connections.filter((c) => c.id !== "p-m") };
    expect(errors(unconnected)).toEqual(expect.arrayContaining([expect.stringMatching(/Connect the Picture input into it/)]));
  });

  it("words the column checks for pictures", () => {
    expect(errors(pictureGraph({ picture: { column: "path" } }))).toEqual([expect.stringMatching(/animals has no column “path”/)]);
    expect(errors(pictureGraph({ output: { targetColumn: "media_ref" } }))).toEqual([expect.stringMatching(/classes cannot be the picture column/)]);
  });

  it("counts an input that was never set as naming media_ref, as its inspector shows it, so a template or a pasted graph is not told it has no column", () => {
    const bare: ModelGraph = { ...pictureGraph(), nodes: pictureGraph().nodes.map((n) => (n.id === "p" ? { ...n, config: {} } : n)) };
    expect(hubColumns(bare)).toEqual({ inputColumn: "media_ref", labelColumn: "label" });
    expect(errors(bare)).toEqual([]);
    expect(inputColumnOf({ type: "hf_image", config: { column: "  " } })).toBe("media_ref");
    // A Text input has no such default: its column is chosen, or it is not.
    expect(inputColumnOf({ type: "hf_text", config: {} })).toBe("");
    const unset: ModelGraph = { ...textGraph(), nodes: textGraph().nodes.map((n) => (n.id === "t" ? { ...n, config: { column: "" } } : n)) };
    expect(errors(unset, reviews())).toEqual([expect.stringMatching(/No text column is chosen/)]);
  });

  it("warns, without stopping anything, when the table is not the manifest a folder of pictures makes", () => {
    const plain: HubData = { name: "files.csv", headers: ["media_ref", "label"], rows: [], records: [{ media_ref: "a", label: "x" }] };
    const problems = hubGraphProblems(pictureGraph(), plain, encoder("image"));
    expect(problems.filter((p) => p.severity === "error")).toEqual([]);
    expect(problems.find((p) => p.severity === "warning")?.message).toMatch(/does not look like a table of pictures.*media_ref column/);
    expect(hubGraphProblems(pictureGraph(), pictureTable(), encoder("image")).filter((p) => p.severity === "warning")).toEqual([]);
  });

  it("says why a picture cannot go with a LoRA adapter, once, without also asking for a Text input", () => {
    const mixed: ModelGraph = { nodes: [...pictureGraph().nodes.filter((n) => n.type !== "dense"), node("l", "hf_lora"), node("h", "hf_head")], connections: [link("p", "m"), link("m", "l"), link("l", "h"), link("h", "o")] };
    const messages = errors(mixed);
    expect(messages.filter((message) => /writes no script for tuning a model on pictures/.test(message))).toHaveLength(1);
    expect(messages.some((message) => /no Text input/.test(message))).toBe(false);
  });

  it("is part of the builder's own check, on the graph training runs", () => {
    expect(validateGraph(pictureGraph(), pictureTable(), { dimension: 4 }).filter((p) => p.severity === "error")).toEqual([]);
    expect(validateGraph(pictureGraph({ dense: { units: 5 } }), pictureTable(), { dimension: 4 }).some((p) => /units|classes/i.test(p.message))).toBe(true);
    expect(validateGraph(pictureGraph({ picture: { column: "path" } }), pictureTable(), { dimension: 4 }).some((p) => p.severity === "error" && /no column “path”/.test(p.message))).toBe(true);
  });
});

describe("the ordinary graph and table a head on pictures trains as", () => {
  it("replaces the Picture input and the Pretrained model with an Input of the encoder's vector size", () => {
    const ordinary = headGraphToModelGraph(pictureGraph(), 384);
    expect(ordinary.nodes.map((n) => n.type)).toEqual(["input", "dense", "output"]);
    expect(ordinary.nodes[0]).toMatchObject({ id: HEAD_VECTOR_ID, config: { shape: "384" } });
    expect(ordinary.connections.map((c) => [c.fromNode, c.toNode])).toEqual([[HEAD_VECTOR_ID, "d"], ["d", "o"]]);
  });

  it("makes the table of zeros with the real classes, so the code and the checks are the run's own", () => {
    const shell = headDatasetShell(pictureTable(), pictureGraph(), 4)!;
    expect(shell.headers).toEqual(["e0", "e1", "e2", "e3", "label"]);
    expect(shell.records.map((r) => r.label)).toEqual(["cat", "dog"]);
    expect(headDatasetShell(pictureTable(), pictureGraph({ picture: { column: "path" } }), 4)).toBeNull();
  });

  it("is what Fine-Tune's picture head settings draw, ready to be opened on the canvas", () => {
    const graph = headGraphFromSettings({ modelId: "Xenova/dinov2-small", kind: "image", textColumn: "media_ref", labelColumn: "label", classes: 3, hidden: 32, dropout: 0.1 });
    expect(graph.nodes.map((n) => n.type)).toEqual(["hf_image", "hf_pretrained", "dense", "dropout", "dense", "output"]);
    expect(graph.nodes[0].config).toMatchObject({ column: "media_ref" });
    expect(hubFamily(graph.nodes)).toBe("head");
    expect(errors(graph)).toEqual([]);
    expect(validateGraph(graph, pictureTable(), { dimension: 384 }).filter((p) => p.severity === "error")).toEqual([]);
  });

  it("chooses an encoder's pooling as Fine-Tune does: the mean of a text's tokens, a picture's first token", () => {
    expect(graphEncoderSpec("text", "a/b", "q8")).toEqual({ kind: "text", modelId: "a/b", dtype: "q8", pooling: "mean", normalize: true });
    expect(graphEncoderSpec("image", "a/b", "fp32")).toEqual({ kind: "image", modelId: "a/b", dtype: "fp32", pooling: "cls", normalize: true });
  });
});

describe("embedGraphRows, on pictures", () => {
  const embed = (extra: Partial<Parameters<typeof embedGraphRows>[0]> = {}) => embedGraphRows({ spec: VISION, dataset: pictureTable(), inputColumn: "media_ref", labelColumn: "label", runtimeFactory: visionRuntime(), resolvePicture: async (ref) => fileFor(ref), ...extra });

  it("reads each picture's file through the encoder and makes the table the code trains on", async () => {
    const embedded = await embed();
    expect(embedded.encoder).toEqual({ ...VISION, dimension: 4 });
    expect(embedded.dataset.name).toBe("animals");
    expect(embedded.dataset.headers).toEqual(["e0", "e1", "e2", "e3", "label"]);
    expect(embedded.rows).toBe(60);
    expect(embedded.unreadable).toBe(0);
    expect(embedded.dataset.records[0]).toEqual({ e0: 1, e1: 0.1, e2: 0, e3: 0, label: "cat" });
    expect(embedded.dataset.records.at(-1)).toEqual({ e0: 0.1, e1: 1, e2: 0, e3: 0, label: "dog" });
  });

  it("leaves out a picture whose file is gone, counts it, and keeps the rest in order", async () => {
    const embedded = await embed({ resolvePicture: async (ref) => (ref.endsWith("-3") || ref.endsWith("-7") ? null : fileFor(ref)) });
    expect(embedded.unreadable).toBe(4);
    expect(embedded.rows).toBe(56);
    expect(embedded.dataset.records.map((r) => r.label).join("")).toBe("cat".repeat(28) + "dog".repeat(28));
  });

  it("fails plainly when no picture can be read, and counts a row with no picture or no class as dropped, not unreadable", async () => {
    await expect(embed({ resolvePicture: async () => null })).rejects.toThrow(/None of the 60 pictures of animals could be read/);
    const data = pictureTable(5);
    data.records.push({ sample_id: "x", media_ref: "", label: "cat" }, { sample_id: "y", media_ref: "cat-1", label: "" });
    const embedded = await embed({ dataset: data });
    expect(embedded.dropped).toBe(2);
    expect(embedded.unreadable).toBe(0);
    expect(embedded.rows).toBe(10);
  });

  it("reads them a few at a time, reports its progress as a whole, and keeps what it read for the session", async () => {
    const big = pictureTable(100);
    const log: unknown[][] = [];
    const seen: number[] = [];
    // Full precision reads sixteen at a time, where a quantized encoder reads one (lib/ml/encoders.ts): enough chunks of 64 to see them go by, quickly.
    const factory = visionRuntime(log);
    const embedded = await embed({ dataset: big, spec: { ...VISION, dtype: "fp32" }, runtimeFactory: factory, onPhase: (phase) => { if (phase.phase === "reading") seen.push(phase.done); } });
    expect(embedded.rows).toBe(200);
    expect(seen.at(-1)).toBe(200);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    const readBefore = log.flat().length;
    expect(readBefore).toBeGreaterThanOrEqual(200);
    // The same pictures again: the encoder remembers each by its file's name, so none is read again.
    await embed({ dataset: big, spec: { ...VISION, dtype: "fp32" }, runtimeFactory: factory });
    expect(log.flat().length).toBe(readBefore);
  });

  it("stops when asked, between pictures", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(embed({ signal: controller.signal })).rejects.toThrow(/Cancelled/);
  });
});

describe("a head graph on pictures, run for real", () => {
  it("trains the layers on the pictures' vectors, keeps a model that names its picture encoder, and the kept model reads a picture through it", async () => {
    const tf = await import("@tensorflow/tfjs");
    await tf.setBackend("cpu");
    await tf.ready();
    const embedded = await embedGraphRows({ spec: VISION, dataset: pictureTable(40), inputColumn: "media_ref", labelColumn: "label", runtimeFactory: visionRuntime(), resolvePicture: async (ref) => fileFor(ref) });
    const ordinary = headGraphToModelGraph(pictureGraph(), embedded.encoder.dimension);
    const code = generateTFJSCode(ordinary.nodes, ordinary.connections, { ...embedded.dataset, rows: embedded.dataset.records.map((r) => embedded.dataset.headers.map((h) => r[h])) }, { epochs: 40, batchSize: 16, modelName: "picture-head", encoder: embedded.encoder, earlyStopping: { enabled: false } });
    expect(code).toContain('{"input":"image","output":"classification"}');
    expect(code).toContain(`encoder: ${JSON.stringify(embedded.encoder)}`);
    expect(code).toContain("for its picture");

    const saved: ModelArtifactFile[] = [];
    const dlway = {
      saveModel: async (model: import("@tensorflow/tfjs").LayersModel, name: string, modality: ModelArtifactFile["modality"], meta: Record<string, unknown> = {}) => {
        saved.push(await serializeModelArtifact(model, { modelName: name, kind: "model", modality, classNames: meta.classNames as string[], encoder: meta.encoder as never, featureNames: meta.featureNames as string[] }));
      },
      saveCheckpoint: async () => undefined,
      loadCheckpoint: async () => null,
      reportMetrics: () => undefined,
    };
    const quiet = { log: () => undefined, warn: () => undefined, error: () => undefined };
    await new Function("require", "dlway", "console", "hubData", "dataHeaders", "dataName", `return (async () => {\n${code}\n})();`)((): typeof tf => tf, dlway, quiet, embedded.dataset.records, embedded.dataset.headers, embedded.dataset.name);

    const final = saved.at(-1)!;
    expect(isValidModelArtifactFile(final)).toBe(true);
    expect(final).toMatchObject({ modelName: "picture-head", modality: { input: "image", output: "classification" }, classNames: ["cat", "dog"], encoder: { kind: "image", pooling: "cls", dimension: 4 }, inputShape: [4] });

    // Used: the encoder reads a picture, and the head the kept model answers.
    setEncoderRuntimeFactory(visionRuntime());
    const model = await deserializeModelArtifact(final);
    const encoder = await loadEncoder(final.encoder!);
    const answer = async (picture: Blob) => {
      const vector = await encoder.embed([picture]);
      const out = tf.tidy(() => model.predict(tf.tensor2d(vector, [1, final.encoder!.dimension]))) as ReturnType<typeof tf.tensor>;
      const row = Array.from(await out.data());
      out.dispose();
      return final.classNames![row.indexOf(Math.max(...row))];
    };
    expect(await answer(new Blob(["cat"]))).toBe("cat");
    expect(await answer(new Blob(["dog"]))).toBe("dog");
  }, 60000);
});
