import { describe, it, expect, vi } from "vitest";
import type { Edge } from "@xyflow/react";
import { runGraph } from "../../lib/ml/preprocessing/graph/graphRunner";
import { deserializeGraph, serializeGraph } from "../../lib/ml/preprocessing/graph/graphSerialization";
import type { PrepFlowNode, NodeResult } from "../../lib/ml/preprocessing/graph/types";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

// A 2-source + join graph — the exact shape flatten.ts hard-rejects ("combines two datasets and
// can't be saved for Model Builder yet") and nothing in this codebase persists today (PrepFlowPanel
// only ever saves the flattened linear chain or a materialized dataset, never the raw graph — see
// this file's sibling graphSerialization.ts header comment). This fixture proves the graph itself
// survives serialize -> JSON -> deserialize -> runGraph.
function makeJoinGraph() {
  const nodes: PrepFlowNode[] = [
    { id: "srcLeft", type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "orders", datasetName: "orders" } },
    { id: "srcRight", type: "default", position: { x: 0, y: 100 }, data: { kind: "source", datasetId: "customers", datasetName: "customers" } },
    {
      id: "join1",
      type: "default",
      position: { x: 200, y: 50 },
      data: {
        kind: "step",
        transformId: "join",
        enabled: true,
        status: "configured",
        params: {
          keyPairs: [{ left: "id", right: "id" }],
          joinType: "inner",
          fuzzyMatch: false,
          fuzzyThreshold: 0,
          fuzzyMethod: "levenshtein",
          columnConflictResolution: "suffix_both",
          manualRenames: {},
        },
      },
    },
  ];
  const edges: Edge[] = [
    { id: "e-left", source: "srcLeft", target: "join1", targetHandle: "left" },
    { id: "e-right", source: "srcRight", target: "join1", targetHandle: "right" },
  ];
  return { nodes, edges };
}

function makeCallbacks() {
  return { onNodeResult: vi.fn(), onNodeStatus: vi.fn() };
}

describe("lib/ml/preprocessing/graph/graphSerialization.ts", () => {
  it("round-trips a 2-source + join graph through JSON and re-executes it correctly via the real, unmodified runGraph", async () => {
    const { nodes, edges } = makeJoinGraph();

    // The actual round-trip: serialize, drop to a JSON string and re-parse it (not just reuse the
    // in-memory objects), then deserialize — proving this survives real storage, not just an
    // object reference pass-through.
    const serialized = serializeGraph(nodes, edges);
    const json = JSON.parse(JSON.stringify(serialized));
    const restored = deserializeGraph(json);
    expect(restored).not.toBeNull();
    const { nodes: restoredNodes, edges: restoredEdges } = restored!;

    // Both source nodes and the join's left/right wiring survived the round-trip.
    expect(restoredNodes.map((n) => n.id).sort()).toEqual(["join1", "srcLeft", "srcRight"]);
    const restoredEdgeByTarget = new Map(restoredEdges.map((e) => [e.targetHandle, e.source]));
    expect(restoredEdgeByTarget.get("left")).toBe("srcLeft");
    expect(restoredEdgeByTarget.get("right")).toBe("srcRight");

    const leftDf = dfFromRecords([{ id: 1, amount: 10 }, { id: 2, amount: 20 }]);
    const rightDf = dfFromRecords([{ id: 1, cname: "Alice" }, { id: 2, cname: "Bob" }]);
    const nodeResults: Record<string, NodeResult> = {
      srcLeft: { status: "ok", df: leftDf, log: [] },
      srcRight: { status: "ok", df: rightDf, log: [] },
    };
    const callbacks = makeCallbacks();

    await runGraph(restoredNodes, restoredEdges, nodeResults, callbacks, undefined, undefined);

    const joinCall = callbacks.onNodeResult.mock.calls.find((c) => c[0] === "join1");
    expect(joinCall).toBeDefined();
    const result = joinCall![1] as Extract<NodeResult, { status: "ok" }>;
    expect(result.status).toBe("ok");
    expect(result.df.rowCount).toBe(2);
    const cnameCol = result.df.columns.find((c) => c.name === "cname");
    expect(cnameCol?.values).toEqual(expect.arrayContaining(["Alice", "Bob"]));
  });

  it("deserializeGraph returns null for malformed input instead of throwing", () => {
    expect(deserializeGraph(null)).toBeNull();
    expect(deserializeGraph({})).toBeNull();
    expect(deserializeGraph({ formatVersion: 2, nodes: [], edges: [] })).toBeNull();
    expect(deserializeGraph({ formatVersion: 1, nodes: "not-an-array", edges: [] })).toBeNull();
  });
});
