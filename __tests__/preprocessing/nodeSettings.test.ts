import { beforeEach, describe, expect, it } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { getTransformsForSurface } from "../../lib/ml/preprocessing/surfaces";
import { getTransform, requireTransform } from "../../lib/ml/preprocessing/registry";
import {
  NODE_DEFINITIONS,
  presentationFor,
} from "../../lib/ml/preprocessing/nodePresentation";
import {
  configurationIssues,
  acceptedConfiguration,
} from "../../lib/ml/preprocessing/nodeConfiguration";
import { imputeStatistic } from "../../lib/ml/preprocessing/transforms/cleaning/imputeStatistic";
import {
  inspectInput,
  inspectPreview,
} from "../../lib/ml/preprocessing/nodeInspection";
import {
  dfFromRecords,
  type DataFrame,
} from "../../lib/ml/preprocessing/types";
import {
  runStepOnMainThread,
  runGraph,
} from "../../lib/ml/preprocessing/graph/graphRunner";
import { usePrepFlowStore } from "../../lib/ml/preprocessing/prepFlowStore";
import {
  BESPOKE_FIELDS,
  BESPOKE_FORMS,
} from "../../components/studio/PrepFlowPanel/canvas/nodeForms/registry";

const values = (df: DataFrame, name: string) =>
  df.columns.find((c) => c.name === name)!.values;
const input: DataFrame = {
  rowCount: 5,
  columns: [
    { name: "Income", type: "float64", values: [10, 20, 30, 1000, null] },
    { name: "City", type: "string", values: ["B", "A", "A", "B", null] },
    {
      name: "Flag",
      type: "boolean",
      values: [false, true, false, false, null],
    },
    { name: "Empty", type: "float64", values: [null, null, null, null, null] },
    { name: "Whitespace", type: "string", values: [" ", "x", null, "x", ""] },
  ],
};

describe("node presentation coverage", () => {
  const transforms = getTransformsForSurface("prepflow");
  it("covers every palette node explicitly, with no orphan definitions", () => {
    // 92 until the sensor-signal (13), computer-vision (7) and texture and shape (2) steps were added.
    expect(transforms).toHaveLength(114);
    expect(
      transforms.filter((t) => !NODE_DEFINITIONS[t.id]).map((t) => t.id),
    ).toEqual([]);
    expect(
      Object.keys(NODE_DEFINITIONS).filter(
        (id) => !getTransform(id),
      ),
    ).toEqual([]);
  });
  it("gives every actual parameter a group and an explanation", () => {
    let count = 0;
    // Presentation definitions are retained for saved legacy nodes, including tools
    // whose palette entry now belongs to Transform.
    for (const id of Object.keys(NODE_DEFINITIONS)) {
      const transform = requireTransform(id);
      const ui = presentationFor(transform);
      expect(ui.purpose.length, transform.id).toBeGreaterThan(30);
      for (const key of Object.keys(transform.paramsSchema.properties)) {
        count++;
        expect(ui.fields[key], `${transform.id}.${key}`).toBeDefined();
        expect(ui.fields[key].help.length).toBeGreaterThan(20);
        expect(["Columns", "What to do", "More options"]).toContain(
          ui.fields[key].section,
        );
      }
    }
    expect(count).toBeGreaterThanOrEqual(851);
  });
  it("keeps fields outside a tailored form reachable through the shared renderer", () => {
    for (const id of Object.keys(BESPOKE_FORMS)) {
      const keys = Object.keys(requireTransform(id).paramsSchema.properties);
      expect(BESPOKE_FIELDS[id], id).toBeDefined();
      expect(
        BESPOKE_FIELDS[id].filter((key) => !keys.includes(key)),
        id,
      ).toEqual([]);
    }
    expect(BESPOKE_FIELDS.join).not.toContain("fuzzyTransformations");
    expect(
      presentationFor(requireTransform("join")).fields.fuzzyTransformations,
    ).toBeDefined();
  });
});

describe("explicit configuration", () => {
  it("requires new node columns rather than interpreting Clear as all columns", () => {
    const t = requireTransform("z-score-standardization");
    expect(
      configurationIssues(t, { columns: [] }, input, true).some(
        (i) => i.field === "columns",
      ),
    ).toBe(true);
    expect(
      configurationIssues(t, { columns: ["Income"] }, input, true),
    ).toEqual([]);
    expect(configurationIssues(t, { columns: [] }, input, false)).toEqual([]);
  });
  it("requires an explicit method while preserving legacy scope", () => {
    const t = requireTransform("normalize-case");
    const key = Object.keys(t.paramsSchema.properties).find(
      (key) => t.paramsSchema.properties[key].type === "select",
    )!;
    expect(
      configurationIssues(t, {}, input, true).some((i) => i.field === key),
    ).toBe(true);
    expect(acceptedConfiguration(t, {})).not.toHaveProperty(key);
  });
  it("rejects missing columns and out-of-range numerical input", () => {
    const t = requireTransform("min-max-scaling");
    expect(
      configurationIssues(t, { columns: ["Income"] }, input, false).filter(
        (i) => i.field === "columns",
      ),
    ).toEqual([]);
    const test = {
      ...t,
      paramsSchema: {
        properties: {
          amount: {
            type: "number" as const,
            label: "Amount",
            minimum: 1,
            maximum: 5,
          },
          column: {
            type: "columns" as const,
            label: "Column",
            columnRole: "input" as const,
          },
        },
      },
    };
    expect(
      configurationIssues(
        test,
        { amount: 0, column: "gone" },
        input,
        false,
      ).map((i) => i.field),
    ).toEqual(["amount", "column"]);
  });
  it("does not require a hidden fuzzy method for exact, range or nearest-time joins", () => {
    const transform = requireTransform("join");
    const base = { joinType: "left", columnConflictResolution: "suffix_both" };
    const exact = {
      ...base,
      matchMode: "equal",
      keyPairs: [{ left: "Income", right: "Income" }],
    };
    expect(configurationIssues(transform, exact, input, true)).toEqual([]);
    for (const params of [
      {
        ...base,
        matchMode: "range",
        rangeValue: "Income",
        rangeLow: "low",
        rangeHigh: "high",
        rangeMultiple: "all",
      },
      {
        ...base,
        matchMode: "asof",
        asofLeft: "Income",
        asofRight: "Income",
        asofDirection: "backward",
      },
    ]) {
      expect(
        configurationIssues(transform, params, input, true).filter(
          (issue) => issue.field === "fuzzyMethod",
        ),
      ).toEqual([]);
    }
    expect(
      configurationIssues(
        transform,
        { ...exact, fuzzyMatch: true },
        input,
        true,
      ).some((issue) => issue.field === "fuzzyMethod"),
    ).toBe(true);
  });
  it("keeps a deliberately cleared number unset rather than restoring a default", () => {
    const t = requireTransform("sample-rows");
    expect(
      acceptedConfiguration(t, { randomSeed: undefined }).randomSeed,
    ).toBeUndefined();
  });
  it("does not turn cleared explicit columns into a saved automatic scope", () => {
    const t = requireTransform("z-score-standardization");
    expect(
      configurationIssues(t, { columns: [] }, input, false, new Set()).some(
        (i) => i.field === "columns",
      ),
    ).toBe(true);
  });
  it("accepts zero and false as explicit values", () => {
    const t = requireTransform("sample-rows");
    expect(
      acceptedConfiguration(t, { randomSeed: 0, enabled: false }),
    ).toMatchObject({ randomSeed: 0, enabled: false });
  });
});

describe("per-column imputation", () => {
  it("uses different selected methods and leaves every other column unchanged", () => {
    const { result, state } = imputeStatistic.fitTransform(input, {
      columnStrategies: { Income: "median", City: "mode", Flag: "mode" },
    });
    expect(values(result.df, "Income")).toEqual([10, 20, 30, 1000, 25]);
    expect(values(result.df, "City")).toEqual(["B", "A", "A", "B", "B"]);
    expect(values(result.df, "Flag")).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
    expect(values(result.df, "Empty")).toEqual(values(input, "Empty"));
    expect(values(result.df, "Whitespace")).toEqual(
      values(input, "Whitespace"),
    );
    expect(state.fillValues).toEqual({ Income: 25, City: "B", Flag: false });
  });
  it("preserves the global method and automatic column scope of saved nodes", () => {
    expect(imputeStatistic.fit(input, { strategy: "mean" }).fillValues).toEqual(
      { Income: 265 },
    );
    expect(
      imputeStatistic.fit(input, { strategy: "median", columns: ["Income"] })
        .fillValues,
    ).toEqual({ Income: 25 });
  });
  it("an empty mapping cannot become an implicit all-columns operation", () => {
    expect(imputeStatistic.validateParams!({ columnStrategies: {} })).toMatch(
      /at least one column/,
    );
    expect(
      imputeStatistic.fit(input, { strategy: "mean", columnStrategies: {} })
        .fillValues,
    ).toEqual({});
  });
  it("rejects an incompatible method or a removed column", () => {
    expect(() =>
      imputeStatistic.fit(input, { columnStrategies: { City: "mean" } }),
    ).toThrow(/require numbers/);
    expect(() =>
      imputeStatistic.fit(input, { columnStrategies: { gone: "median" } }),
    ).toThrow(/no longer/);
    expect(
      imputeStatistic.validateParams!({
        columnStrategies: { Income: "bad" as "mean" },
      }),
    ).toMatch(/Choose mean/);
  });
  it("does not invent values for an all-missing column", () => {
    const out = imputeStatistic.fitTransform(input, {
      columnStrategies: { Empty: "mean" },
    });
    expect(out.state.fillValues).toEqual({});
    expect(values(out.result.df, "Empty")).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });
  it("shows precisely the fill values learned from train rows", async () => {
    const df = dfFromRecords([
      { x: 10, split: "train" },
      { x: 30, split: "train" },
      { x: 10000, split: "test" },
      { x: null, split: "test" },
    ]);
    const profile = inspectInput(df);
    const run = await runStepOnMainThread(
      imputeStatistic,
      { columnStrategies: { x: "mean" } },
      [df],
    );
    expect(profile.trainCount).toBe(2);
    expect(profile.fills.x.mean).toBe(20);
    expect(values(run!.df, "x")[3]).toBe(profile.fills.x.mean);
    expect(profile.columns.find((c) => c.name === "x")!.numeric!.mean).not.toBe(
      20,
    );
  });
  it("profiles exact input changes even when the number of rows is unchanged", () => {
    const a = dfFromRecords([{ x: 1 }, { x: 3 }]),
      b = dfFromRecords([{ x: 100 }, { x: 300 }]);
    expect(inspectInput(a).fills.x.mean).toBe(2);
    expect(inspectInput(b).fills.x.mean).toBe(200);
  });
  it("reports whitespace separately from missing and keeps full-input column statistics", () => {
    const profile = inspectInput(input);
    expect(profile.columns.find((c) => c.name === "Whitespace")).toMatchObject({
      empty: 1,
      blank: 2,
    });
    expect(
      profile.schema.columns.find((c) => c.name === "Whitespace")?.missingCount,
    ).toBe(1);
  });
});

describe("before/after examples", () => {
  it("shows actual changed cells for an operation that keeps row identity", () => {
    const result = imputeStatistic.fitTransform(input, {
      columnStrategies: { Income: "median" },
    }).result;
    const preview = inspectPreview("impute-statistic", input, {
      df: result.df,
      log: [],
    });
    expect(preview.examples).toContainEqual({
      column: "Income",
      row: 5,
      before: null,
      after: 25,
    });
  });
  it("does not compare positions as records for sorting or joins", () => {
    expect(
      inspectPreview("sort-rows", input, { df: input, log: [] }).examples,
    ).toBeUndefined();
    expect(
      inspectPreview("join", input, { df: input, log: [] }).changes,
    ).toBeUndefined();
  });
});

describe("configuration transactions", () => {
  beforeEach(() => {
    usePrepFlowStore.setState({
      graph: null,
      nodeResults: {},
      attachedDatasetIds: [],
      graphPast: [],
      graphFuture: [],
      selectedNodeId: null,
      addingAfterId: null,
    });
    usePrepFlowStore.getState().ensureGraph();
  });
  const chain = () => {
    const s = usePrepFlowStore.getState();
    s.attachDataset("data", "Data");
    const a = s.insertStep("impute-statistic", "source-data")!;
    const b = s.insertStep("z-score-standardization", a)!;
    return { a, b };
  };
  it("saves a draft as one undo entry and invalidates dependent results without removing settings", () => {
    const { a, b } = chain();
    let s = usePrepFlowStore.getState();
    s.configureNode(b, { columns: ["Income"] });
    s.setNodeResult(a, { status: "ok", df: input, log: [] });
    s.setNodeResult(b, { status: "ok", df: input, log: [] });
    s = usePrepFlowStore.getState();
    const before = s.graphPast.length;
    s.configureNode(a, { columnStrategies: { Income: "median" } });
    s = usePrepFlowStore.getState();
    expect(s.graphPast.length).toBe(before + 1);
    expect(s.nodeResults[a]).toBeUndefined();
    expect(s.nodeResults[b]).toBeUndefined();
    expect(s.graph!.nodes.find((n) => n.id === b)!.data).toMatchObject({
      params: { columns: ["Income"] },
    });
    s.undoGraph();
    expect(
      usePrepFlowStore.getState().graph!.nodes.find((n) => n.id === a)!.data,
    ).toMatchObject({ params: {} });
    s.redoGraph();
    expect(
      usePrepFlowStore.getState().graph!.nodes.find((n) => n.id === a)!.data,
    ).toMatchObject({ params: { columnStrategies: { Income: "median" } } });
  });
  it("does not create undo entries for execution status notifications", () => {
    const { a } = chain();
    const s = usePrepFlowStore.getState(),
      count = s.graphPast.length;
    s.updateNodeData(a, { status: "executed" });
    expect(usePrepFlowStore.getState().graphPast.length).toBe(count);
  });
  it("adds standalone nodes without wiring and connects only an explicitly selected upstream", () => {
    const s = usePrepFlowStore.getState();
    const a = s.insertStep("count-rows")!;
    expect(usePrepFlowStore.getState().graph!.edges).toHaveLength(0);
    s.insertStep("join", a);
    expect(usePrepFlowStore.getState().graph!.edges[0]).toMatchObject({
      source: a,
      targetHandle: "left",
    });
    expect(s.insertStep("join", "missing")).toBeNull();
  });
  it("invalidates results after changing targets or adding/removing an input wire", () => {
    const { a, b } = chain();
    const s = usePrepFlowStore.getState();
    s.setNodeResult(a, { status: "ok", df: input, log: [] });
    s.setNodeResult(b, { status: "ok", df: input, log: [] });
    s.setTargetColumns(["City"]);
    expect(usePrepFlowStore.getState().nodeResults[b]).toBeUndefined();
    s.setNodeResult(a, { status: "ok", df: input, log: [] });
    s.setNodeResult(b, { status: "ok", df: input, log: [] });
    const edge = usePrepFlowStore
      .getState()
      .graph!.edges.find((e) => e.target === b)!;
    s.removeEdge(edge.id);
    expect(usePrepFlowStore.getState().nodeResults[b]).toBeUndefined();
    s.connectEdge(edge);
    expect(usePrepFlowStore.getState().nodeResults[b]).toBeUndefined();
  });
  it("invalidates downstream results when a source is refreshed", () => {
    const { a, b } = chain();
    const s = usePrepFlowStore.getState();
    s.setNodeResult(a, { status: "ok", df: input, log: [] });
    s.setNodeResult(b, { status: "ok", df: input, log: [] });
    s.setNodeResult("source-data", {
      status: "ok",
      df: dfFromRecords([{ Income: 100 }]),
      log: [],
    });
    expect(usePrepFlowStore.getState().nodeResults[a]).toBeUndefined();
    expect(usePrepFlowStore.getState().nodeResults[b]).toBeUndefined();
  });
  it("passes the first input through a disabled step without applying its old result", async () => {
    const { a, b } = chain();
    let s = usePrepFlowStore.getState();
    s.configureNode(a, { columnStrategies: { Income: "median" } });
    s.updateNodeData(a, { enabled: false });
    s.configureNode(b, { columns: ["Income"] });
    s.setNodeResult("source-data", { status: "ok", df: input, log: [] });
    s = usePrepFlowStore.getState();
    await runGraph(s.graph!.nodes, s.graph!.edges, s.nodeResults, {
      onNodeResult: s.setNodeResult,
      onNodeStatus: (id, status) => s.updateNodeData(id, { status }),
    });
    const result = usePrepFlowStore.getState().nodeResults[a];
    expect(result?.status).toBe("ok");
    if (result?.status === "ok")
      expect(values(result.df, "Income")[4]).toBeNull();
  });
  it("runs a configured imputation/scaling chain using the same parameters as preview", async () => {
    const { a, b } = chain();
    let s = usePrepFlowStore.getState();
    s.configureNode(a, { columnStrategies: { Income: "median" } });
    s.configureNode(b, { columns: ["Income"] });
    s.setNodeResult("source-data", { status: "ok", df: input, log: [] });
    s = usePrepFlowStore.getState();
    await runGraph(s.graph!.nodes, s.graph!.edges, s.nodeResults, {
      onNodeResult: s.setNodeResult,
      onNodeStatus: (id, status) => s.updateNodeData(id, { status }),
    });
    expect(usePrepFlowStore.getState().nodeResults[b]?.status).toBe("ok");
  });
});
