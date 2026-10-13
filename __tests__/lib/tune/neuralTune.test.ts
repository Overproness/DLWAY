import { describe, it, expect } from "vitest";
import { churnRows, type Row } from "../../helpers/classicalHarness";
import { applyNeuralParams, checkNeuralTune, evaluateNeuralTrial, neuralSpace, nodeKey, runNeuralTune, splitParams, type NeuralGraph, type NeuralTrialSetup } from "../../../lib/ml/tune/neural";
import { prepareTrialData } from "../../../lib/ml/tune/data";
import { defaultMetric, metricInfo, metricsFor } from "../../../lib/ml/tune/metrics";
import type { TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";

const graph = (): NeuralGraph => ({
  nodes: [
    { id: "in", type: "input", x: 0, y: 0, config: { shape: "3" } },
    { id: "d1", type: "dense", x: 0, y: 0, config: { units: 16, activation: "relu" } },
    { id: "dr", type: "dropout", x: 0, y: 0, config: { p: 0.2 } },
    { id: "d2", type: "dense", x: 0, y: 0, config: { units: 2, activation: "softmax" } },
    { id: "out", type: "output", x: 0, y: 0, config: { targetColumn: "Churn", taskType: "classification" } },
    { id: "opt", type: "adam", x: 0, y: 0, config: { lr: 0.01 } },
  ],
  connections: [
    { id: "c1", fromNode: "in", fromPort: 0, toNode: "d1", toPort: 0 },
    { id: "c2", fromNode: "d1", fromPort: 0, toNode: "dr", toPort: 0 },
    { id: "c3", fromNode: "dr", fromPort: 0, toNode: "d2", toPort: 0 },
    { id: "c4", fromNode: "d2", fromPort: 0, toNode: "out", toPort: 0 },
  ],
  training: { epochs: 7, batchSize: 64 },
});

const data = churnRows(160).map((r) => ({ tenure: r.tenure, charges: r.charges, calls: r.calls, Churn: r.Churn, split: r.split })) as Row[];
const trialData = () => prepareTrialData({ records: data, headers: Object.keys(data[0]), target: "Churn", regression: false, seed: 1, plan: { kind: "validation" } });

/** A stand-in for the TF.js worker. It reads the settings out of the code the generator wrote (the hidden layer's units, the optimizer's learning rate,
 *  the dropout rate, the epochs) and reports a validation loss per epoch that is lowest at 64 units, learning rate 0.01 and dropout 0.2. */
function fakeWorker(record: { codes: string[]; payloads: unknown[]; terminated: number }, delayMs = 0): () => TfjsWorkerLike {
  return () => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const w = {
      onmessage: null as ((e: { data: unknown }) => void) | null,
      onerror: null,
      postMessage(message: unknown) {
        const m = message as { id: string; code: string; payload: unknown };
        record.codes.push(m.code);
        record.payloads.push(m.payload);
        const units = Number(/dense\(\{ units: (\d+), activation: 'relu'/.exec(m.code)?.[1] ?? 16);
        const lr = Number(/tf\.train\.adam\(([\d.e-]+)/.exec(m.code)?.[1] ?? 0.01);
        const rate = Number(/dropout\(\{ rate: ([\d.]+)/.exec(m.code)?.[1] ?? 0.2);
        const epochs = Number(/const TOTAL_EPOCHS = (\d+)/.exec(m.code)?.[1] ?? 5);
        const floor = 0.3 + Math.abs(Math.log2(units / 64)) * 0.05 + Math.abs(Math.log10(lr / 0.01)) * 0.1 + Math.abs(rate - 0.2);
        const send = (data: unknown) => w.onmessage?.({ data: { id: m.id, ...(data as object) } });
        for (let e = 1; e <= epochs; e++) {
          const emit = () => send({ type: "metrics", metrics: { kind: "epoch", epoch: e, totalEpochs: epochs, loss: floor + 1 / e, valLoss: floor + 1.5 / e, valAccuracy: 1 - floor / 2 } });
          if (delayMs === 0) queueMicrotask(emit);
          else timers.push(setTimeout(emit, e * delayMs));
        }
        // Like the generated code, a training that is given test rows evaluates them once at the end and reports it.
        const testRows = ((m.payload as { hubData?: { split?: string }[] } | undefined)?.hubData ?? []).filter((r) => r.split === "test").length;
        if (testRows > 0) {
          const emitTest = () => send({ type: "metrics", metrics: { kind: "test", rows: testRows, loss: floor + 0.5, accuracy: 1 - floor / 2 - 0.05 } });
          if (delayMs === 0) queueMicrotask(emitTest);
          else timers.push(setTimeout(emitTest, (epochs + 0.5) * delayMs));
        }
        const done = () => send({ type: "done" });
        if (delayMs === 0) queueMicrotask(done);
        else timers.push(setTimeout(done, (epochs + 1) * delayMs));
      },
      terminate() {
        record.terminated++;
        timers.forEach(clearTimeout);
      },
    };
    queueMicrotask(() => w.onmessage?.({ data: { type: "ready" } }));
    return w as never;
  };
}

describe("a neural network's settings", () => {
  it("offers the learning rate, batch size, epochs, each hidden layer's units and each dropout's rate, but not the output layer", () => {
    const space = neuralSpace(graph());
    expect(space.params.map((p) => p.name)).toEqual([nodeKey("opt", "lr"), "training.batchSize", "training.epochs", nodeKey("d1", "units"), nodeKey("dr", "p")]);
    expect(space.params.find((p) => p.name === nodeKey("d1", "units"))).toMatchObject({ kind: "int", log: true });
    expect(space.params.map((p) => p.name)).not.toContain(nodeKey("d2", "units"));
  });

  it("splits a trial's settings into node configuration and training settings, and applies them to a copy", () => {
    const params = { [nodeKey("opt", "lr")]: 0.003, [nodeKey("d1", "units")]: 48, "training.epochs": 9, "training.batchSize": 128 };
    expect(splitParams(params)).toEqual({ nodes: { opt: { lr: 0.003 }, d1: { units: 48 } }, training: { epochs: 9, batchSize: 128 } });
    const g = graph();
    const applied = applyNeuralParams(g, params);
    expect(applied.nodes.find((n) => n.id === "d1")!.config).toMatchObject({ units: 48, activation: "relu" });
    expect(applied.nodes.find((n) => n.id === "opt")!.config.lr).toBe(0.003);
    expect(applied.training).toMatchObject({ epochs: 9, batchSize: 128 });
    // The graph it was made from is not changed.
    expect(g.nodes.find((n) => n.id === "d1")!.config.units).toBe(16);
    expect(g.training.epochs).toBe(7);
  });

  it("checks that the graph can be trained", async () => {
    expect((await checkNeuralTune(graph())).ok).toBe(true);
    const empty = await checkNeuralTune({ nodes: [], connections: [], training: {} });
    expect(empty).toMatchObject({ ok: false });
    const noOutput = graph();
    noOutput.nodes = noOutput.nodes.filter((n) => n.id !== "out");
    expect((await checkNeuralTune(noOutput)).ok).toBe(false);
  });

  it("offers the validation loss for any target and accuracy for classes only", () => {
    expect(metricsFor("classification", "neural").map((m) => m.id)).toEqual(["val_loss", "val_accuracy"]);
    expect(metricsFor("regression", "neural").map((m) => m.id)).toEqual(["val_loss"]);
    expect(defaultMetric("classification", 2, "neural")).toBe("val_loss");
    expect(metricInfo("val_loss").direction).toBe("minimize");
  });
});

describe("a neural trial", () => {
  const setupFor = (record: Parameters<typeof fakeWorker>[0], metric: "val_loss" | "val_accuracy" = "val_loss", delayMs = 0): NeuralTrialSetup => ({
    graph: graph(),
    data: trialData(),
    metric,
    name: "churn",
    workerFactory: fakeWorker(record, delayMs),
  });
  const context = (over: Partial<{ report: (step: number, value: number) => boolean; signal: AbortSignal }> = {}) => ({ number: 0, signal: new AbortController().signal, report: () => false, ...over });

  it("trains the graph with the settings, on rows that include no test rows, and scores the last epoch's validation loss", async () => {
    const record = { codes: [] as string[], payloads: [] as unknown[], terminated: 0 };
    const setup = setupFor(record);
    const value = await evaluateNeuralTrial(setup, { [nodeKey("d1", "units")]: 64, [nodeKey("opt", "lr")]: 0.01, "training.epochs": 5 }, context());
    expect(record.codes).toHaveLength(1);
    expect(record.codes[0]).toContain("units: 64");
    expect(record.codes[0]).toContain("const TOTAL_EPOCHS = 5");
    expect(value).toBeCloseTo(0.3 + 1.5 / 5, 6);
    // The worker is given the train and validation rows only.
    const rows = (record.payloads[0] as { hubData: Row[] }).hubData;
    expect(rows.every((r) => r.split === "train" || r.split === "val")).toBe(true);
    expect(rows.length).toBe(data.filter((r) => r.split !== "test").length);
  });

  it("scores validation accuracy when asked", async () => {
    const record = { codes: [] as string[], payloads: [] as unknown[], terminated: 0 };
    const value = await evaluateNeuralTrial(setupFor(record, "val_accuracy"), { [nodeKey("d1", "units")]: 64, [nodeKey("opt", "lr")]: 0.01 }, context());
    expect(value).toBeCloseTo(1 - 0.3 / 2, 6);
  });

  it("stops a trial the pruner says is behind, keeps its last score, and ends the worker", async () => {
    const record = { codes: [] as string[], payloads: [] as unknown[], terminated: 0 };
    const seen: number[] = [];
    const outcome = await evaluateNeuralTrial(setupFor(record, "val_loss", 5), { "training.epochs": 7 }, context({ report: (step, value) => (seen.push(step), step >= 2 && value > 0) }));
    expect(outcome).toMatchObject({ pruned: true });
    expect((outcome as { value: number }).value).toBeGreaterThan(0);
    expect(seen).toEqual([0, 1, 2]);
    expect(record.terminated).toBeGreaterThan(0);
  });

  it("fails with a message when the training reports no validation score", async () => {
    const record = { codes: [] as string[], payloads: [] as unknown[], terminated: 0 };
    const setup = setupFor(record);
    setup.workerFactory = () => {
      const w = {
        onmessage: null as ((e: { data: unknown }) => void) | null,
        onerror: null,
        postMessage(m: unknown) {
          const id = (m as { id: string }).id;
          queueMicrotask(() => w.onmessage?.({ data: { id, type: "done" } }));
        },
        terminate() {},
      };
      queueMicrotask(() => w.onmessage?.({ data: { type: "ready" } }));
      return w as never;
    };
    await expect(evaluateNeuralTrial(setup, {}, context())).rejects.toThrow(/did not report a validation/);
  });

  it("says why when the data cannot train the graph", async () => {
    const record = { codes: [] as string[], payloads: [] as unknown[], terminated: 0 };
    const setup = setupFor(record);
    setup.graph = { ...graph(), nodes: graph().nodes.map((n) => (n.id === "d2" ? { ...n, config: { units: 5, activation: "softmax" } } : n)) };
    await expect(evaluateNeuralTrial(setup, {}, context())).rejects.toThrow(/last Dense layer has 5 units/);
  });
});

describe("a search over a neural network", () => {
  it("finds the settings the stand-in network likes, from several trials, with trials running one at a time", async () => {
    const record = { codes: [] as string[], payloads: [] as unknown[], terminated: 0 };
    const study = await runNeuralTune({
      projectId: "p",
      graph: graph(),
      target: "Churn",
      regression: false,
      dataset: { name: "churn", headers: Object.keys(data[0]), records: data },
      method: "tpe",
      metric: "val_loss",
      maxTrials: 30,
      seed: 4,
      prune: false,
      keep: false,
      workerFactory: fakeWorker(record),
    });
    expect(study.status).toBe("done");
    expect(study.engine).toBe("neural");
    expect(study.direction).toBe("minimize");
    expect(study.trials).toHaveLength(30);
    // Two more trainings than trials: the network as it is now, scored first as the number to beat, and the best settings trained once more to be scored on the test rows.
    expect(record.codes).toHaveLength(32);
    expect(study.baseline?.value).toBeCloseTo(0.3 + Math.abs(Math.log2(16 / 64)) * 0.05 + 1.5 / 7, 6);
    expect(study.baseline?.params).toMatchObject({ [nodeKey("d1", "units")]: 16, [nodeKey("opt", "lr")]: 0.01, "training.epochs": 7, "training.batchSize": 64 });
    // Lowest possible loss for the stand-in is 0.3 + 1.5 / epochs; the best trial should be close to the optimum region.
    const best = study.best!;
    expect(best.value).toBeLessThan(0.7);
    expect(Number(best.params[nodeKey("opt", "lr")])).toBeGreaterThan(0.001);
    expect(Number(best.params[nodeKey("opt", "lr")])).toBeLessThan(0.1);
  }, 60_000);

  it("scores the best settings once on the test rows, with the number that was searched, after the trials", async () => {
    const record = { codes: [] as string[], payloads: [] as unknown[], terminated: 0 };
    const common = { projectId: "p", graph: graph(), target: "Churn", regression: false, dataset: { name: "churn", headers: Object.keys(data[0]), records: data }, method: "random" as const, maxTrials: 6, seed: 3, prune: false, keep: false };
    const study = await runNeuralTune({ ...common, metric: "val_loss", workerFactory: fakeWorker(record) });
    const testRows = data.filter((r) => r.split === "test").length;
    expect(testRows).toBeGreaterThan(0);
    // The network as it is now, six trials, then ONE more training with the best settings that is given the test rows.
    expect(record.codes).toHaveLength(8);
    const given = record.payloads.map((p) => (p as { hubData: { split: string }[] }).hubData.filter((r) => r.split === "test").length);
    expect(given.slice(0, 7)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(given[7]).toBe(testRows);
    expect(study.testScore).toMatchObject({ rows: testRows, params: study.best!.params });
    // The stand-in's test loss is its validation floor + 0.5; the best trial's validation loss was floor + 1.5 / epochs.
    const epochs = Number(study.best!.params["training.epochs"]);
    expect(study.testScore!.value).toBeCloseTo(study.best!.value - 1.5 / epochs + 0.5, 6);
    expect(study.testNote).toBeUndefined();

    const accuracy = await runNeuralTune({ ...common, metric: "val_accuracy", workerFactory: fakeWorker({ codes: [], payloads: [], terminated: 0 }) });
    expect(accuracy.testScore!.value).toBeCloseTo(accuracy.best!.value - 0.05, 6);
  }, 60_000);

  it("says why there is no test score when the data has no test rows", async () => {
    const noTest = data.map((r) => (r.split === "test" ? { ...r, split: "val" } : r));
    const study = await runNeuralTune({
      projectId: "p", graph: graph(), target: "Churn", regression: false, dataset: { name: "churn", headers: Object.keys(noTest[0]), records: noTest }, method: "random", metric: "val_loss", maxTrials: 3, seed: 1, prune: false, keep: false,
      workerFactory: fakeWorker({ codes: [], payloads: [], terminated: 0 }),
    });
    expect(study.testScore).toBeUndefined();
    expect(study.testNote).toMatch(/no test rows/);
  }, 60_000);

  it("prunes the trials that lag behind the finished ones", async () => {
    const record = { codes: [] as string[], payloads: [] as unknown[], terminated: 0 };
    const study = await runNeuralTune({
      projectId: "p",
      graph: graph(),
      target: "Churn",
      regression: false,
      dataset: { name: "churn", headers: Object.keys(data[0]), records: data },
      method: "random",
      metric: "val_loss",
      maxTrials: 24,
      seed: 2,
      keep: false,
      workerFactory: fakeWorker(record, 1),
    });
    expect(study.trials).toHaveLength(24);
    expect(study.trials.some((t) => t.state === "pruned")).toBe(true);
    expect(study.best!.value).toBe(Math.min(...study.trials.filter((t) => t.state === "complete").map((t) => t.value as number)));
    expect(record.terminated).toBeGreaterThan(0);
  }, 60_000);

  it("refuses a graph that cannot be trained, with the reason", async () => {
    const bad = graph();
    bad.nodes = bad.nodes.filter((n) => n.id !== "out");
    await expect(
      runNeuralTune({ projectId: "p", graph: bad, target: "Churn", regression: false, dataset: { name: "churn", headers: Object.keys(data[0]), records: data }, method: "random", metric: "val_loss", maxTrials: 3, seed: 1, keep: false }),
    ).rejects.toThrow();
  });
});
