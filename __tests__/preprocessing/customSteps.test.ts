// Steps a person writes: what a definition must be, how its settings become a form and code's arguments, and what the step does when it runs, on real Python and real JavaScript: stateless and
// learning steps, rows and columns added and taken away, checks that fail the run, errors in the code, training-only steps, two tables, the graph runner, and keeping them in the project.
import "fake-indexeddb/auto";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { setCustomSourceRunner } from "../../lib/ml/preprocessing/customSteps/runtime";
import { buildCustomTransform } from "../../lib/ml/preprocessing/customSteps/transform";
import { ensureCustomStepsRegistered, registerCustomSteps, useCustomSteps } from "../../lib/ml/preprocessing/customSteps/store";
import { CUSTOM_STEP_TEMPLATES } from "../../lib/ml/preprocessing/customSteps/templates";
import { paramsForCode, paramsProblem, paramsSchemaOf, parseShared, toShared, validateDefinition, type CustomStepDefinition } from "../../lib/ml/preprocessing/customSteps/types";
import { runGraph } from "../../lib/ml/preprocessing/graph/graphRunner";
import type { NodeResult, PrepFlowNode } from "../../lib/ml/preprocessing/graph/types";
import { customTransformIds, getTransform } from "../../lib/ml/preprocessing/registry";
import { getTransformsForSurface } from "../../lib/ml/preprocessing/surfaces";
import { presentationFor } from "../../lib/ml/preprocessing/nodePresentation";
import { dfFromRecords, dfToRecords, type DataFrame } from "../../lib/ml/preprocessing/types";
import * as projectStore from "../../lib/project-store";
import { installLocalStorageShim } from "../helpers/localStorageShim";
import { pythonHas, realRunner } from "../helpers/customStepRunner";

const step = (patch: Partial<CustomStepDefinition> & Pick<CustomStepDefinition, "code" | "language">): CustomStepDefinition => ({
  id: "user-test",
  name: "Test step",
  description: "",
  params: [],
  learns: false,
  twoInputs: false,
  trainingOnly: false,
  version: 1,
  createdAt: 0,
  updatedAt: 0,
  ...patch,
});

const table = (): DataFrame =>
  dfFromRecords([
    { id: 1, height: 150, group: "a" },
    { id: 2, height: 160, group: "b" },
    { id: 3, height: 170, group: "a" },
    { id: 4, height: 180, group: "b" },
  ]);

const rowsOf = (df: DataFrame) => dfToRecords(df);

beforeAll(() => installLocalStorageShim());
beforeEach(() => setCustomSourceRunner(realRunner));
afterEach(() => {
  setCustomSourceRunner(null);
  registerCustomSteps([]);
});

describe("what a definition must be", () => {
  const ok = step({ language: "python", code: "def transform(df, params):\n    return df\n" });

  it("accepts a plain step and says what is wrong with the others", () => {
    expect(validateDefinition(ok)).toBeNull();
    expect(validateDefinition({ ...ok, name: " " })).toMatch(/name/);
    expect(validateDefinition({ ...ok, code: "x = 1" })).toMatch(/function named transform/);
    expect(validateDefinition({ ...ok, learns: true })).toMatch(/function named fit/);
    expect(validateDefinition({ ...ok, code: `${ok.code}\ndef fit(df, params):\n    return 1\n` })).toMatch(/not set to learn/);
    expect(validateDefinition({ ...ok, trainingOnly: true, twoInputs: true })).toMatch(/one table/);
    expect(validateDefinition({ ...ok, params: [{ key: "df", label: "x", type: "text" }] })).toMatch(/used by the code around yours/);
    expect(validateDefinition({ ...ok, params: [{ key: "a", label: "A", type: "text" }, { key: "a", label: "B", type: "text" }] })).toMatch(/Two settings/);
    expect(validateDefinition({ ...ok, params: [{ key: "1bad", label: "A", type: "text" }] })).toMatch(/letters, digits/);
    expect(validateDefinition({ ...ok, params: [{ key: "mode", label: "Mode", type: "choice", options: [{ value: "a", label: "A" }] }] })).toMatch(/at least two options/);
    expect(validateDefinition({ ...ok, params: [{ key: "n", label: "N", type: "number", min: 5, max: 1 }] })).toMatch(/smallest value above its largest/);
  });

  it("knows a JavaScript function declared either way", () => {
    expect(validateDefinition(step({ language: "javascript", code: "function transform(df) { return df; }" }))).toBeNull();
    expect(validateDefinition(step({ language: "javascript", code: "const transform = (df) => df;" }))).toBeNull();
    expect(validateDefinition(step({ language: "javascript", code: "const x = 1;" }))).toMatch(/transform/);
  });
});

describe("settings", () => {
  const def = step({
    language: "python",
    code: "def transform(df, params):\n    return df\n",
    params: [
      { key: "factor", label: "Factor", type: "number", default: 2, min: 0, max: 10 },
      { key: "label", label: "Label", type: "text", default: "x" },
      { key: "keep", label: "Keep", type: "boolean", default: true },
      { key: "how", label: "How", type: "choice", options: [{ value: "mean", label: "Mean" }, { value: "median", label: "Median" }], default: "median" },
      { key: "target", label: "Column", type: "column", required: true },
      { key: "others", label: "Columns", type: "columns" },
    ],
  });

  it("make a form: one field for each, with the right kind and rules", () => {
    const schema = paramsSchemaOf(def);
    expect(Object.keys(schema.properties)).toEqual(["factor", "label", "keep", "how", "target", "others"]);
    expect(schema.properties.factor).toMatchObject({ type: "number", minimum: 0, maximum: 10, default: 2 });
    expect(schema.properties.how).toMatchObject({ type: "select", enum: ["mean", "median"], default: "median" });
    expect(schema.properties.target).toMatchObject({ type: "columns", maxColumns: 1, minColumns: 1 });
    expect(schema.required).toEqual(["target"]);
  });

  it("reach the code as plain values: a single column as a name, columns as a list", () => {
    expect(paramsForCode(def, { target: ["height"], others: ["a", "b"], factor: "3" })).toEqual({ factor: 3, label: "x", keep: true, how: "median", target: "height", others: ["a", "b"] });
    expect(paramsForCode(def, {}).target).toBeNull();
  });

  it("are checked before the step runs", () => {
    expect(paramsProblem(def, {})).toMatch(/“Column” needs a value/);
    expect(paramsProblem(def, { target: ["height"], factor: 99 })).toMatch(/at most 10/);
    expect(paramsProblem(def, { target: ["height"], how: "mode" })).toMatch(/not one of its options/);
    expect(paramsProblem(def, { target: ["height"] })).toBeNull();
  });
});

describe("a step in Python", () => {
  it("adds a column, using a setting, and may leave out the arguments it does not use", async () => {
    const t = buildCustomTransform(
      step({
        language: "python",
        code: "def transform(df, params):\n    return [{**r, 'metres': r['height'] / 100 * params['scale']} for r in df]\n",
        params: [{ key: "scale", label: "Scale", type: "number", default: 1 }],
      }),
    );
    const { result } = await t.fitAsync!(table(), { scale: 2 });
    expect(result.assertionPassed).toBeUndefined();
    expect(rowsOf(result.df).map((r) => r.metres)).toEqual([3, 3.2, 3.4, 3.6]);
    expect(result.df.columns.map((c) => c.name)).toEqual(["id", "height", "group", "metres"]);
    // With only the table asked for.
    const bare = buildCustomTransform(step({ language: "python", code: "def transform(df):\n    return [r for r in df if r['height'] > 155]\n" }));
    expect((await bare.fitAsync!(table(), {})).result.df.rowCount).toBe(3);
  });

  it("takes rows away, adds rows, and drops a column: the table may come back any shape", async () => {
    const t = buildCustomTransform(step({ language: "python", code: "def transform(df, params):\n    rows = [{'id': r['id'], 'group': r['group']} for r in df if r['group'] == 'a']\n    return rows + rows\n" }));
    const { result } = await t.fitAsync!(table(), {});
    expect(result.df.rowCount).toBe(4);
    expect(result.df.columns.map((c) => c.name)).toEqual(["id", "group"]);
  });

  it("learns from the rows, remembers it, and applies what it learned to rows it has not seen", async () => {
    const t = buildCustomTransform(
      step({
        language: "python",
        learns: true,
        code: [
          "def fit(df, params):",
          "    values = [r['height'] for r in df]",
          "    return {'mean': sum(values) / len(values)}",
          "",
          "def transform(df, params, state):",
          "    return [{**r, 'centred': r['height'] - state['mean']} for r in df]",
        ].join("\n"),
      }),
    );
    const fitted = await t.fitAsync!(table(), {});
    expect(fitted.state).toEqual({ learned: { mean: 165 } });
    expect(rowsOf(fitted.result.df).map((r) => r.centred)).toEqual([-15, -5, 5, 15]);
    expect(t.describeFit!(fitted.state)).toContain("165");
    // New rows, later: the remembered mean is used, not a new one.
    const later = await t.transformAsync!(dfFromRecords([{ id: 9, height: 200, group: "a" }]), {}, fitted.state);
    expect(rowsOf(later.df)[0].centred).toBe(35);
  });

  it("learns from the training rows of a split table and is applied to every row", async () => {
    const t = buildCustomTransform(
      step({
        language: "python",
        learns: true,
        code: "def fit(df, params):\n    return sum(r['height'] for r in df) / len(df)\n\ndef transform(df, params, state):\n    return [{**r, 'centred': r['height'] - state} for r in df]\n",
      }),
    );
    const split = dfFromRecords([
      { height: 100, split: "train" },
      { height: 200, split: "train" },
      { height: 1000, split: "test" },
    ]);
    const { result, state } = await t.fitAsync!(split, {});
    expect(state).toEqual({ learned: 150 });
    expect(rowsOf(result.df).map((r) => r.centred)).toEqual([-50, 50, 850]);
    expect(result.diagnostics.join(" ")).toMatch(/learned from the 2 train rows \(of 3\)/);
  });

  it("returns notes and a verdict: a failed check fails the step with its reasons", async () => {
    const t = buildCustomTransform(
      step({
        language: "python",
        code: "def transform(df, params):\n    bad = [r['id'] for r in df if r['height'] > 175]\n    return {'rows': df, 'notes': ['too tall: ' + str(bad)], 'passed': not bad}\n",
      }),
    );
    const { result } = await t.fitAsync!(table(), {});
    expect(result.assertionPassed).toBe(false);
    expect(result.diagnostics).toEqual(["too tall: [4]"]);
    expect(result.df.rowCount).toBe(4);
    const fine = await t.fitAsync!(dfFromRecords([{ id: 1, height: 100 }]), {});
    expect(fine.result.assertionPassed).toBe(true);
  });

  it("reports an error in the code as the step failing, with the reason, not a crash", async () => {
    const t = buildCustomTransform(step({ language: "python", code: "def transform(df, params):\n    return [r['nope'] for r in df]\n" }));
    const { result } = await t.fitAsync!(table(), {});
    expect(result.assertionPassed).toBe(false);
    expect(result.diagnostics[0]).toMatch(/“Test step” stopped with an error: KeyError/);
    const nothing = buildCustomTransform(step({ language: "python", code: "def transform(df, params):\n    pass\n" }));
    expect((await nothing.fitAsync!(table(), {})).result.diagnostics[0]).toMatch(/returned nothing/);
  });

  it.skipIf(!pythonHas("pandas"))("takes and gives a pandas DataFrame when the code uses one, with dates and missing values", async () => {
    const t = buildCustomTransform(
      step({
        language: "python",
        code: "import pandas as pd\n\ndef transform(df, params):\n    frame = pd.DataFrame(df)\n    frame['when'] = pd.to_datetime('2026-01-01')\n    frame['ratio'] = frame['height'] / frame['id'].where(frame['id'] != 2)\n    return frame\n",
      }),
    );
    const { result } = await t.fitAsync!(table(), {});
    const rows = rowsOf(result.df);
    expect(String(rows[0].when)).toContain("2026-01-01");
    expect(rows[1].ratio).toBeNull();
    expect(rows[0].ratio).toBe(150);
  });
});

describe("a step in JavaScript", () => {
  it("does the same: a learning step with settings", async () => {
    const t = buildCustomTransform(
      step({
        language: "javascript",
        learns: true,
        params: [{ key: "target", label: "Column", type: "column", required: true }],
        code: [
          "function fit(df, params) {",
          "  const values = df.map((r) => r[params.target]);",
          "  const mean = values.reduce((a, b) => a + b, 0) / values.length;",
          "  const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);",
          "  return { mean, sd };",
          "}",
          "function transform(df, params, state) {",
          "  return df.map((r) => ({ ...r, z: (r[params.target] - state.mean) / state.sd }));",
          "}",
        ].join("\n"),
      }),
    );
    const fitted = await t.fitAsync!(table(), { target: ["height"] });
    const z = rowsOf(fitted.result.df).map((r) => r.z as number);
    expect(z[0]).toBeCloseTo(-1.3416, 3);
    expect(z[3]).toBeCloseTo(1.3416, 3);
    expect((fitted.state as { learned: { mean: number } }).learned.mean).toBe(165);
    const later = await t.transformAsync!(dfFromRecords([{ height: 165 }]), { target: ["height"] }, fitted.state);
    expect(rowsOf(later.df)[0].z).toBe(0);
  });

  it("gives notes and fails a check, and reports a thrown error", async () => {
    const check = buildCustomTransform(step({ language: "javascript", code: "function transform(df) { return { rows: df, notes: ['checked ' + df.length], passed: df.length > 10 }; }" }));
    const failed = (await check.fitAsync!(table(), {})).result;
    expect(failed.assertionPassed).toBe(false);
    expect(failed.diagnostics).toEqual(["checked 4"]);
    const broken = buildCustomTransform(step({ language: "javascript", code: "function transform(df) { throw new Error('boom'); }" }));
    expect((await broken.fitAsync!(table(), {})).result.diagnostics[0]).toMatch(/stopped with an error: boom/);
    const wrong = buildCustomTransform(step({ language: "javascript", code: "function transform(df) { return 5; }" }));
    expect((await wrong.fitAsync!(table(), {})).result.diagnostics[0]).toMatch(/must return the rows/);
  });
});

describe("training only, and two tables", () => {
  it("a training-only step works on the training rows and does nothing when the model is used", async () => {
    const t = buildCustomTransform(step({ language: "python", trainingOnly: true, code: "def transform(df, params):\n    return df + df\n" }));
    expect(t.trainingOnly).toBe(true);
    expect(t.resamplesRows).toBe(true);
    const used = await t.transformAsync!(table(), {}, {});
    expect(used.df.rowCount).toBe(4);
    expect(used.diagnostics[0]).toMatch(/training-only/);
  });

  it("a step that takes two tables gets the second as `other`", async () => {
    const t = buildCustomTransform(
      step({
        language: "python",
        twoInputs: true,
        code: "def transform(df, other, params):\n    names = {r['group']: r['name'] for r in other}\n    return [{**r, 'group_name': names.get(r['group'])} for r in df]\n",
      }),
    );
    expect(t.multiInput).toBe(true);
    const other = dfFromRecords([{ group: "a", name: "Alpha" }, { group: "b", name: "Beta" }]);
    const { result } = await t.fitMultiAsync!([table(), other], {});
    expect(rowsOf(result.df).map((r) => r.group_name)).toEqual(["Alpha", "Beta", "Alpha", "Beta"]);
    expect((await t.transformMultiAsync!([table(), other], {}, {})).df.rowCount).toBe(4);
  });

  it("refuses a table too big to send, with a way out", async () => {
    const t = buildCustomTransform(step({ language: "python", code: "def transform(df):\n    return df\n" }));
    const big = { rowCount: 600_000, columns: [{ name: "x", type: "float64" as const, values: [] }] } as unknown as DataFrame;
    const { result } = await t.fitAsync!(big, {});
    expect(result.assertionPassed).toBe(false);
    expect(result.diagnostics[0]).toMatch(/600,000 rows/);
  });
});

describe("in PrepFlow", () => {
  const source = (): PrepFlowNode => ({ id: "src", type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "d", datasetName: "d" } }) as PrepFlowNode;

  it("is in the registry and the palette, as its own group, and presents as written", () => {
    registerCustomSteps([step({ id: "user-ratio", name: "Height ratio", description: "Divides.", language: "python", code: "def transform(df):\n    return df\n" })]);
    expect(customTransformIds()).toEqual(["user-ratio"]);
    expect(getTransform("user-ratio")?.category).toBe("custom");
    expect(getTransformsForSurface("prepflow").map((t) => t.id)).toContain("user-ratio");
    expect(getTransformsForSurface("dataHub").map((t) => t.id)).not.toContain("user-ratio");
    expect(presentationFor(getTransform("user-ratio")!).group).toBe("Your steps");
    // Replaced when edited, dropped when removed, never touching a built-in.
    registerCustomSteps([step({ id: "user-ratio", name: "Height ratio 2", language: "python", code: "def transform(df):\n    return df\n" })]);
    expect(getTransform("user-ratio")?.name).toBe("Height ratio 2");
    registerCustomSteps([]);
    expect(getTransform("user-ratio")).toBeUndefined();
    expect(getTransform("signal-filter")).toBeDefined();
  });

  it("runs in a flow after a source, and its failure fails the node", async () => {
    registerCustomSteps([
      step({ id: "user-double", name: "Double", language: "python", code: "def transform(df):\n    return [{**r, 'twice': r['height'] * 2} for r in df]\n" }),
      step({ id: "user-broken", name: "Broken", language: "python", code: "def transform(df):\n    raise ValueError('nope')\n" }),
    ]);
    const nodes: PrepFlowNode[] = [
      source(),
      { id: "a", type: "default", position: { x: 1, y: 0 }, data: { kind: "step", transformId: "user-double", params: {}, enabled: true, status: "configured" } } as PrepFlowNode,
      { id: "b", type: "default", position: { x: 2, y: 0 }, data: { kind: "step", transformId: "user-broken", params: {}, enabled: true, status: "configured" } } as PrepFlowNode,
    ];
    const edges = [{ id: "e1", source: "src", target: "a" }, { id: "e2", source: "a", target: "b" }];
    const results: Record<string, NodeResult> = { src: { status: "ok", df: table(), log: [] } };
    await runGraph(nodes, edges, results, { onNodeResult: (id, r) => void (results[id] = r), onNodeStatus: () => {} });
    expect(results.a.status).toBe("ok");
    if (results.a.status === "ok") expect(rowsOf(results.a.df).map((r) => r.twice)).toEqual([300, 320, 340, 360]);
    expect(results.b.status).toBe("error");
    if (results.b.status === "error") expect(results.b.error).toMatch(/ValueError: nope/);
  });
});

describe("kept in the project", () => {
  const valid = (name: string) => ({ id: `user-${name.toLowerCase()}`, name, description: "d", language: "python" as const, code: "def transform(df):\n    return df\n", params: [], learns: false, twoInputs: false, trainingOnly: false });

  it("saves, edits, renames without losing its id, duplicates, deletes, and is there after the project is opened again", async () => {
    installLocalStorageShim();
    await projectStore.initProjectStore();
    projectStore.ensureProject("user-p1", "p1");
    projectStore.ensureProject("user-p2", "p2");
    const store = useCustomSteps.getState();
    await store.load("user-p1");
    expect(await useCustomSteps.getState().save(valid("Alpha"))).toBeNull();
    expect(getTransform("user-alpha")).toBeDefined();
    expect(useCustomSteps.getState().steps[0].version).toBe(1);

    // Edited: same id, version counted up, the registry has the new code.
    expect(await useCustomSteps.getState().save({ ...valid("Alpha"), name: "Alpha renamed", code: "def transform(df):\n    return []\n" })).toBeNull();
    expect(useCustomSteps.getState().steps).toHaveLength(1);
    expect(useCustomSteps.getState().steps[0]).toMatchObject({ id: "user-alpha", name: "Alpha renamed", version: 2 });

    // A name already used, an invalid step.
    expect(await useCustomSteps.getState().save({ ...valid("Other"), name: "alpha renamed" })).toMatch(/Another of your steps/);
    expect(await useCustomSteps.getState().save({ ...valid("Bad"), code: "x = 1" })).toMatch(/function named transform/);

    expect(await useCustomSteps.getState().duplicate("user-alpha")).toBeNull();
    expect(useCustomSteps.getState().steps.map((s) => s.name)).toEqual(["Alpha renamed", "Alpha renamed copy"]);

    // Another project has none of them, and takes them out of the registry.
    await useCustomSteps.getState().load("user-p2");
    expect(useCustomSteps.getState().steps).toEqual([]);
    expect(customTransformIds()).toEqual([]);
    await useCustomSteps.getState().load("user-p1");
    expect(customTransformIds().sort()).toEqual(["user-alpha", "user-alpha-renamed-copy"]);

    await useCustomSteps.getState().remove("user-alpha");
    expect(getTransform("user-alpha")).toBeUndefined();
    expect(useCustomSteps.getState().steps.map((s) => s.id)).toEqual(["user-alpha-renamed-copy"]);
  });

  it("is shared as a file and read back, in this project or another, with a free id and name", async () => {
    installLocalStorageShim();
    await projectStore.initProjectStore();
    projectStore.ensureProject("user-p3", "p3");
    await useCustomSteps.getState().load("user-p3");
    await useCustomSteps.getState().save({ ...valid("Shared"), params: [{ key: "n", label: "N", type: "number", default: 3 }] });
    const text = useCustomSteps.getState().exportText("user-shared")!;
    expect(JSON.parse(text)).toMatchObject({ kind: "dlway-custom-step", version: 1, step: { id: "user-shared", name: "Shared" } });
    expect(JSON.parse(text).step).not.toHaveProperty("updatedAt");

    const again = await useCustomSteps.getState().importText(text);
    expect(again).toEqual({ ok: true, id: "user-shared-2" });
    expect(useCustomSteps.getState().steps.map((s) => s.name)).toEqual(["Shared", "Shared (2)"]);
    expect(parseShared("not json")).toMatchObject({ ok: false });
    expect(parseShared(JSON.stringify({ kind: "other" }))).toMatchObject({ ok: false, message: expect.stringMatching(/not a DLWAY step/) });
    expect(parseShared(JSON.stringify({ ...toShared({ ...valid("X"), version: 1, createdAt: 0, updatedAt: 0 }), step: { ...valid("X"), code: "x" } }))).toMatchObject({ ok: false });
  });
});

describe("the examples a new step starts from", () => {
  const sample = dfFromRecords([
    { id: 1, height: 150, weight: 52, group: "a", label: "low" },
    { id: 2, height: 160, weight: 61, group: "b", label: "low" },
    { id: 3, height: 170, weight: null, group: "a", label: "high" },
    { id: 4, height: 180, weight: 90, group: "b", label: "high" },
    { id: 5, height: 190, weight: 99, group: "a", label: "high" },
  ]);
  const other = dfFromRecords([{ group: "a", name: "Alpha" }, { group: "b", name: "Beta" }]);
  const chosen = (key: string): string => ({ key: "group", value: "name", target: "label" })[key as "key"] ?? "height";

  for (const template of CUSTOM_STEP_TEMPLATES) {
    for (const language of ["python", "javascript"] as const) {
      it(`${template.title}, in ${language}, is a valid step and runs on a table`, async () => {
        const start = template[language];
        const def = { ...start, id: "user-example", version: 1, createdAt: 0, updatedAt: 0 };
        expect(validateDefinition(def)).toBeNull();
        const values = Object.fromEntries(def.params.filter((p) => p.type === "column" || p.type === "columns").map((p) => [p.key, [chosen(p.key)]]));
        const t = buildCustomTransform(def);
        const { result } = def.twoInputs ? await t.fitMultiAsync!([sample, other], values) : await t.fitAsync!(sample, values);
        expect(result.assertionPassed, result.diagnostics.join(" ")).not.toBe(false);
        expect(result.df.rowCount).toBeGreaterThan(0);
      });
    }
  }

  it("the check example fails on a column with missing values and says where", async () => {
    const def = { ...CUSTOM_STEP_TEMPLATES.find((t) => t.id === "check")!.python, id: "user-example", version: 1, createdAt: 0, updatedAt: 0 };
    const { result } = await buildCustomTransform(def).fitAsync!(sample, { column: ["weight"] });
    expect(result.assertionPassed).toBe(false);
    expect(result.diagnostics[0]).toMatch(/1 rows have no value in weight \(first: row 3\)/);
  });

  it("the learned scaler example gives a column of mean 0 and spread 1, and the same numbers in both languages", async () => {
    const results: number[][] = [];
    for (const language of ["python", "javascript"] as const) {
      const def = { ...CUSTOM_STEP_TEMPLATES.find((t) => t.id === "learned-scaler")![language], id: "user-example", version: 1, createdAt: 0, updatedAt: 0 };
      const { result } = await buildCustomTransform(def).fitAsync!(sample, { column: ["height"] });
      results.push(rowsOf(result.df).map((r) => r.height as number));
    }
    expect(results[0].reduce((a, b) => a + b, 0)).toBeCloseTo(0, 9);
    results[0].forEach((v, i) => expect(v).toBeCloseTo(results[1][i], 9));
  });
});

describe("a project's steps reach a run that never opened the editor", () => {
  it("are put in the registry from storage by ensureCustomStepsRegistered", async () => {
    installLocalStorageShim();
    await projectStore.initProjectStore();
    projectStore.ensureProject("custom-p9", "p9");
    await useCustomSteps.getState().load("custom-p9");
    await useCustomSteps.getState().save({ id: "user-kept", name: "Kept", description: "", language: "python", code: "def transform(df):\n    return df\n", params: [], learns: false, twoInputs: false, trainingOnly: false });
    registerCustomSteps([]);
    expect(getTransform("user-kept")).toBeUndefined();
    const found = await ensureCustomStepsRegistered("custom-p9");
    expect(found.map((s) => s.id)).toEqual(["user-kept"]);
    expect(getTransform("user-kept")?.category).toBe("custom");
  });
});
