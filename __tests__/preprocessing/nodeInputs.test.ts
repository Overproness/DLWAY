import { beforeEach, describe, expect, it } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { usePrepFlowStore } from "../../lib/ml/preprocessing/prepFlowStore";
import { nodeInputOptions } from "../../lib/ml/preprocessing/nodeInputs";
import { inputNodeIdsInOrder } from "../../lib/ml/preprocessing/graph/graphUtils";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";
import type { DataSource } from "../../lib/dataHub/types";

const dataset = {
  id: "new-data",
  name: "Customer data",
  addedAt: 0,
  access: "inline",
  headers: ["x"],
  rows: [[1]],
  records: [{ x: 1 }],
} as DataSource;
describe("choosing settings inputs", () => {
  beforeEach(() => {
    usePrepFlowStore.setState({
      graph: null,
      graphPast: [],
      graphFuture: [],
      attachedDatasetIds: [],
      nodeResults: {},
      availableDatasets: [dataset],
      focusRequest: null,
    });
  });
  it("saves a chosen dataset, connection and settings in one undoable transaction", () => {
    const store = usePrepFlowStore.getState();
    const id = store.insertStep("count-rows")!;
    const history = usePrepFlowStore.getState().graphPast.length;
    const result = {
      status: "ok" as const,
      df: dfFromRecords([{ x: 1 }]),
      log: [],
    };
    expect(
      store.configureNode(
        id,
        { outputColumn: "count" },
        {
          nodeIds: ["source-new-data"],
          sourceResults: { "source-new-data": result },
        },
      ),
    ).toBe(true);
    const after = usePrepFlowStore.getState();
    expect(after.attachedDatasetIds).toEqual([dataset.id]);
    expect(after.graphPast).toHaveLength(history + 1);
    expect(inputNodeIdsInOrder(after.graph!.edges, id)).toEqual([
      "source-new-data",
    ]);
    expect(after.nodeResults["source-new-data"]).toBe(result);
    store.undoGraph();
    expect(usePrepFlowStore.getState().graph!.edges).toHaveLength(0);
    expect(usePrepFlowStore.getState().attachedDatasetIds).toEqual([]);
    store.redoGraph();
    expect(usePrepFlowStore.getState().attachedDatasetIds).toEqual([
      dataset.id,
    ]);
    expect(
      inputNodeIdsInOrder(usePrepFlowStore.getState().graph!.edges, id),
    ).toEqual(["source-new-data"]);
  });
  it("offers datasets and previous steps but excludes self, descendants and output markers", () => {
    const store = usePrepFlowStore.getState();
    const first = store.insertStep("count-rows")!;
    const next = store.insertStep("count-rows", first)!;
    const other = store.insertStep("count-rows")!;
    const options = nodeInputOptions(usePrepFlowStore.getState().graph, first, [
      dataset,
    ]);
    expect(options.map((o) => o.id)).toEqual(["source-new-data", other]);
    expect(options.some((o) => o.id === next)).toBe(false);
  });
  it("rejects loops and unavailable datasets without changing graph, results or history", () => {
    const store = usePrepFlowStore.getState();
    const first = store.insertStep("count-rows")!;
    const second = store.insertStep("count-rows", first)!;
    const before = usePrepFlowStore.getState();
    expect(store.configureNode(first, {}, { nodeIds: [second] })).toBe(false);
    expect(
      store.configureNode(first, {}, { nodeIds: ["source-missing"] }),
    ).toBe(false);
    const after = usePrepFlowStore.getState();
    expect(after.graph).toBe(before.graph);
    expect(after.graphPast).toBe(before.graphPast);
    expect(after.nodeResults).toBe(before.nodeResults);
  });
  it("keeps downstream settings and invalidates their results when an input is replaced", () => {
    const store = usePrepFlowStore.getState();
    store.attachDataset("original", "Original");
    const first = store.insertStep("count-rows", "source-original")!;
    const next = store.insertStep("z-score-standardization", first)!;
    store.configureNode(next, { columns: ["x"] });
    store.setNodeResult(next, {
      status: "ok",
      df: dfFromRecords([{ x: 0 }]),
      log: [],
    });
    expect(
      store.configureNode(first, {}, { nodeIds: ["source-new-data"] }),
    ).toBe(true);
    const after = usePrepFlowStore.getState();
    expect(after.nodeResults[next]).toBeUndefined();
    expect(after.graph!.nodes.find((n) => n.id === next)!.data).toMatchObject({
      params: { columns: ["x"] },
    });
  });
  it("preserves explicit left/right ports including a deliberate self-join", () => {
    const store = usePrepFlowStore.getState();
    const id = store.insertStep("join")!;
    store.configureNode(
      id,
      {},
      { nodeIds: ["source-new-data", "source-new-data"] },
    );
    expect(
      usePrepFlowStore.getState().graph!.edges.map((e) => e.targetHandle),
    ).toEqual(["left", "right"]);
  });
  it("does not publish ordinary selection as a camera request", () => {
    const store = usePrepFlowStore.getState();
    store.setSelectedNode("source-new-data");
    expect(usePrepFlowStore.getState().focusRequest).toBeNull();
    store.focusNode("source-new-data");
    expect(usePrepFlowStore.getState().focusRequest?.nodeId).toBe(
      "source-new-data",
    );
  });
});
