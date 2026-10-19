import { describe, expect, it, vi } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import {
  runGraph,
  type GraphWorkerDispatch,
} from "../../lib/ml/preprocessing/graph/graphRunner";
import type {
  NodeResult,
  PrepFlowNode,
} from "../../lib/ml/preprocessing/graph/types";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import {
  dfFromRecords,
  dfToRecords,
  serializeDataFrame,
  type DataFrame,
} from "../../lib/ml/preprocessing/types";
import { inspectPreview } from "../../lib/ml/preprocessing/nodeInspection";
import type { Edge } from "@xyflow/react";

const source = (id: string): PrepFlowNode => ({
  id,
  position: { x: 0, y: 0 },
  data: { kind: "source", datasetId: id, datasetName: id },
});
const step = (
  id: string,
  transformId: string,
  params: Record<string, unknown>,
): PrepFlowNode => ({
  id,
  position: { x: 200, y: 0 },
  data: {
    kind: "step",
    transformId,
    params,
    enabled: true,
    status: "configured",
  },
});
const edge = (from: string, to: string, index = 0): Edge => ({
  id: from + to,
  source: from,
  target: to,
  targetHandle: `input-${index}`,
});
async function execute(
  nodes: PrepFlowNode[],
  edges: Edge[],
  inputs: Record<string, DataFrame>,
  worker?: GraphWorkerDispatch,
) {
  const results: Record<string, NodeResult> = Object.fromEntries(
    Object.entries(inputs).map(([id, df]) => [
      id,
      { status: "ok", df, log: [] },
    ]),
  );
  await runGraph(
    nodes,
    edges,
    results,
    {
      onNodeResult: (id, result) => {
        results[id] = result;
      },
      onNodeStatus: (_id, status, error) => {
        if (status === "error") throw new Error(error);
      },
    },
    ["label"],
    worker,
  );
  const result = results[nodes.at(-1)!.id];
  expect(result?.status).toBe("ok");
  if (result?.status !== "ok") throw new Error("No result was produced");
  return result;
}

describe("configured multi-step workflows", () => {
  it("cleans, encodes and scales using training data without learning held-out categories", async () => {
    const input = dfFromRecords([
      { x: 10, city: "A", split: "train" },
      { x: 30, city: "B", split: "train" },
      { x: null, city: "C", split: "test" },
    ]);
    const nodes = [
      source("s"),
      step("fill", "impute-statistic", { columnStrategies: { x: "median" } }),
      step("encode", "one-hot-encode", {
        columns: ["city"],
        handleUnknown: "all-zeros",
        dropFirst: false,
      }),
      step("scale", "z-score-standardization", {
        columns: ["x"],
        withMean: true,
        withStd: true,
      }),
    ];
    const out = await execute(
      nodes,
      [edge("s", "fill"), edge("fill", "encode"), edge("encode", "scale")],
      { s: input },
    );
    expect(dfToRecords(out.df)[2]).toEqual({
      x: 0,
      city_A: 0,
      city_B: 0,
      split: "test",
    });
    expect(out.df.columns.some((c) => c.name === "city_C")).toBe(false);
    expect(out.log.join(" ")).toMatch(/2 train rows/);
  });
  it("joins explicit keys, keeps duplicate-key expansion, reshapes and aggregates at the chosen level", async () => {
    const left = dfFromRecords([
      { id: 1, q1: 2, q2: 4 },
      { id: 2, q1: 3, q2: 6 },
    ]);
    const right = dfFromRecords([
      { key: 1, region: "North" },
      { key: 1, region: "North" },
      { key: 2, region: "South" },
    ]);
    const nodes = [
      source("left"),
      source("right"),
      step("join", "join", {
        matchMode: "equal",
        keyPairs: [{ left: "id", right: "key" }],
        joinType: "left",
        columnConflictResolution: "suffix_both",
      }),
      step("melt", "melt", {
        idColumns: ["region"],
        valueColumns: ["q1", "q2"],
        varName: "quarter",
        valueName: "amount",
      }),
      step("total", "aggregate-group-by", {
        groupByColumns: ["region", "quarter"],
        aggregations: [
          { column: "amount", function: "sum", outputName: "total" },
        ],
        keepAllRows: false,
        totals: "none",
      }),
    ];
    const out = await execute(
      nodes,
      [
        edge("left", "join"),
        edge("right", "join", 1),
        edge("join", "melt"),
        edge("melt", "total"),
      ],
      { left, right },
    );
    expect(dfToRecords(out.df)).toEqual([
      { region: "North", quarter: "q1", total: 4 },
      { region: "North", quarter: "q2", total: 8 },
      { region: "South", quarter: "q1", total: 3 },
      { region: "South", quarter: "q2", total: 6 },
    ]);
    const evidence = inspectPreview("aggregate-group-by", left, out);
    expect(evidence.examples).toBeUndefined();
  });
  it("sorts a series explicitly before creating lags and removes the created gap by an explicit condition", async () => {
    const input = dfFromRecords([
      { time: 3, x: 30 },
      { time: 1, x: 10 },
      { time: 2, x: 20 },
    ]);
    const nodes = [
      source("s"),
      step("order", "sort-rows", {
        columns: [{ column: "time", direction: "asc" }],
      }),
      step("lag", "lag-lead", {
        columns: ["x"],
        periods: 1,
        fillValue: undefined,
      }),
      step("keep", "filter-rows", {
        conditions: [{ column: "x_lag_1", operator: "is_not_null" }],
        logic: "AND",
        action: "keep",
      }),
    ];
    const out = await execute(
      nodes,
      [edge("s", "order"), edge("order", "lag"), edge("lag", "keep")],
      { s: input },
    );
    expect(dfToRecords(out.df)).toEqual([
      { time: 2, x: 20, x_lag_1: 10 },
      { time: 3, x: 30, x_lag_1: 20 },
    ]);
  });
  it("runs actual balancing through the worker serialization boundary and preserves held-out records downstream", async () => {
    const input = dfFromRecords([
      { x: 1, label: "A", split: "train" },
      { x: 2, label: "A", split: "train" },
      { x: 3, label: "A", split: "train" },
      { x: 10, label: "B", split: "train" },
      { x: 12, label: "B", split: "train" },
      { x: 999, label: "B", split: "test" },
    ]);
    const dispatch = vi.fn<GraphWorkerDispatch["runTransformStep"]>(
      async (id, df, params) => {
        const result = requireTransform(id).fitTransform(
          df,
          params as never,
        ).result;
        return {
          dataFrame: serializeDataFrame(result.df),
          diagnostics: result.diagnostics,
        };
      },
    );
    const nodes = [
      source("s"),
      step("balance", "smote", { k: 1, targetRatio: 1, randomSeed: 42 }),
      step("keep", "filter-rows", {
        conditions: [{ column: "split", operator: "eq", value: "test" }],
        logic: "AND",
        action: "keep",
      }),
    ];
    const out = await execute(
      nodes,
      [edge("s", "balance"), edge("balance", "keep")],
      { s: input },
      { ready: true, runTransformStep: dispatch },
    );
    expect(dispatch).toHaveBeenCalledOnce();
    expect(dispatch.mock.calls[0][1].rowCount).toBe(5);
    expect(dfToRecords(out.df)).toEqual([
      { x: 999, label: "B", split: "test" },
    ]);
  });
});
