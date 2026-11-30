// Editable variants (M9, §4.6): the network goes to the Model Builder's layers and back without changing, a change makes a new experiment that says what changed, a layer
// Research cannot build is named, and the comparison treats a variant as another model beside the paper and our reproduction.

import { describe, expect, it } from "vitest";
import { fixtureSpec } from "./fixtures";
import { addVariant, architectureFromDesign, describeChange, designFromExperiment } from "@/lib/research/variants";
import { compileProject } from "@/lib/research/generation/compile";
import { inferShapes } from "@/lib/research/generation/shapeInference";
import { configuredArchitecture, resolveConfig } from "@/lib/research/config/resolve";
import { paperRows, sameExperimentRevisions } from "@/lib/research/paper/compare";
import { specSchema } from "@/lib/research/schemas";
import type { PaperFacts, ResearchRun, ResearchSpec } from "@/lib/research/types";

const shapes = (spec: ResearchSpec, id: string, target: "pytorch" | "tfjs") => {
  const experiment = spec.experiments.find((e) => e.id === id)!;
  return inferShapes(configuredArchitecture(experiment, resolveConfig(experiment, target).config), target).operations.map((o) => `${o.operation.kind}:${o.shape.join("x")}`);
};

describe("a design from an experiment and back", () => {
  it.each(["pytorch", "tfjs"] as const)("is the same network (%s), pictures drawn channels-last", async (target) => {
    const spec = fixtureSpec("residual", target);
    const { graph } = designFromExperiment(spec.experiments[0], target);
    expect(graph.nodes.find((n) => n.type === "input")!.config.shape).toBe("8,8,1");
    expect(graph.nodes.some((n) => n.type === "output")).toBe(true);
    const back = architectureFromDesign(spec.experiments[0], graph, target);
    expect(back.issues).toEqual([]);
    expect(back.architecture!.inputShape).toEqual(spec.experiments[0].architecture.inputShape);
    const made = addVariant(spec, "experiment", back.architecture!, target);
    expect(shapes(made.spec, made.experiment.id, target)).toEqual(shapes(spec, "experiment", target));
    expect(describeChange(configuredArchitecture(spec.experiments[0], resolveConfig(spec.experiments[0], target).config), back.architecture!)).toBe("no change to the layers");
  });

  it("makes a new experiment of an added dropout, which compiles, and leaves the paper's as it was", async () => {
    const spec = fixtureSpec("cnn", "pytorch");
    const before = JSON.stringify(spec.experiments[0]);
    const { graph } = designFromExperiment(spec.experiments[0], "pytorch");
    // Dropout between the flatten and the dense head.
    const link = graph.connections.find((c) => c.toNode === "head")!;
    graph.nodes.push({ id: "node-7", type: "dropout", x: 0, y: 0, config: { p: 0.3 } });
    graph.connections = graph.connections.filter((c) => c !== link).concat({ id: "a", fromNode: link.fromNode, fromPort: 0, toNode: "node-7", toPort: 0 }, { id: "b", fromNode: "node-7", fromPort: 0, toNode: "head", toPort: 0 });
    const back = architectureFromDesign(spec.experiments[0], graph, "pytorch");
    const made = addVariant(spec, "experiment", back.architecture!, "pytorch");
    expect(made.experiment).toMatchObject({ id: "experiment_v1", variantOf: "experiment", title: "Variant: + dropout 0.3" });
    expect(JSON.stringify(spec.experiments[0])).toBe(before);
    const accepted = specSchema.parse(made.spec);
    const generation = await compileProject(accepted, "experiment_v1", "pytorch");
    expect(generation.files["src/model.py"]).toContain("nn.Dropout");
    expect(JSON.parse(generation.files["configs/effective.json"]).values["model.node_7.rate"]).toBe(0.3);
  });

  it("names a layer Research cannot build, and turns a dense layer's activation into its own step", () => {
    const spec = fixtureSpec("mlp", "tfjs");
    const { graph } = designFromExperiment(spec.experiments[0], "tfjs");
    graph.nodes.find((n) => n.id === "hidden")!.config.activation = "tanh";
    const back = architectureFromDesign(spec.experiments[0], graph, "tfjs");
    expect(back.architecture!.operations.map((o) => o.kind)).toEqual(["dense", "tanh", "relu", "dense"]);
    graph.nodes.find((n) => n.id === "activation")!.type = "gelu";
    expect(architectureFromDesign(spec.experiments[0], graph, "tfjs").issues[0]).toContain("gelu");
  });
});

describe("a variant in the comparison", () => {
  it("is another model: no difference with the paper, one with our reproduction; runs survive revisions that did not touch them", async () => {
    const spec = fixtureSpec("mlp", "tfjs");
    const { graph } = designFromExperiment(spec.experiments[0], "tfjs");
    graph.nodes.find((n) => n.id === "hidden")!.config.units = 16;
    const back = architectureFromDesign(spec.experiments[0], graph, "tfjs");
    const made = addVariant(spec, "experiment", back.architecture!, "tfjs");
    expect(made.experiment.title).toContain("hidden units 8 → 16");
    const next: ResearchSpec = { ...made.spec, hash: "b".repeat(64), revision: 2 };
    const same = await sameExperimentRevisions(next, [spec, next]);
    expect(same.experiment.has(spec.hash)).toBe(true);
    const run = (experimentId: string, specHash: string, accuracy: number): ResearchRun =>
      ({ id: `${experimentId}-run`, experimentId, specHash, mode: "full", status: "completed", environment: {}, config: {}, history: [{ epoch: 1 }], predictions: [{}], startedAt: 1, metrics: [{ metric: { name: "accuracy", split: "test", averaging: "none" }, value: accuracy }] }) as unknown as ResearchRun;
    const facts: PaperFacts = { schemaVersion: 1, protocols: [], reported: [{ id: "r", experimentId: "experiment", metric: "accuracy", split: "test", unit: "fraction", averaging: "none", value: 0.9, aggregate: "single", runs: null, spread: null, variant: null, conditions: null, evidence: [], status: "confirmed", origin: "user" }] };
    const runs = [run("experiment", spec.hash, 0.85), run(made.experiment.id, next.hash, 0.87)];
    const [row] = paperRows(next, facts, runs, null, made.experiment.id, same);
    expect(row.comparison.difference).toBeNull();
    expect(row.comparison.checklist.find((i) => i.id === "model")!.status).toBe("differs");
    expect(row.versusReproduction).toBeCloseTo(0.02, 10);
    expect(paperRows(next, facts, runs, null, "experiment", same)[0].runIds).toEqual(["experiment-run"]);
  });
});
