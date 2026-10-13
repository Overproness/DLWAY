// The parts of a branch that need a query engine or fine-grained checking, tested on the adapter itself: counting rows,
// each comparison, and the reasons it refuses to decide. (The routing it causes is covered in controlFlow.test.ts.)

import { describe, it, expect, vi } from "vitest";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";

vi.mock("../../../lib/pipelines/assets/resolveDatasetVersion", () => ({
  resolveDatasetVersion: async (_projectId: string, _assetId: string, policy: { versionId: string }) =>
    policy.versionId === "missing" ? { ok: false, message: "That version was deleted." } : { ok: true, version: { id: policy.versionId } },
}));
vi.mock("../../../lib/pipelines/assets/registerDatasetVersionTable", () => ({
  registerDatasetVersionTable: async () => "read_csv_auto('rows')",
}));

import { branchAdapter, compareCount, type BranchAdapterConfig, type BranchCondition, type CountOperator } from "../../../lib/pipelines/adapters/branchAdapter";

function engineCounting(rows: unknown): EngineHandle {
  return {
    query: async () => ({ columns: [{ name: "n", type: "BIGINT" }], rowCount: 1, rows: [[rows]] }),
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async () => {},
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

const dataset = (versionId = "v1", kind: ArtifactReference["kind"] = "Dataset"): ArtifactReference => ({ kind, projectId: "p", assetId: "d1", versionId });

function context(condition: BranchCondition, inputs: Record<string, ArtifactReference>, engine?: EngineHandle): ExecuteContext<BranchAdapterConfig> {
  return { projectId: "p", definitionId: "def", runId: "run", nodeId: "branch", attemptId: "a", config: { projectId: "p", condition }, inputs, runtimeServices: engine ? { engine } : {} };
}

describe("branch: counting rows", () => {
  const rowCount = (op: CountOperator, value: number): BranchCondition => ({ kind: "rowCount", op, value });

  it("compares with every operator", () => {
    expect([compareCount(5, ">=", 5), compareCount(5, ">", 5), compareCount(5, "<=", 5), compareCount(5, "<", 5), compareCount(5, "==", 5), compareCount(5, "!=", 5)]).toEqual([true, false, true, false, true, false]);
    expect([compareCount(4, ">=", 5), compareCount(6, ">", 5), compareCount(6, "<=", 5), compareCount(4, "<", 5), compareCount(4, "==", 5), compareCount(4, "!=", 5)]).toEqual([false, true, false, true, false, true]);
  });

  it("takes then when the count satisfies the condition, and says the count", async () => {
    const result = await branchAdapter.execute(context(rowCount(">=", 100), { value: dataset() }, engineCounting(250)));
    expect(result.ok).toBe(true);
    expect(Object.keys(result.outputs)).toEqual(["then"]);
    expect(result.note).toBe('Took the "then" path: 250 rows; "rows >= 100" is met.');
  });

  it("takes else when it does not", async () => {
    const result = await branchAdapter.execute(context(rowCount(">=", 100), { value: dataset() }, engineCounting(42)));
    expect(Object.keys(result.outputs)).toEqual(["else"]);
    expect(result.note).toBe('Took the "else" path: 42 rows; "rows >= 100" is not met.');
  });

  it("reads a count the engine returns as a bigint or a string", async () => {
    const big = await branchAdapter.execute(context(rowCount("==", 7), { value: dataset() }, engineCounting(BigInt(7))));
    expect(Object.keys(big.outputs)).toEqual(["then"]);
    const text = await branchAdapter.execute(context(rowCount("==", 7), { value: dataset() }, engineCounting("7")));
    expect(Object.keys(text.outputs)).toEqual(["then"]);
  });

  it("writes '1 row' for a single row and can test for an empty dataset", async () => {
    const one = await branchAdapter.execute(context(rowCount(">", 0), { value: dataset() }, engineCounting(1)));
    expect(one.note).toContain("1 row;");
    const none = await branchAdapter.execute(context(rowCount(">", 0), { value: dataset() }, engineCounting(0)));
    expect(Object.keys(none.outputs)).toEqual(["else"]);
  });

  it("counts the dataset wired to its test input when there is one, and still routes the value", async () => {
    const routed = { kind: "ModelArtifact", projectId: "p", assetId: "m1" } as ArtifactReference;
    const result = await branchAdapter.execute(context(rowCount(">=", 1), { value: routed, check: dataset() }, engineCounting(3)));
    expect(result.outputs.then).toEqual(routed);
  });

  it("refuses to count something that is not a dataset, naming which input it looked at", async () => {
    const routed = { kind: "ModelArtifact", projectId: "p", assetId: "m1" } as ArtifactReference;
    const own = await branchAdapter.execute(context(rowCount(">=", 1), { value: routed }, engineCounting(3)));
    expect(own).toMatchObject({ ok: false, reason: "A row-count condition needs a dataset to count, but the routed value is a ModelArtifact." });
    const wired = await branchAdapter.execute(context(rowCount(">=", 1), { value: dataset(), check: routed }, engineCounting(3)));
    expect(wired).toMatchObject({ ok: false, reason: 'A row-count condition needs a dataset to count, but the "test" input is a ModelArtifact.' });
  });

  it("fails with the reason when the version is gone, and when there is no engine", async () => {
    const gone = await branchAdapter.execute(context(rowCount(">=", 1), { value: dataset("missing") }, engineCounting(3)));
    expect(gone).toMatchObject({ ok: false, reason: "That version was deleted." });
    const noEngine = await branchAdapter.execute(context(rowCount(">=", 1), { value: dataset() }));
    expect(noEngine.ok).toBe(false);
  });

  it("fails when the engine returns no usable count", async () => {
    const result = await branchAdapter.execute(context(rowCount(">=", 1), { value: dataset() }, engineCounting("many")));
    expect(result).toMatchObject({ ok: false, reason: "The row count could not be read." });
  });

  it("needs a query engine only when counting rows", () => {
    const uses = branchAdapter.usesEngine as (config: unknown) => boolean;
    expect(uses({ projectId: "p", condition: { kind: "rowCount", op: ">=", value: 1 } })).toBe(true);
    expect(uses({ projectId: "p", condition: { kind: "switch", takeThen: true } })).toBe(false);
    expect(uses({ projectId: "p", condition: { kind: "metric", conditions: [] } })).toBe(false);
  });
});

describe("branch: settings", () => {
  it("has nothing to route without its value input", async () => {
    const result = await branchAdapter.execute(context({ kind: "switch", takeThen: true }, {}));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("nothing to route");
  });

  it("refuses settings that make no sense", async () => {
    const bad = async (condition: unknown) => (await branchAdapter.validate({ projectId: "p", condition } as BranchAdapterConfig)).ok;
    expect(await bad({ kind: "rowCount", op: ">=", value: -1 })).toBe(false);
    expect(await bad({ kind: "rowCount", op: ">=", value: 1.5 })).toBe(false);
    expect(await bad({ kind: "rowCount", op: "between", value: 1 })).toBe(false);
    expect(await bad({ kind: "metric", conditions: [] })).toBe(false);
    expect(await bad({ kind: "metric", conditions: [{ metric: "accuracy", op: ">=", value: 0.9, against: "baseline" }] })).toBe(false); // baselines belong to a quality gate
    expect(await bad({ kind: "switch", takeThen: "yes" })).toBe(false);
    expect(await bad({ kind: "switch", takeThen: false })).toBe(true);
    expect(await bad({ kind: "rowCount", op: "!=", value: 0 })).toBe(true);
  });
});
