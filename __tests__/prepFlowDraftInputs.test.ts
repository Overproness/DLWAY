// A step whose input is another step can be set up without running the whole flow first: the steps before it run on demand.
import { describe, expect, it } from "vitest";
import type { Edge } from "@xyflow/react";
import type { PrepFlowNode } from "@/lib/ml/preprocessing/graph/types";

const step = (id: string, transformId: string, params: Record<string, unknown>): PrepFlowNode =>
  ({ id, type: "default", position: { x: 0, y: 0 }, data: { kind: "step", transformId, enabled: true, status: "configured", params } }) as PrepFlowNode;

describe("inputs of a step that follows another step", () => {
  it("runs the steps before it and keeps their results", async () => {
    await import("@/lib/ml/preprocessing/transforms");
    const { usePrepFlowStore } = await import("@/lib/ml/preprocessing/prepFlowStore");
    const { dfFromRecords } = await import("@/lib/ml/preprocessing/types");
    const { runUpTo, upstreamOf } = await import("@/components/studio/PrepFlowPanel/canvas/useDraftInputs");
    const nodes: PrepFlowNode[] = [
      { id: "source-d1", type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "d1", datasetName: "adult" } } as PrepFlowNode,
      step("scale", "z-score-standardization", { columns: ["age"] }),
      step("onehot", "one-hot-encode", { columns: ["work"] }),
    ];
    const edges: Edge[] = [
      { id: "a", source: "source-d1", target: "scale" },
      { id: "b", source: "scale", target: "onehot" },
    ];
    const df = dfFromRecords([{ age: 20, work: "a" }, { age: 40, work: "b" }, { age: 60, work: "a" }]);
    usePrepFlowStore.setState({ graph: { ...(usePrepFlowStore.getState().graph ?? {}), nodes, edges, name: "t", targetColumns: [] } as never, nodeResults: { "source-d1": { status: "ok", df, log: [] } } });

    expect([...upstreamOf(edges, "onehot")].sort()).toEqual(["onehot", "scale", "source-d1"]);
    const result = await runUpTo("scale", []);
    expect(result?.status).toBe("ok");
    const scaled = result?.status === "ok" ? result.df : null;
    expect(scaled?.columns.map((c) => c.name)).toEqual(["age", "work"]);
    const ages = scaled?.columns.find((c) => c.name === "age")?.values as number[];
    expect(Math.abs(ages[0] + ages[2])).toBeLessThan(1e-9);
    // Kept in the store, so the canvas shows it too, and the step after it is not run.
    expect(usePrepFlowStore.getState().nodeResults.scale?.status).toBe("ok");
    expect(usePrepFlowStore.getState().nodeResults.onehot).toBeUndefined();
  });
});
