// A head on an encoder, drawn as a graph: Text input → Pretrained model → ordinary layers → Output. What may connect, what is wrong with such a
// graph, the ordinary graph and table it trains as, and a run for real: the encoder reads a dataset, the generated code trains the layers on the
// vectors on TensorFlow.js, and the model that is kept reads text through the encoder in Deployment.

import { afterEach, describe, expect, it } from "vitest";
import { connectionRefusal, headDatasetShell, headDimensionFromConfig, headGraphToModelGraph, headVectorColumns, hubFamily, hubGraphProblems, HEAD_GRAPH_MAX_ROWS, HEAD_VECTOR_ID, type HubData } from "../../components/studio/builder/hubGraph";
import { getDefaultConfig } from "../../components/studio/builder/layerRegistry";
import { generateTFJSCode } from "../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection, ModelGraph, SharedDataset } from "../../components/studio/builder/types";
import { validateGraph } from "../../components/studio/builder/validation";
import { embedGraphRows, GRAPH_MAX_ROWS } from "../../lib/fineTune/head/graphData";
import { clearEncoderCaches, loadEncoder, setEncoderRuntimeFactory, type EncoderRuntime, type EncoderSpec, type RuntimeFactory } from "../../lib/ml/encoders";
import { isValidModelArtifactFile, serializeModelArtifact, deserializeModelArtifact, type ModelArtifactFile } from "../../lib/ml/modelArtifact";

const node = (id: string, type: string, config: BuilderNodeData["config"] = {}, y = 0): BuilderNodeData => ({ id, type, x: 0, y, config: { ...getDefaultConfig(type), ...config } });
const link = (from: string, to: string): Connection => ({ id: `${from}-${to}`, fromNode: from, fromPort: 0, toNode: to, toPort: 0 });

/** Text → Pretrained model → Dense(2, softmax) → Output, the way a person draws a linear probe. */
function headGraph(overrides: { text?: BuilderNodeData["config"]; model?: BuilderNodeData["config"]; dense?: BuilderNodeData["config"]; output?: BuilderNodeData["config"] } = {}): ModelGraph {
  return {
    nodes: [
      node("t", "hf_text", { column: "review", ...overrides.text }, 0),
      node("m", "hf_pretrained", { modelId: "test/fake-encoder", ...overrides.model }, 100),
      node("d", "dense", { units: 2, activation: "softmax", ...overrides.dense }, 200),
      node("o", "output", { name: "sentiment", targetColumn: "sentiment", taskType: "classification", lossFn: "categorical_crossentropy", ...overrides.output }, 300),
    ],
    connections: [link("t", "m"), link("m", "d"), link("d", "o")],
  };
}

function reviews(each = 30): HubData & SharedDataset {
  const records = [
    ...Array.from({ length: each }, (_, i) => ({ review: `I love this thing number ${i}`, sentiment: "positive" })),
    ...Array.from({ length: each }, (_, i) => ({ review: `I hate this thing number ${i}`, sentiment: "negative" })),
  ];
  return { name: "reviews.csv", headers: ["review", "sentiment"], rows: records.map((r) => [r.review, r.sentiment]), records };
}

const errors = (graph: ModelGraph, data: HubData | null = reviews(), context = {}) => hubGraphProblems(graph, data, context).filter((p) => p.severity === "error").map((p) => p.message);

describe("which blocks connect, now that ordinary layers may follow the model", () => {
  const graph = headGraph();
  const refused = (from: string, to: string, graphOverride = graph) => connectionRefusal(graphOverride.nodes, from, to, graphOverride.connections);

  it("lets Dense, Dropout, normalization and activation layers follow the Pretrained model, and nothing else", () => {
    const nodes = [node("m", "hf_pretrained"), node("dense", "dense"), node("drop", "dropout"), node("bn", "batch_norm"), node("ln", "layer_norm"), node("act", "relu"), node("conv", "conv2d"), node("lstm", "lstm"), node("t", "hf_text")];
    for (const to of ["dense", "drop", "bn", "ln", "act"]) expect(connectionRefusal(nodes, "m", to)).toBeNull();
    expect(connectionRefusal(nodes, "m", "conv")).toMatch(/Conv2D cannot follow a Pretrained model: it makes one vector for each text/);
    expect(connectionRefusal(nodes, "m", "lstm")).toMatch(/cannot follow a Pretrained model/);
    expect(connectionRefusal(nodes, "t", "dense")).toMatch(/Dense cannot follow a Text input/);
  });

  it("keeps the ordinary layers after the model from being joined by an adapter or a Task head, and the reverse", () => {
    const withAdapter = [...graph.nodes, node("l", "hf_lora"), node("h", "hf_head")];
    // The adapter is refused once ordinary layers already follow the model…
    expect(connectionRefusal(withAdapter, "m", "l", graph.connections)).toMatch(/LoRA adapter belongs to a LoRA fine-tune.*A graph is one or the other/);
    expect(connectionRefusal(withAdapter, "m", "h", graph.connections)).toMatch(/Task head belongs to a LoRA fine-tune/);
    // …and a layer after the model is refused when an adapter is already there.
    expect(connectionRefusal(withAdapter, "m", "d")).toMatch(/Dense cannot follow the Pretrained model while the graph has a LoRA adapter or a Task head/);
    // With no ordinary layer connected yet, the adapter is as welcome as before.
    expect(connectionRefusal(withAdapter, "m", "l", [link("t", "m")])).toBeNull();
  });

  it("will not take the Output straight off the model, which would give it no classes to read", () => {
    expect(refused("m", "o")).toMatch(/Output follows a Task head in a LoRA fine-tune, or a Dense layer in a head on the encoder/);
    expect(refused("d", "o")).toBeNull();
  });
});

describe("hubFamily", () => {
  it("is a head on the encoder once ordinary layers are drawn and there is no adapter or Task head, and a LoRA fine-tune otherwise", () => {
    expect(hubFamily(headGraph().nodes)).toBe("head");
    expect(hubFamily([node("t", "hf_text"), node("m", "hf_pretrained")])).toBe("lora"); // just begun
    expect(hubFamily([node("t", "hf_text"), node("m", "hf_pretrained"), node("l", "hf_lora"), node("h", "hf_head"), node("o", "output")])).toBe("lora");
    expect(hubFamily([...headGraph().nodes, node("l", "hf_lora")])).toBe("lora"); // mixed: a LoRA graph with a stranger, which its problems name
  });
});

describe("the problems of a head on an encoder", () => {
  it("has none when it is complete and its encoder can run here", () => {
    expect(errors(headGraph(), reviews(), { encoder: { usable: true, reason: "", kind: "text" } })).toEqual([]);
  });

  it("says what is missing: a Text input, a model, an Output", () => {
    const g = headGraph();
    const without = (id: string): ModelGraph => ({ nodes: g.nodes.filter((n) => n.id !== id), connections: g.connections.filter((c) => c.fromNode !== id && c.toNode !== id) });
    expect(errors(without("t"))).toEqual(expect.arrayContaining([expect.stringMatching(/no Text input/)]));
    expect(errors(without("m"))).toEqual(expect.arrayContaining([expect.stringMatching(/no Pretrained model/)]));
    expect(errors(without("o"))).toEqual(expect.arrayContaining([expect.stringMatching(/no Output layer/)]));
    expect(errors(headGraph({ model: { modelId: "" } }))).toEqual(expect.arrayContaining([expect.stringMatching(/No Hub model is chosen/)]));
    const unconnected: ModelGraph = { ...g, connections: g.connections.filter((c) => c.id !== "t-m") };
    expect(errors(unconnected)).toEqual(expect.arrayContaining([expect.stringMatching(/Pretrained model has no input/)]));
  });

  it("refuses a layer that does not read a vector, and a regression Output", () => {
    const withConv: ModelGraph = { nodes: [...headGraph().nodes, node("c", "conv2d")], connections: [...headGraph().connections, link("m", "c")] };
    expect(errors(withConv)).toEqual(expect.arrayContaining([expect.stringMatching(/Conv2D does not read a vector/), expect.stringMatching(/Conv2D cannot follow a Pretrained model/)]));
    expect(errors(headGraph({ output: { taskType: "regression" } }))).toEqual([expect.stringMatching(/A head on an encoder classifies/)]);
  });

  it("checks the columns against the data", () => {
    expect(errors(headGraph({ text: { column: "body" } }))).toEqual([expect.stringMatching(/reviews.csv has no column “body”/)]);
    expect(errors(headGraph({ output: { targetColumn: "stars" } }))).toEqual([expect.stringMatching(/no column “stars”/)]);
    expect(errors(headGraph({ output: { targetColumn: "review" } }))).toEqual([expect.stringMatching(/classes cannot be the text column/)]);
    expect(errors(headGraph({ text: { column: "" } }))).toEqual([expect.stringMatching(/No text column is chosen/)]);
  });

  it("states the row limit, and refuses an encoder that cannot run here or that reads pictures", () => {
    const big = reviews();
    big.records = Array.from({ length: HEAD_GRAPH_MAX_ROWS + 1 }, (_, i) => ({ review: `r${i}`, sentiment: i % 2 ? "a" : "b" }));
    expect(errors(headGraph(), big)).toEqual([expect.stringMatching(/reads up to 5,000/)]);
    expect(GRAPH_MAX_ROWS).toBe(HEAD_GRAPH_MAX_ROWS);
    expect(errors(headGraph(), reviews(), { encoder: { usable: false, reason: "It has no ONNX files.", kind: "text" } })).toEqual([expect.stringMatching(/test\/fake-encoder cannot be an encoder here. It has no ONNX files/)]);
    expect(errors(headGraph(), reviews(), { encoder: { usable: true, reason: "", kind: "image" } })).toEqual([expect.stringMatching(/reads pictures, and the Text input reads text/)]);
  });

  it("is part of the builder's own check: the blocks' problems and the layers', on the graph training runs", () => {
    const data = reviews();
    const complete = validateGraph(headGraph(), data, { dimension: 4 });
    expect(complete.filter((p) => p.severity === "error")).toEqual([]);
    // The layers are checked as any model's are: a Dense that ends in the wrong number of classes is the ordinary check's to say.
    const wrongUnits = validateGraph(headGraph({ dense: { units: 5 } }), data, { dimension: 4 });
    expect(wrongUnits.some((p) => /units|classes/i.test(p.message))).toBe(true);
    // An error of the blocks is still an error here.
    expect(validateGraph(headGraph({ text: { column: "body" } }), data, { dimension: 4 }).some((p) => p.severity === "error" && /no column “body”/.test(p.message))).toBe(true);
  });
});

describe("the ordinary graph and table a head trains as", () => {
  it("replaces the Text input and the Pretrained model with an Input of the encoder's vector size, and keeps the layers as drawn", () => {
    const ordinary = headGraphToModelGraph(headGraph(), 384);
    expect(ordinary.nodes.map((n) => n.type)).toEqual(["input", "dense", "output"]);
    expect(ordinary.nodes[0]).toMatchObject({ id: HEAD_VECTOR_ID, config: { shape: "384" } });
    expect(ordinary.connections.map((c) => [c.fromNode, c.toNode])).toEqual([[HEAD_VECTOR_ID, "d"], ["d", "o"]]);
    expect(ordinary.nodes.find((n) => n.id === "d")!.config).toMatchObject({ units: 2, activation: "softmax" });
  });

  it("names the vector columns e0, e1…, and avoids the label's own name", () => {
    expect(headVectorColumns(3, "label")).toEqual(["e0", "e1", "e2"]);
    expect(headVectorColumns(2, "e1")).toEqual(["emb_0", "emb_1"]);
  });

  it("makes a table with the real classes and zeros for vectors, one row for each class, so the code and the checks are the run's own", () => {
    const shell = headDatasetShell(reviews(), headGraph(), 4)!;
    expect(shell.headers).toEqual(["e0", "e1", "e2", "e3", "sentiment"]);
    expect(shell.records.map((r) => r.sentiment)).toEqual(["negative", "positive"]);
    expect(shell.records[0]).toMatchObject({ e0: 0, e3: 0 });
    expect(headDatasetShell(reviews(), headGraph({ text: { column: "nope" } }), 4)).toBeNull();
    expect(headDatasetShell(null, headGraph(), 4)).toBeNull();
  });

  it("carries the data's split column, with each of its values for each class", () => {
    const data = reviews(4);
    data.headers = [...data.headers, "split"];
    data.records = data.records.map((r, i) => ({ ...r, split: i % 4 === 0 ? "val" : "train" }));
    const shell = headDatasetShell(data, headGraph(), 4)!;
    expect(shell.headers).toEqual(["e0", "e1", "e2", "e3", "sentiment", "split"]);
    expect(shell.records.map((r) => `${r.sentiment}/${r.split}`).sort()).toEqual(["negative/train", "negative/val", "positive/train", "positive/val"]);
  });

  it("reads the vector's size from a model's config", () => {
    expect(headDimensionFromConfig({ hidden_size: 384 })).toBe(384);
    expect(headDimensionFromConfig({ dim: 768 })).toBe(768);
    expect(headDimensionFromConfig({ n_embd: 1024 })).toBe(1024);
    expect(headDimensionFromConfig({ hidden_size: "384" })).toBeNull();
    expect(headDimensionFromConfig(null)).toBeNull();
  });
});

// ── A run for real ──────────────────────────────────────────────────────────

const SPEC: EncoderSpec = { kind: "text", modelId: "test/fake-encoder", dtype: "q8", pooling: "mean", normalize: true };
const fakeEncoder = (): RuntimeFactory => async () => {
  const runtime: EncoderRuntime = {
    async run(inputs) {
      const data = inputs.flatMap((input) => {
        const text = String(input);
        const sum = [...text].reduce((total, ch) => total + ch.charCodeAt(0), 0);
        const raw = [/love/.test(text) ? 1 : 0, /hate/.test(text) ? 1 : 0, 0, 0].map((v, i) => v + ((sum * (i + 3)) % 17) / 170);
        const length = Math.hypot(...raw);
        return raw.map((v) => v / length);
      });
      return { data, dims: [inputs.length, 4] };
    },
    probe: async () => "probe",
  };
  return runtime;
};

afterEach(() => {
  setEncoderRuntimeFactory(null);
  clearEncoderCaches();
});

describe("embedGraphRows", () => {
  it("makes the table the generated code trains on: the vectors, the class, and the real dataset's name", async () => {
    const embedded = await embedGraphRows({ spec: SPEC, dataset: reviews(), inputColumn: "review", labelColumn: "sentiment", runtimeFactory: fakeEncoder() });
    expect(embedded.encoder).toEqual({ ...SPEC, dimension: 4 });
    expect(embedded.dataset.name).toBe("reviews.csv");
    expect(embedded.dataset.headers).toEqual(["e0", "e1", "e2", "e3", "sentiment"]);
    expect(embedded.rows).toBe(60);
    expect(embedded.dataset.records).toHaveLength(60);
    expect(embedded.dataset.records[0]).toEqual({ e0: expect.any(Number), e1: expect.any(Number), e2: expect.any(Number), e3: expect.any(Number), sentiment: "positive" });
    expect(embedded.rowsPerSecond).toBeGreaterThan(0);
  });

  it("leaves out rows with no text or no class, counts them, and carries a split column through", async () => {
    const data = reviews(5);
    data.headers = [...data.headers, "split"];
    data.records = [...data.records.map((r, i) => ({ ...r, split: i % 5 === 0 ? "val" : "train" })), { review: "", sentiment: "positive", split: "train" }, { review: "a text", sentiment: "", split: "val" }];
    const embedded = await embedGraphRows({ spec: SPEC, dataset: data, inputColumn: "review", labelColumn: "sentiment", runtimeFactory: fakeEncoder() });
    expect(embedded.dropped).toBe(2);
    expect(embedded.rows).toBe(10);
    expect(embedded.dataset.headers.at(-1)).toBe("split");
    expect(new Set(embedded.dataset.records.map((r) => r.split))).toEqual(new Set(["train", "val"]));
  });

  it("refuses more rows than it takes, with the limit said, and an encoder that will not load, with advice", async () => {
    const big: HubData = { name: "big.csv", headers: ["review", "sentiment"], rows: [], records: Array.from({ length: GRAPH_MAX_ROWS + 1 }, () => ({ review: "x", sentiment: "a" })) };
    await expect(embedGraphRows({ spec: SPEC, dataset: big, inputColumn: "review", labelColumn: "sentiment", runtimeFactory: fakeEncoder() })).rejects.toThrow("reads up to 5,000");
    await expect(embedGraphRows({ spec: SPEC, dataset: reviews(), inputColumn: "review", labelColumn: "sentiment", runtimeFactory: async () => { throw new Error("Failed to fetch"); } })).rejects.toThrow("could not be loaded: Failed to fetch");
    await expect(embedGraphRows({ spec: SPEC, dataset: { name: "d", headers: ["review", "sentiment"], rows: [], records: [{ review: "", sentiment: "" }] }, inputColumn: "review", labelColumn: "sentiment", runtimeFactory: fakeEncoder() })).rejects.toThrow("No row of d has both");
  });
});

describe("a head graph, run for real", () => {
  /** Embeds the reviews, generates the code for `graph`, runs it on TensorFlow.js, and returns the model it kept and what Deployment says of two sentences. */
  async function trainAndAsk(graph: ModelGraph) {
    const tf = await import("@tensorflow/tfjs");
    await tf.setBackend("cpu");
    await tf.ready();
    const data = reviews(40);
    const embedded = await embedGraphRows({ spec: SPEC, dataset: data, inputColumn: "review", labelColumn: "sentiment", runtimeFactory: fakeEncoder() });
    const ordinary = headGraphToModelGraph(graph, embedded.encoder.dimension);
    const code = generateTFJSCode(ordinary.nodes, ordinary.connections, { ...embedded.dataset, rows: embedded.dataset.records.map((r) => embedded.dataset.headers.map((h) => r[h])) }, { epochs: 40, batchSize: 16, modelName: "graph-head", encoder: embedded.encoder, earlyStopping: { enabled: false } });

    // What the code is told about the model it makes.
    expect(code).toContain('{"input":"text","output":"classification"}');
    expect(code).toContain(`encoder: ${JSON.stringify(embedded.encoder)}`);
    expect(code).not.toContain("featureNames: featureHeaders");

    const saved: { name: string; modality: unknown; meta: Record<string, unknown>; artifact: ModelArtifactFile }[] = [];
    const dlway = {
      saveModel: async (model: import("@tensorflow/tfjs").LayersModel, name: string, modality: ModelArtifactFile["modality"], meta: Record<string, unknown> = {}) => {
        const artifact = await serializeModelArtifact(model, { modelName: name, kind: "model", modality, classNames: meta.classNames as string[], encoder: meta.encoder as never, featureNames: meta.featureNames as string[] });
        saved.push({ name, modality, meta, artifact });
      },
      saveCheckpoint: async () => undefined,
      loadCheckpoint: async () => null,
      reportMetrics: () => undefined,
    };
    const quiet = { log: () => undefined, warn: () => undefined, error: () => undefined };
    await new Function("require", "dlway", "console", "hubData", "dataHeaders", "dataName", `return (async () => {\n${code}\n})();`)((): typeof tf => tf, dlway, quiet, embedded.dataset.records, embedded.dataset.headers, embedded.dataset.name);

    const final = saved.at(-1)!;
    expect(isValidModelArtifactFile(final.artifact)).toBe(true);
    expect(final.artifact).toMatchObject({ modelName: "graph-head", modality: { input: "text", output: "classification" }, classNames: ["negative", "positive"], encoder: embedded.encoder, inputShape: [4] });
    expect(final.artifact.featureNames).toBeUndefined();

    // Used: the encoder reads the sentence, and the head the kept model answers (what Deployment does for a model like it: see
    // __tests__/deploy/encoded.test.ts for that path through the runtime).
    setEncoderRuntimeFactory(fakeEncoder());
    const model = await deserializeModelArtifact(final.artifact);
    const encoder = await loadEncoder(final.artifact.encoder!);
    const classNames = final.artifact.classNames!;
    const answer = async (text: string) => {
      const vector = await encoder.embed([text]);
      const out = tf.tidy(() => model.predict(tf.tensor2d(vector, [1, final.artifact.encoder!.dimension]))) as ReturnType<typeof tf.tensor>;
      const row = Array.from(await out.data());
      out.dispose();
      return row.length === 1 ? classNames[row[0] >= 0.5 ? 1 : 0] : classNames[row.indexOf(Math.max(...row))];
    };
    return { code, positive: await answer("I love this so much"), negative: await answer("I hate this so much") };
  }

  it("trains the layers on the vectors, keeps a model that names its encoder, and the kept model reads text through it", async () => {
    const { code, positive, negative } = await trainAndAsk(headGraph());
    expect(code).toContain("tf.train.adam(0.02,"); // a head starts at its own rate, not Adam's 0.001
    expect(positive).toBe("positive");
    expect(negative).toBe("negative");
  }, 60000);

  it("does the same drawn the builder's way for two classes: one sigmoid unit and a binary Output", async () => {
    const { positive, negative } = await trainAndAsk(headGraph({ dense: { units: 1, activation: "sigmoid" }, output: { taskType: "binary", lossFn: "binary_crossentropy" } }));
    expect(positive).toBe("positive");
    expect(negative).toBe("negative");
  }, 60000);
});

describe("the graph behind Fine-Tune's head settings", () => {
  it("is the blocks a person would draw: the text, the encoder, the layers and the Output, a linear probe by default", async () => {
    const { headGraphFromSettings } = await import("../../components/studio/builder/hubGraph");
    const graph = headGraphFromSettings({ modelId: "Xenova/all-MiniLM-L6-v2", textColumn: "review", labelColumn: "sentiment", classes: 3 });
    expect(graph.nodes.map((n) => n.type)).toEqual(["hf_text", "hf_pretrained", "dense", "output"]);
    expect(graph.nodes[2].config).toMatchObject({ units: 3, activation: "softmax" });
    expect(graph.nodes[3].config).toMatchObject({ targetColumn: "sentiment", taskType: "classification", lossFn: "categorical_crossentropy" });
    expect(graph.connections.map((c) => [c.fromNode, c.toNode])).toEqual([["hf_text", "hf_model"], ["hf_model", "head_classes"], ["head_classes", "hf_output"]]);
    expect(hubFamily(graph.nodes)).toBe("head");
    expect(errors(graph, reviews())).toEqual([]);
  });

  it("adds a hidden layer, and dropout after it, when asked", async () => {
    const { headGraphFromSettings } = await import("../../components/studio/builder/hubGraph");
    const graph = headGraphFromSettings({ modelId: "x/y", textColumn: "review", labelColumn: "sentiment", classes: 4, hidden: 64, dropout: 0.2 });
    expect(graph.nodes.map((n) => n.type)).toEqual(["hf_text", "hf_pretrained", "dense", "dropout", "dense", "output"]);
    expect(graph.nodes[2].config).toMatchObject({ units: 64, activation: "relu" });
    expect(graph.nodes[3].config).toMatchObject({ p: 0.2 });
    expect(graph.nodes[4].config).toMatchObject({ units: 4, activation: "softmax" });
    expect(graph.connections).toHaveLength(5);
  });

  it("draws two classes the way the builder does: one sigmoid unit and a binary Output", async () => {
    const { headGraphFromSettings } = await import("../../components/studio/builder/hubGraph");
    for (const classes of [1, 2]) {
      const graph = headGraphFromSettings({ modelId: "x/y", textColumn: "review", labelColumn: "sentiment", classes });
      expect(graph.nodes[2].config).toMatchObject({ units: 1, activation: "sigmoid" });
      expect(graph.nodes[3].config).toMatchObject({ taskType: "binary", lossFn: "binary_crossentropy" });
      expect(errors(graph, reviews())).toEqual([]);
    }
  });

  it("is a graph the builder finds nothing wrong with once the data is bound, binary or not", async () => {
    const { headGraphFromSettings } = await import("../../components/studio/builder/hubGraph");
    const data = reviews();
    expect(validateGraph(headGraphFromSettings({ modelId: "x/y", textColumn: "review", labelColumn: "sentiment", classes: 2 }), data, { dimension: 384 })).toEqual([]);
  });
});
