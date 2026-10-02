import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/project-store", () => ({ getAsset: (id: string) => (id === "ds-1" ? { name: "iris.csv", metadata: {} } : null) }));

import { humanizeNodeIds, nodeDisplayNames, summarizeNode } from "../../../components/studio/pipelines/editor/nodeSummary";

const split = { operationId: "ml.splitDataset", operationVersion: 1, config: { projectId: "p", trainFraction: 0.7, valFraction: 0.15, splitMode: "stratified", stratifyColumn: "species", randomSeed: 42 } };
const read = { operationId: "dataHub.readDataset", operationVersion: 1, config: { projectId: "p", datasetId: "ds-1", policy: { policy: "latestReady" } } };

describe("components/studio/pipelines/editor/nodeSummary.ts", () => {
  it("summarizes the ML steps in words", () => {
    expect(summarizeNode(split)).toEqual(["Split 70/15/15", "stratified on species · seed 42", "→ its own dataset"]);
    expect(summarizeNode({ operationId: "ml.evaluateModel", operationVersion: 1, config: { partition: "val" } })[0]).toBe("Score on validation rows");
  });

  it("names nodes by what they do, and tells two identical nodes apart", () => {
    const names = nodeDisplayNames([
      { id: "node_aaaa1111", data: read },
      { id: "node_bbbb2222", data: split },
      { id: "node_cccc3333", data: split },
    ]);
    expect(names.get("node_aaaa1111")).toBe("Read Dataset · iris.csv");
    expect(names.get("node_bbbb2222")).toBe("Split Dataset · Split 70/15/15 (2222)");
    expect(names.get("node_cccc3333")).toBe("Split Dataset · Split 70/15/15 (3333)");
  });

  it("replaces quoted node ids in a message and leaves everything else alone", () => {
    const names = new Map([["node_aaaa1111", "Read Dataset · iris.csv"]]);
    expect(humanizeNodeIds('Node "node_aaaa1111" is missing a required input for port "data".', names)).toBe(
      'Node "Read Dataset · iris.csv" is missing a required input for port "data".',
    );
    expect(humanizeNodeIds('Cycle detected among the graph\'s data edges.', names)).toBe('Cycle detected among the graph\'s data edges.');
  });
});
