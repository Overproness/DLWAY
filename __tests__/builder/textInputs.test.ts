import { describe, it, expect } from "vitest";
import { nonNumericInputs, textReading } from "../../components/studio/builder/datasetHints";
import { validateGraph } from "../../components/studio/builder/validation";
import type { BuilderNodeData, Connection, ModelGraph, RuntimeTarget, SharedDataset } from "../../components/studio/builder/types";

const node = (id: string, type: string, config: BuilderNodeData["config"] = {}): BuilderNodeData => ({ id, type, x: 0, y: 0, config });
const link = (from: string, to: string): Connection => ({ id: `${from}->${to}`, fromNode: from, fromPort: 0, toNode: to, toPort: 0 });

const network: ModelGraph = {
  nodes: [node("in", "input", { shape: "2" }), node("d1", "dense", { units: 8, activation: "relu" }), node("d2", "dense", { units: 2, activation: "softmax" })],
  connections: [link("in", "d1"), link("d1", "d2")],
};
const classical = (type: string): ModelGraph => ({ nodes: [node("algo", type)], connections: [] });

function dataset(headers: string[], rows: (string | number)[][], extra: Partial<SharedDataset> = {}): SharedDataset {
  return { name: "people", headers, rows, records: rows.map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index]]))), ...extra };
}

const people = dataset(["age", "city", "bought"], [[31, "Lahore", "yes"], [40, "Karachi", "no"], [22, "", "yes"]]);

const warning = (graph: ModelGraph, data: SharedDataset, runtime?: RuntimeTarget) => validateGraph(graph, data, {}, undefined, runtime).find((problem) => problem.id === "text-input");

describe("a column of text fed to a model", () => {
  it("is asked about before training a network, naming the column, a value and what happens to it", () => {
    const problem = warning(network, people);
    // `fails` is what makes Train stop and ask.
    expect(problem).toMatchObject({ severity: "warning", fails: true, nodeId: "in" });
    expect(problem!.message).toBe("The input column “city” is not numeric (it holds “Lahore”). Training reads each such value as 0. Encode it in a PrepFlow step first, or set its role to ignore in the Schema Editor.");
  });

  it("counts several columns, and names three of them", () => {
    const wide = dataset(["a", "b", "c", "d", "y"], [["w", "x", "y", "a much longer value than fits", 1]]);
    expect(warning(network, wide)!.message).toMatch(/^4 input columns are not numeric: “a” \(“w”\), “b” \(“x”\), “c” \(“y”\) and 1 more\./);
    expect(nonNumericInputs(wide, network.nodes)[3]).toEqual({ column: "d", example: "a much longer value than fits" });
  });

  it("says nothing of numbers, blank cells, the target, the split column or a column set aside", () => {
    expect(warning(network, dataset(["age", "score", "bought"], [[31, "4.5", "yes"], ["", " 7 ", "no"]]))).toBeUndefined();
    expect(nonNumericInputs(dataset(["age", "split", "bought"], [[31, "train", "yes"]]), [node("out", "output", { targetColumn: "bought" })])).toEqual([]);
    const ignored = dataset(people.headers, [[31, "Lahore", "yes"]], { mlSchema: { updatedAt: 0, roles: [{ name: "age", role: "feature" }, { name: "city", role: "ignore" }, { name: "bought", role: "target" }] } });
    expect(warning(network, ignored)).toBeUndefined();
  });

  it("takes the Output's target out, wherever it stands, and finds one stray value among numbers", () => {
    const data = dataset(["bought", "age", "income"], [["yes", 31, 100], ["no", 40, "n/a"]]);
    expect(nonNumericInputs(data, [node("out", "output", { targetColumn: "bought" })])).toEqual([{ column: "income", example: "n/a" }]);
  });

  it("counts true and false, which the Data Hub hands over as words", () => {
    expect(nonNumericInputs(dataset(["member", "y"], [["true", 1]]), network.nodes)).toEqual([{ column: "member", example: "true" }]);
  });

  it("says nothing of a dataset of pictures", () => {
    const pictures = dataset(["sample_id", "media_ref", "label"], [["s1", "media:1", "cat"]]);
    expect(nonNumericInputs(pictures, network.nodes)).toEqual([]);
  });

  it("is said as each algorithm would read it", () => {
    for (const type of ["linear_regression", "logistic_regression", "svm"]) expect(warning(classical(type), people)?.message).toContain("Training reads each such value as 0.");
    for (const type of ["naive_bayes", "kmeans", "density_estimation"]) expect(warning(classical(type), people)?.message).toContain("trains without that column");
    // These keep categories as categories.
    for (const type of ["decision_tree", "random_forest", "adaboost", "gradient_boosting", "knn"]) expect(warning(classical(type), people)).toBeUndefined();
    expect(warning(classical("svm"), people)?.nodeId).toBe("algo");
  });

  it("is said as the Python kernel would read it", () => {
    expect(warning(network, people, "remote")?.message).toContain("replaces each value with the number of its category");
    // The Python code of a classical algorithm one-hot encodes, so nothing is lost.
    expect(textReading(classical("logistic_regression").nodes, "remote")).toBeNull();
  });
});
