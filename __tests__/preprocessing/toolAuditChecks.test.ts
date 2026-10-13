// The audit, second part: the three checks (assert not null / value range / unique), Remove constant columns, what each step says, and a check in a PrepFlow graph.
import { describe, it, expect } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { runGraph } from "../../lib/ml/preprocessing/graph/graphRunner";
import { dfFromRecords, type DataFrame } from "../../lib/ml/preprocessing/types";

const result = (id: string, df: DataFrame, params: Record<string, unknown>) => getTransform(id)!.fitTransform(df, params as never).result;
const check = (id: string, params: Record<string, unknown>) => getTransform(id)!.validateParams?.(params as never) ?? null;
const names = (df: DataFrame) => df.columns.map((c) => c.name);

describe("Checks (assert not null, value range, unique)", () => {
  it("not null counts empty text as empty, says how many, and fails a column that is not there", () => {
    const df = dfFromRecords([{ a: 1, b: "x" }, { a: null, b: "" }, { a: 3, b: null }]);
    const r = result("assert-not-null", df, { columns: ["a", "b", "ghost"], failureMode: "warn" });
    expect(r.assertionPassed).toBe(false);
    // Two rows have an empty cell somewhere in the chosen columns (rows 2 and 3), whatever the number of empty cells.
    expect(r.diagnostics).toEqual(['FAIL: "a" has 1 empty cell', 'FAIL: "b" has 2 empty cells', 'FAIL: column "ghost" is not in the table, so it cannot be checked', "2 rows break this rule now."]);
    const ok = result("assert-not-null", dfFromRecords([{ a: 1, b: "x" }]), { failureMode: "warn" });
    expect(ok.assertionPassed).toBe(true);
    expect(ok.diagnostics).toEqual(["PASS: 2 columns have no empty cells", "0 rows break this rule now."]);
  });

  it("range needs a bound, and a minimum that is not above the maximum", () => {
    expect(check("assert-range", { inclusive: true })).toMatch(/Set a minimum, a maximum, or both/);
    expect(check("assert-range", { min: 5, max: 1, inclusive: true })).toMatch(/minimum is above the maximum/);
    expect(check("assert-range", { min: 0, inclusive: true })).toBeNull();
    expect(check("assert-range", { max: 10, inclusive: true })).toBeNull();
    expect(check("assert-range", { min: 0, max: 0, inclusive: true })).toBeNull();
  });

  it("range includes or excludes the bounds, leaves empty cells alone, and names an example", () => {
    const df = dfFromRecords([{ n: 0 }, { n: 5 }, { n: 10 }, { n: null }]);
    expect(result("assert-range", df, { columns: ["n"], min: 0, max: 10, inclusive: true }).assertionPassed).toBe(true);
    const exclusive = result("assert-range", df, { columns: ["n"], min: 0, max: 10, inclusive: false });
    expect(exclusive.assertionPassed).toBe(false);
    expect(exclusive.diagnostics[0]).toBe('FAIL: "n" has 2 out-of-range value(s) (e.g. 0)');
    // The rows are counted, not the values: two rows are outside (0 and 10); and a table that holds says "0 rows".
    expect(exclusive.diagnostics[exclusive.diagnostics.length - 1]).toBe("2 rows break this rule now.");
    expect(result("assert-range", df, { columns: ["n"], min: 0, max: 10, inclusive: true }).diagnostics.pop()).toBe("0 rows break this rule now.");
  });

  it("range fails a column of text or one that is not there, instead of skipping it and passing", () => {
    const df = dfFromRecords([{ n: 1, t: "x" }]);
    const text = result("assert-range", df, { columns: ["t"], min: 0, inclusive: true });
    expect(text.assertionPassed).toBe(false);
    expect(text.diagnostics[0]).toBe('FAIL: "t" holds text, not numbers, so it cannot be checked against a range');
    expect(result("assert-range", df, { columns: ["ghost"], min: 0, inclusive: true }).diagnostics[0]).toMatch(/not in the table/);
  });

  it("unique does not count empty cells as repeats, but counts a value that is there twice", () => {
    const df = dfFromRecords([{ id: 1 }, { id: 2 }, { id: null }, { id: null }, { id: 2 }]);
    const r = result("assert-unique", df, { columns: ["id"], compoundKey: false });
    expect(r.assertionPassed).toBe(false);
    expect(r.diagnostics).toEqual(['FAIL: "id" has 1 repeated value', "1 row breaks this rule now."]);
    expect(result("assert-unique", dfFromRecords([{ id: 1 }, { id: null }, { id: null }, { id: "" }]), { columns: ["id"], compoundKey: false }).assertionPassed).toBe(true);
  });

  it("unique by a combined key: a pair that repeats fails, a row with an empty part is not a repeat", () => {
    const df = dfFromRecords([{ a: 1, b: "x" }, { a: 1, b: "y" }, { a: 1, b: "x" }, { a: 2, b: null }, { a: 2, b: null }]);
    expect(result("assert-unique", df, { columns: ["a", "b"], compoundKey: true }).diagnostics).toEqual(["FAIL: 1 repeated key across [a, b]", "1 row breaks this rule now."]);
    expect(result("assert-unique", dfFromRecords([{ a: 1, b: "x" }, { a: 1, b: "y" }, { a: 2, b: null }, { a: 2, b: null }]), { columns: ["a", "b"], compoundKey: true }).assertionPassed).toBe(true);
  });

  it("unique fails a column that is not there", () => {
    const r = result("assert-unique", dfFromRecords([{ a: 1 }]), { columns: ["a", "ghost"], compoundKey: false });
    expect(r.assertionPassed).toBe(false);
    expect(r.diagnostics).toContain('FAIL: column "ghost" is not in the table, so it cannot be checked');
  });
});

describe("Remove constant columns", () => {
  it("drops a column that holds one value (empty cells aside), keeps the ones that vary, and never drops a column it was told to keep", () => {
    const df = dfFromRecords([{ same: "x", one: 5, vary: 1, kept: "k" }, { same: "x", one: null, vary: 2, kept: "k" }, { same: "x", one: 5, vary: 3, kept: "k" }]);
    const r = result("drop-constant-columns", df, { ignoreColumns: ["kept"] });
    expect(names(r.df)).toEqual(["vary", "kept"]);
    expect(r.diagnostics).toEqual(["Dropped 2 constant columns: same, one"]);
  });

  it("does not empty a table that has no rows, or one row: nothing can vary there", () => {
    const empty = { rowCount: 0, columns: [{ name: "a", type: "string" as const, values: [] }, { name: "b", type: "float64" as const, values: [] }] };
    const none = result("drop-constant-columns", empty, {});
    expect(names(none.df)).toEqual(["a", "b"]);
    expect(none.diagnostics[0]).toMatch(/takes at least 2 to tell/);
    expect(names(result("drop-constant-columns", dfFromRecords([{ a: 1, b: "x" }]), {}).df)).toEqual(["a", "b"]);
  });
});

describe("What each step says, kept with its step", () => {
  it("the runner returns each step's messages by step id, and marks a check that did not hold", async () => {
    const df = dfFromRecords([{ a: 1, b: null }, { a: 2, b: null }]);
    const pipeline = {
      id: "p", name: "p", version: 1, createdAt: 0, updatedAt: 0, fittedStates: {},
      steps: [
        { id: "s1", transformId: "drop-empty-records", params: { direction: "columns", threshold: 1 }, enabled: true },
        { id: "s2", transformId: "assert-not-null", params: { columns: ["a", "zzz"], failureMode: "warn" }, enabled: true },
        { id: "s3", transformId: "round-numbers", params: { columns: ["a"], decimals: 0 }, enabled: false },
      ],
    };
    const run = await PipelineRunner.fitTransform(pipeline as never, df, { strict: true });
    expect(run.stepNotes!.s1).toEqual({ messages: ["Dropped 1 empty column: b"] });
    expect(run.stepNotes!.s2.assertionPassed).toBe(false);
    expect(run.stepNotes!.s2.messages.join(" ")).toMatch(/"zzz" is not in the table/);
    expect(run.stepNotes!.s3).toBeUndefined();
    expect(run.failedStepId).toBeUndefined();
  });
});

describe("A check in a PrepFlow graph", () => {
  async function statusesFor(failureMode: string) {
    const nodes = [
      { id: "src", type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "d", datasetName: "d" } },
      { id: "check", type: "default", position: { x: 0, y: 0 }, data: { kind: "step", transformId: "assert-not-null", params: { columns: ["a"], failureMode }, enabled: true, status: "configured" } },
    ];
    const statuses: string[] = [];
    await runGraph(nodes as never, [{ id: "e", source: "src", target: "check" }], { src: { status: "ok", df: dfFromRecords([{ a: 1 }, { a: null }]), log: [] } }, { onNodeResult: () => {}, onNodeStatus: (_id, status) => statuses.push(status) });
    return statuses;
  }

  it("set to warn, it shows what it found and the graph goes on", async () => {
    expect(await statusesFor("warn")).not.toContain("error");
  });

  it("set to error, it stops the graph at that step", async () => {
    expect(await statusesFor("error")).toContain("error");
  });
});
