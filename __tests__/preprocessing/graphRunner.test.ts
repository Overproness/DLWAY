import { describe, it, expect, vi } from "vitest";
import type { Edge } from "@xyflow/react";
import { runGraph } from "../../lib/ml/preprocessing/graph/graphRunner";
import type { GraphWorkerDispatch } from "../../lib/ml/preprocessing/graph/graphRunner";
import type { PrepFlowNode, NodeResult } from "../../lib/ml/preprocessing/graph/types";
import { dfFromRecords, serializeDataFrame } from "../../lib/ml/preprocessing/types";
import type { TransformStepResultData } from "../../lib/ml/preprocessing/workerProtocol";

// smote is real, synchronous, and workerRequired: true — the exact combination graphRunner's
// new workerDispatch branch is meant to intercept. z-score-standardization is a real,
// non-workerRequired transform used to prove that flag alone gates dispatch.
const majority = Array.from({ length: 20 }, (_, i) => ({ x: i * 0.5, y: i * 0.3, label: "A" }));
const minority = [
  { x: 100, y: 100, label: "B" },
  { x: 101, y: 101, label: "B" },
  { x: 99, y: 102, label: "B" },
];
const records = [...majority, ...minority];

function makeGraph(transformId: string, params: Record<string, unknown>) {
  const nodes: PrepFlowNode[] = [
    { id: "src", type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "d1", datasetName: "d1" } },
    { id: "step1", type: "default", position: { x: 0, y: 0 }, data: { kind: "step", transformId, params, enabled: true, status: "configured" } },
  ];
  const edges: Edge[] = [{ id: "e1", source: "src", target: "step1" }];
  return { nodes, edges };
}

function makeCallbacks() {
  const onNodeResult = vi.fn();
  const onNodeStatus = vi.fn();
  return { onNodeResult, onNodeStatus };
}

describe("runGraph workerDispatch", () => {
  // runGraph always overwrites `_targetColumn` from its own `targetColumns` argument (see
  // graphRunner.ts's own comment on that merge) — so the target column is passed to runGraph
  // itself below, not baked into these params.
  const smoteParams = { k: 2, targetRatio: 0.5, randomSeed: 42 };
  const targetColumns = ["label"];

  it("dispatches a workerRequired transform to the worker when ready, and deserializes the result", async () => {
    const df = dfFromRecords(records);
    const { nodes, edges } = makeGraph("smote", smoteParams);
    const nodeResults: Record<string, NodeResult> = { src: { status: "ok", df, log: [] } };
    const callbacks = makeCallbacks();

    // A distinctive synthetic result — proves the node's final df comes from the worker mock,
    // not from a real main-thread smote run (which would look different).
    const workerDf = dfFromRecords([{ x: 1, y: 2, label: "Z" }]);
    const runTransformStep = vi.fn(
      async (transformId: string): Promise<TransformStepResultData> => ({
        dataFrame: serializeDataFrame(workerDf),
        diagnostics: [`from worker: ${transformId}`],
        assertionPassed: true,
      }),
    );
    const workerDispatch: GraphWorkerDispatch = { ready: true, runTransformStep };

    await runGraph(nodes, edges, nodeResults, callbacks, targetColumns, workerDispatch);

    expect(runTransformStep).toHaveBeenCalledTimes(1);
    expect(runTransformStep.mock.calls[0][0]).toBe("smote");
    const okCall = callbacks.onNodeResult.mock.calls.find((c) => c[0] === "step1");
    expect(okCall).toBeDefined();
    const result = okCall![1] as Extract<NodeResult, { status: "ok" }>;
    expect(result.status).toBe("ok");
    expect(result.df.rowCount).toBe(1);
    expect(result.df.columns.find((c) => c.name === "label")!.values[0]).toBe("Z");
    expect(callbacks.onNodeStatus).toHaveBeenCalledWith("step1", "executed");
  });

  it("falls through to the real main-thread transform when no workerDispatch is supplied", async () => {
    const df = dfFromRecords(records);
    const { nodes, edges } = makeGraph("smote", smoteParams);
    const nodeResults: Record<string, NodeResult> = { src: { status: "ok", df, log: [] } };
    const callbacks = makeCallbacks();

    await runGraph(nodes, edges, nodeResults, callbacks, targetColumns, undefined);

    const okCall = callbacks.onNodeResult.mock.calls.find((c) => c[0] === "step1");
    expect(okCall).toBeDefined();
    const result = okCall![1] as Extract<NodeResult, { status: "ok" }>;
    expect(result.status).toBe("ok");
    // Real smote output: more rows than the input (synthetic minority samples added).
    expect(result.df.rowCount).toBeGreaterThan(records.length);
  });

  it("falls through to the main thread when workerDispatch is supplied but not ready", async () => {
    const df = dfFromRecords(records);
    const { nodes, edges } = makeGraph("smote", smoteParams);
    const nodeResults: Record<string, NodeResult> = { src: { status: "ok", df, log: [] } };
    const callbacks = makeCallbacks();
    const runTransformStep = vi.fn();
    const workerDispatch: GraphWorkerDispatch = { ready: false, runTransformStep };

    await runGraph(nodes, edges, nodeResults, callbacks, targetColumns, workerDispatch);

    expect(runTransformStep).not.toHaveBeenCalled();
    const okCall = callbacks.onNodeResult.mock.calls.find((c) => c[0] === "step1");
    const result = okCall![1] as Extract<NodeResult, { status: "ok" }>;
    expect(result.status).toBe("ok");
    expect(result.df.rowCount).toBeGreaterThan(records.length);
  });

  it("throws and reports a node error when the worker reports a failed assertion", async () => {
    const df = dfFromRecords(records);
    const { nodes, edges } = makeGraph("smote", smoteParams);
    const nodeResults: Record<string, NodeResult> = { src: { status: "ok", df, log: [] } };
    const callbacks = makeCallbacks();
    const runTransformStep = vi.fn(
      async (): Promise<TransformStepResultData> => ({
        dataFrame: serializeDataFrame(dfFromRecords([{ x: 1 }])),
        diagnostics: ["synthetic minority count is zero"],
        assertionPassed: false,
      }),
    );
    const workerDispatch: GraphWorkerDispatch = { ready: true, runTransformStep };

    await runGraph(nodes, edges, nodeResults, callbacks, targetColumns, workerDispatch);

    const errCall = callbacks.onNodeResult.mock.calls.find((c) => c[0] === "step1");
    expect(errCall).toBeDefined();
    const result = errCall![1] as Extract<NodeResult, { status: "error" }>;
    expect(result.status).toBe("error");
    expect(result.error).toContain("synthetic minority count is zero");
    expect(callbacks.onNodeStatus).toHaveBeenCalledWith("step1", "error", expect.stringContaining("synthetic minority count is zero"));
  });

  it("never routes a non-workerRequired transform through workerDispatch, even when ready", async () => {
    const df = dfFromRecords([{ x: 0 }, { x: 5 }, { x: 10 }]);
    const { nodes, edges } = makeGraph("z-score-standardization", { columns: ["x"] });
    const nodeResults: Record<string, NodeResult> = { src: { status: "ok", df, log: [] } };
    const callbacks = makeCallbacks();
    const runTransformStep = vi.fn();
    const workerDispatch: GraphWorkerDispatch = { ready: true, runTransformStep };

    await runGraph(nodes, edges, nodeResults, callbacks, undefined, workerDispatch);

    expect(runTransformStep).not.toHaveBeenCalled();
    const okCall = callbacks.onNodeResult.mock.calls.find((c) => c[0] === "step1");
    const result = okCall![1] as Extract<NodeResult, { status: "ok" }>;
    expect(result.status).toBe("ok");
    const xCol = result.df.columns.find((c) => c.name === "x")!.values as number[];
    expect(xCol[1]).toBeCloseTo(0, 4); // mean-centered
  });
});
