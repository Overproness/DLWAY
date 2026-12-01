// Reading a paper with a model on this machine (lib/research/extraction/local.ts): what it is shown, what it may answer, and that nothing it says is kept unless the line it points at says it.

import { describe, expect, it } from "vitest";
import { experimentsToAsk, stageBatches } from "@/lib/research/extraction/chunks";
import { validateExtractionEvidence, validateReportedEvidence, type SourceChunk } from "@/lib/research/extraction/evidence";
import { isLocalEndpoint, localSchema, numbersIn, readLocalAnswer, candidates, overlooked, renderResults, renderSource, sourceLines, writtenAsScore, type KnownExperiment } from "@/lib/research/extraction/local";
import { extractionSchema, reportedExtractionSchema } from "@/lib/research/schemas";
import type { PaperExtraction, ReportedExtraction } from "@/lib/research/types";

let next = 0;
const block = (text: string, x = 50, y = (next += 12), page = 1): SourceChunk => ({ documentId: "paper", documentHash: "a".repeat(64), page, blockId: `p${page}-b${next++}-${x}`, start: 0, text, method: "text", at: [x, y] });

const TEXT = [
  "Layer hidden is dense with eight units and a bias, receiving input.",
  "Layer activation is ReLU, receiving hidden.",
  "Layer head is dense with three units, receiving activation.",
  "Training uses Adam, learning rate 0.001, batch size 16 and five epochs.",
  "Use a seeded 60/20/20 train/validation/test split.",
  "Target column: label. Class order: 0, 1, 2.",
  "Figure 1. Learning curves: training and validation mean loss versus epoch.",
  "Figure 2. Confusion matrix: raw counts on the test split.",
  "We achieve a test error of 8.81%.",
];
const CHUNKS = TEXT.map((t) => block(t));
// A table row as a PDF gives it: a block for each cell.
const rowY = 400;
CHUNKS.push(block("Maxout [10]", 50, rowY), block("9.38", 200, rowY), block("OurNet", 50, rowY + 12), block("20", 150, rowY + 12), block("6.90", 200, rowY + 12));
const LINES = sourceLines(CHUNKS);
const lineOf = (words: string) => LINES.find((l) => l.text.includes(words))!.n;
const E: KnownExperiment[] = [{ id: "exp1", title: "MLP" }];
const read = (stage: Parameters<typeof readLocalAnswer>[0], answer: unknown, experiments = E) => readLocalAnswer(stage, answer, LINES, experiments);
const extraction = (reading: ReturnType<typeof read>) => {
  const data = extractionSchema.parse(reading.data);
  validateExtractionEvidence(data, CHUNKS);
  return data;
};
const reported = (reading: ReturnType<typeof read>) => {
  const data = reportedExtractionSchema.parse(reading.data);
  validateReportedEvidence(data, CHUNKS);
  return data;
};

describe("what a local model is shown", () => {
  it("is only used for a server on this machine or its network", () => {
    for (const url of ["http://127.0.0.1:11434/v1", "http://localhost:1234/v1", "http://192.168.1.4:8080/v1", "http://[::1]:11434/v1", "http://172.20.0.2/v1"]) expect(isLocalEndpoint("openai-compatible", url), url).toBe(true);
    for (const url of ["https://api.openai.com/v1", "https://api.kimi.ai/v1", "http://172.40.0.1/v1", "not a url", ""]) expect(isLocalEndpoint("openai-compatible", url), url).toBe(false);
    expect(isLocalEndpoint("anthropic", "http://127.0.0.1:1/v1")).toBe(false);
  });

  it("joins the cells of a table row into one numbered line, and nothing else", () => {
    expect(LINES.find((l) => l.text.startsWith("OurNet"))!.text).toBe("OurNet | 20 | 6.90");
    expect(LINES).toHaveLength(TEXT.length + 2);
    expect(sourceLines([block("A long sentence that is plainly not a cell of any table at all", 50, 700), block("and the column beside it, which is a sentence too", 300, 700)])).toHaveLength(2);
    const shown = renderSource(LINES, E);
    expect(shown).toContain("- exp1: MLP");
    expect(shown).toContain(`${lineOf("OurNet")}| OurNet | 20 | 6.90`);
  });

  it("can only name a line that was sent", () => {
    const wanted = JSON.stringify(localSchema("training", E, 42));
    expect(wanted).toContain('"line":{"type":"integer","minimum":1,"maximum":42}');
    expect(wanted).toContain('"enum":["exp1"]');
  });
});

describe("what is kept of its answer", () => {
  it("offers only numbers written as scores of the paper's own, tagged where they stand", () => {
    const found = candidates(LINES);
    expect(found.map((c) => [c.value, c.unit])).toEqual([[8.81, "percent"], [6.9, "percent"]]);
    const shown = renderResults(LINES, E, found);
    expect(shown).toContain("We achieve a test error of 8.81{1}%.");
    expect(shown).toContain("OurNet | 20 | 6.90{2}");
    // A row that cites other work, and a learning rate, are not offered.
    expect(shown).toContain("Maxout [10] | 9.38\n");
    expect(shown).not.toContain("0.001{");
    expect(JSON.stringify(localSchema("results", E, LINES.length, found.map((c) => c.n)))).toContain('"tag":{"type":"integer","enum":[1,2]}');
  });

  it("takes each result's value from its tag, never from the model", () => {
    const data = reported(read("results", { results: [{ experiment: "exp1", tag: 2, metric: "error" }, { experiment: "exp1", tag: 1, metric: "error" }, { experiment: "exp1", tag: 2, metric: "error" }, { experiment: "exp1", tag: 9, metric: "error" }] })) as ReportedExtraction;
    expect(data.results.map((r) => [r.value, r.metric, r.variant, r.evidence.map((e) => e.quote)])).toEqual([
      [8.81, "error", "", ["We achieve a test error of 8.81%."]],
      [6.9, "error", "OurNet 20", ["OurNet", "20", "6.90"]],
    ]);
  });

  it("does not offer axis ticks, headings, changes, settings or sizes as scores", () => {
    const texts = ["0.1 | 0.2 | 0.3 | 0.4", "0.9", "3.2 | Global Average Pooling", "reduces the error by 3.5%", "momentum starts at 0.5 and", "mAP@[.5:.95] is used", "random 20% of the pixels dropped", "Original synthetic paper. CC0 1.0.", "Tesseract version 5.3 was used", "4.2 | CIFAR-10", "in Sec. 3.1 and Table 4.2", "Test set images | 4.2 MBytes", "by 0.998 after each epoch", "Momentum was increased from 0.5 to 0.9", "v | i+1 | = | 0.9v | i", "0.8 | training | error"];
    expect(candidates(sourceLines(texts.map((t, i) => block(t, 50, 2000 + i * 20, 4))))).toEqual([]);
    const kept = candidates(sourceLines([block("we obtain 8.81% error on the test set", 50, 3000, 4), block("0.819 | 0.914", 50, 3020, 4)]));
    expect(kept.map((c) => c.value)).toEqual([8.81, 0.819, 0.914]);
  });

  it("offers only the leading figures of a row that breaks a score down", () => {
    const row = sourceLines([block("baseline | 73.2 | 76.5 | 79.0 | 70.9 | 65.5 | 52.1 | 83.1", 50, 4000, 6)]);
    expect(candidates(row).map((c) => c.value)).toEqual([73.2, 76.5]);
  });

  it("names a table number by its row and its column", () => {
    const at = (text: string, x: number, y: number) => ({ ...block(text, x, y, 5), at: [x, y] as [number, number] });
    const lines = sourceLines([at("Method", 100, 10), at("Fashion", 300, 10), at("MNIST", 400, 10), at("Forest", 100, 30), at("0.816", 300, 30), at("0.912", 400, 30)]);
    const data = reportedExtractionSchema.parse(readLocalAnswer("results", { results: [{ experiment: "exp1", tag: 2, metric: "accuracy" }] }, lines, E).data);
    expect([data.results[0].variant, data.results[0].conditions, data.results[0].value]).toEqual(["Forest", "column: MNIST", 0.912]);
  });

  it("asks again about a sentence of its own result that was not chosen, and keeps a size only from text about that dataset", () => {
    const lines = sourceLines([block("On CIFAR-10 we obtain an error of 15.6% with dropout.", 50, 5000, 7), block("Method", 50, 5020, 7), block("16.6", 200, 5020, 7)]);
    const found = candidates(lines);
    expect(overlooked(lines, found, new Set())).toEqual([1]);
    expect(overlooked(lines, found, new Set([1]))).toEqual([]);
    const colour = sourceLines([block("CIFAR-10 has 32x32 colour images.", 50, 6000, 8)]);
    const read_ = (title: string) => extractionSchema.parse(readLocalAnswer("data", { experiments: [{ id: "exp1", imageSize: { height: 32, width: 32, channels: 3, line: 1 } }] }, colour, [{ id: "exp1", title }]).data);
    expect(read_("CNN on CIFAR-10").experiments[0]?.inputShape).toEqual([3, 32, 32]);
    expect(read_("CNN on ImageNet").experiments).toEqual([]);
  });

  it("keeps a split fraction only when the paper writes it, not when the model worked it out", () => {
    const lines = sourceLines([
      "We use 60,000 images for training and 10,000 for testing, with a top-10 error.",
      "Use a seeded 60/20/20 train/validation/test split.",
      "We hold out 15% of the rows for validation.",
    ].map((t) => block(t)));
    const kept = (name: string, value: number, line: number) => extractionSchema.parse(readLocalAnswer("data", { experiments: [{ id: "exp1", [name]: { value, line } }] }, lines, E).data).facts.map((f) => JSON.parse(f.valueJson));
    expect(kept("testFraction", 0.1, 1)).toEqual([]);
    expect(kept("testFraction", 0.2, 2)).toEqual([0.2]);
    expect(kept("validationFraction", 0.15, 3)).toEqual([0.15]);
  });

  it("leaves out a target column of pictures, another experiment's dataset, and a final rate taken for a step", () => {
    const lines = sourceLines([
      "For the class labels, we use the silhouette code of the product.",
      "C. ImageNet Localization",
      "The learning rate is lowered by a scale of 10, so that the final learning rate is one percent of the first.",
      "Target column: price.",
    ].map((t) => block(t)));
    const experiments = [{ id: "exp1", title: "ResNet on CIFAR-10" }];
    const data = (item: object) => extractionSchema.parse(readLocalAnswer("data", { experiments: [{ id: "exp1", ...item }] }, lines, experiments).data);
    expect(data({ label: { value: "silhouette code", line: 1 } }).facts).toEqual([]);
    expect(data({ label: { value: "price", line: 4 } }).facts.map((f) => f.valueJson)).toEqual(['"price"']);
    const named = data({ datasetName: { value: "ImageNet Localization", line: 2 } });
    expect(named.experiments).toEqual([]);
    expect(named.diagnostics[0]).toMatch(/another dataset than the experiment/);
    const training = (value: number) => extractionSchema.parse(readLocalAnswer("training", { experiments: [{ id: "exp1", scheduleGamma: { value, line: 3 } }] }, lines, experiments).data);
    expect(training(0.01).facts).toEqual([]);
    expect(training(10).facts.map((f) => f.valueJson)).toEqual(["0.1"]);
  });

  it("files a result under the experiment whose dataset the table's caption or sentence names", () => {
    const at = (text: string, x: number, y: number) => ({ ...block(text, x, y, 9), at: [x, y] as [number, number] });
    const lines = sourceLines([
      at("Table 2: Test error rates for CIFAR-100 of various methods.", 100, 10), at("OurNet", 100, 30), at("35.68%", 300, 30),
      at("We obtain a test error of 2.35%", 100, 60), at("on SVHN.", 100, 72), at("Only the top 10% of activations are shown.", 100, 90),
    ]);
    const experiments = [{ id: "exp1", title: "OurNet on CIFAR-10" }, { id: "exp2", title: "OurNet on CIFAR-100" }, { id: "exp3", title: "OurNet on SVHN" }];
    expect(candidates(lines).map((c) => c.value)).toEqual([35.68, 2.35]);
    const data = reportedExtractionSchema.parse(readLocalAnswer("results", { results: [{ experiment: "exp1", tag: 1, metric: "error" }, { experiment: "exp1", tag: 2, metric: "error" }] }, lines, experiments).data);
    expect(data.results.map((r) => [r.value, r.experimentId])).toEqual([[35.68, "exp2"], [2.35, "exp3"]]);
  });

  it("reads a number's dataset from its own sentence, and does not split a section number", () => {
    const lines = sourceLines([
      "CIFAR-10 is a benchmark of small colour pictures.",
      "Using dropout gives an error rate of 15.6%. ImageNet is a far larger set.",
      "As argued in the motivation (Sec.3.1) the functions might be closer to zero.",
    ].map((t) => block(t)));
    const experiments = [{ id: "exp1", title: "Net on CIFAR-10" }, { id: "exp2", title: "Net on ImageNet" }];
    expect(candidates(lines).map((c) => c.value)).toEqual([15.6]);
    const data = reportedExtractionSchema.parse(readLocalAnswer("results", { results: [{ experiment: "exp2", tag: 1, metric: "error" }] }, lines, experiments).data);
    expect(data.results.map((r) => r.experimentId)).toEqual(["exp1"]);
  });

  it("files a table value by the dataset its column is headed with, and leaves out one that no experiment covers", () => {
    const at = (text: string, x: number, y: number) => ({ ...block(text, x, y, 9), at: [x, y] as [number, number] });
    const lines = sourceLines([
      at("Table 3: Benchmark on Fashion (this work) and MNIST.", 100, 10),
      at("Classifier", 100, 30), at("Fashion", 300, 30), at("MNIST", 360, 30),
      at("OurTree", 100, 42), at("0.798", 300, 42), at("0.873", 360, 42),
    ]);
    const answer = { results: [{ experiment: "exp1", tag: 1, metric: "accuracy" }, { experiment: "exp1", tag: 2, metric: "accuracy" }] };
    const read_ = (experiments: KnownExperiment[]) => reportedExtractionSchema.parse(readLocalAnswer("results", answer, lines, experiments).data);
    const both = read_([{ id: "exp1", title: "Tree on Fashion" }, { id: "exp2", title: "Tree on MNIST" }]);
    expect(both.results.map((r) => [r.value, r.experimentId])).toEqual([[0.798, "exp1"], [0.873, "exp2"]]);
    // Far down a long table the heading is still the column's.
    const long = sourceLines([
      at("Classifier", 100, 30), at("Fashion", 300, 30), at("MNIST", 360, 30),
      ...Array.from({ length: 60 }, (_, i) => [at(`row${i}`, 100, 42 + i * 12), at("0.501", 300, 42 + i * 12), at("0.702", 360, 42 + i * 12)]).flat(),
    ]);
    const last = candidates(long).slice(-2).map((c) => c.n);
    const far = reportedExtractionSchema.parse(readLocalAnswer("results", { results: last.map((tag) => ({ experiment: "exp1", tag, metric: "accuracy" })) }, long, [{ id: "exp1", title: "Tree on Fashion" }, { id: "exp2", title: "Tree on MNIST" }]).data);
    expect(far.results.map((r) => r.experimentId)).toEqual(["exp1", "exp2"]);
    const one = read_([{ id: "exp1", title: "Tree on Fashion-MNIST" }]);
    expect(one.results.map((r) => r.value)).toEqual([0.798]);
    expect(one.diagnostics[0]).toMatch(/1 number of the "MNIST" column: no experiment listed is on that dataset/);
  });

  it("reads a spread written after a score", () => {
    const [first] = candidates(sourceLines([block("ResNet 110 reaches 6.61±0.16 error", 50, 950, 3)]));
    expect([first.value, first.spread]).toEqual([6.61, 0.16]);
  });

  it("builds the network from layers its lines describe, with only the sizes they state", () => {
    const layer = (kind: string, line: number, extra: object = {}) => ({ kind, units: null, filters: null, kernel: null, stride: null, padding: null, rate: null, line, ...extra });
    const reading = read("architecture", { experiments: [{ id: "exp1", input: { features: 4, channels: null, height: null, width: null, line: 1 }, layers: [layer("dense", 1, { units: 8 }), layer("relu", 2), layer("dense", 3, { units: 30 }), layer("softmax", 4)] }] });
    const [exp] = (extraction(reading) as PaperExtraction).experiments;
    expect(exp.operations.map((o) => [o.id, o.kind, o.inputs, o.params])).toEqual([
      ["op1", "dense", ["input"], [{ name: "units", valueJson: "8" }]],
      ["op2", "relu", ["op1"], []],
      ["op3", "dense", ["op2"], []],
    ]);
    expect([exp.outputId, exp.output]).toEqual(["op3", "logits"]);
    expect(reading.left.join(" ")).toMatch(/softmax layer.*does not mention/);
    expect(reading.left.join(" ")).toMatch(/units = 30.*does not hold/);
  });

  it("reads settings written in words and percentages, and drops what a line does not say", () => {
    const claim = (value: unknown, line: number) => ({ value, line });
    const training = extraction(read("training", { experiments: [{ id: "exp1", optimizer: claim("adam", 4), learningRate: claim(0.001, 4), batchSize: claim(16, 4), epochs: claim(5, 4), momentum: claim(0.9, 4), weightDecay: null }] })) as PaperExtraction;
    expect(training.facts.map((f) => [f.path, f.valueJson])).toEqual([["optimizer", '"adam"'], ["learningRate", "0.001"], ["batchSize", "16"], ["epochs", "5"]]);
    const data = extraction(read("data", { experiments: [{ id: "exp1", validationFraction: claim(0.2, 5), label: claim("label", 6), classOrder: claim([", 0, 1, 2"], 6), datasetName: claim("ImageNet", 6), protocolLine: 5, preprocessingLine: null }] })) as PaperExtraction;
    expect(data.facts.map((f) => [f.path, f.valueJson])).toEqual([["validationFraction", "0.2"], ["label", '"label"'], ["classOrder", '["0","1","2"]']]);
    expect(data.experiments[0].protocol).toBe(TEXT[4]);
    expect(data.experiments[0].datasetName).toBe("");
  });

  it("takes every figure from its caption, with or without the model's help", () => {
    const data = extraction(read("figures", { figures: [{ experiment: "exp1", line: lineOf("Figure 2"), kind: "confusion_matrix", metric: "accuracy", split: "test" }] })) as PaperExtraction;
    expect(data.figures.map((f) => [f.label, f.kind, f.supported])).toEqual([["Figure 1", "unknown", false], ["Figure 2", "confusion_matrix", true]]);
  });

  it("gives each new experiment its own id", () => {
    const data = extraction(read("inventory", { experiments: [{ title: "MLP", task: "tabular_classification", line: 1 }, { title: "CNN", task: "image_classification", line: 1 }] })) as PaperExtraction;
    expect(data.experiments.map((e) => [e.id, e.title])).toEqual([["exp2", "CNN"]]);
  });

  it("tells a score from a name, a count or a size", () => {
    for (const [text, value] of [["ResNet | 20 | 0.27M | 8.75", 8.75], ["NIN + Dropout | 35.68%", 35.68], ["reduced to about 110 errors", 110], ["errors to 92 errors", 92], ["with accuracy of 88", 88], ["an error rate of 15.6%.", 15.6]] as const) expect(writtenAsScore(text, value), text).toBe(true);
    for (const [text, value] of [["We evaluate 18-layer and 34-layer nets", 34], ["ResNet-50 has fewer", 50], ["has 11.3 billion FLOPs", 11.3], ["ten 224 × 224 patches", 10], ["ten 224 × 224 patches", 224], ["ResNet | 20 | 0.27M | 8.75", 20], ["as shown in [12]", 12], ["trained for 600 epochs", 600]] as const) expect(writtenAsScore(text, value), `${text} · ${value}`).toBe(false);
  });

  it("lists one experiment for each dataset", () => {
    const listed = extraction(read("inventory", { experiments: [{ title: "ResNet on CIFAR-10", task: "image_classification", line: 1 }, { title: "ResNet-56 on CIFAR 10", task: "image_classification", line: 1 }, { title: "56-layer", task: "image_classification", line: 1 }, { title: "ResNet on ImageNet", task: "image_classification", line: 1 }] }, [])) as PaperExtraction;
    expect(listed.experiments.map((e) => e.title)).toEqual(["ResNet on CIFAR-10", "ResNet on ImageNet"]);
  });

  it("takes a picture size from the data's description, with the colour said beside it", () => {
    const lines = sourceLines([block("The dataset has 32x32 colour images in ten classes.", 50, 900, 2)]);
    const data = extractionSchema.parse(readLocalAnswer("data", { experiments: [{ id: "exp1", imageSize: { height: 32, width: 32, channels: 3, line: 1 } }] }, lines, E).data);
    expect([data.experiments[0].inputShape, data.experiments[0].layout]).toEqual([[3, 32, 32], "NCHW"]);
  });

  it("reads numbers however a paper writes them", () => {
    expect(numbersIn("five epochs of 50k images, rate 10^-4, 1,000 units, 0.5×10−3")).toEqual(expect.arrayContaining([5, 50000, 0.0001, 1000, 0.0005]));
    expect(numbersIn("ResNet-110")).toContain(110);
  });
});

describe("how it is asked", () => {
  it("reads the pages about layers first, and does not ask again for a network already read", () => {
    const chunks = [block(`We train a network on pictures. ${"and so on. ".repeat(950)}`, 50, 10, 1), block("A convolution layer, then a pooling layer and a softmax layer.", 50, 10, 2)];
    expect(stageBatches(chunks, "architecture", true).map((batch) => batch[0].page)).toEqual([2, 1]);
    expect(stageBatches(chunks, "architecture", false)[0][0].page).toBe(1);
    const record = (stage: string, experiments: { id: string; title: string; operations: unknown[]; inputShape?: number[] }[]) => ({ stage, data: { experiments } });
    const records = [record("inventory", [{ id: "exp1", title: "A", operations: [] }, { id: "exp2", title: "B", operations: [] }]), record("architecture", [{ id: "exp1", title: "", operations: [{}, {}], inputShape: [4] }, { id: "exp2", title: "", operations: [{}, {}], inputShape: [] }])];
    expect(experimentsToAsk(records, "architecture", true).map((e) => e.id)).toEqual(["exp2"]);
    expect(experimentsToAsk(records, "architecture", false).map((e) => e.id)).toEqual(["exp1", "exp2"]);
    expect(experimentsToAsk(records, "training", true).map((e) => e.id)).toEqual(["exp1", "exp2"]);
  });
});
