// What a fold hands to the step in memory when it ran the step's own code and cannot make a query of the result (lib/ml/preprocessing/heldRuns.ts, D-64): the run is taken by the same step, with
// the same settings, on a table that is cell for cell the one it read, and taken once. Everything else runs the code. Plain objects stand in for the steps; the live test
// (__tests__/live/asyncStepFold.live.test.ts) holds the same to Custom Code and the language model on a real DuckDB.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOLD_MS, MAX_HELD, anyHeld, dropHeld, fitOnce, fitRecorded, holdAll, tableId, transformOnce, transformRecorded, type Ran } from "../../lib/ml/preprocessing/heldRuns";
import type { DataFrame, Transform, TransformResult } from "../../lib/ml/preprocessing/types";

const frame = (values: (number | string | boolean | null)[], extra: Partial<DataFrame> = {}): DataFrame => ({ columns: [{ name: "x", type: "float64", values }], rowCount: values.length, ...extra });

interface Counted {
  t: Transform;
  fits: () => number;
  applies: () => number;
}

/** A step with an asynchronous fit and transform that counts how often each ran. */
function counted(id = "step", fail?: string): Counted {
  let fits = 0;
  let applies = 0;
  const t = {
    id,
    async fitAsync(df: DataFrame) {
      fits++;
      if (fail) throw new Error(fail);
      return { result: { df, diagnostics: [`fit ${fits}`] } as TransformResult, state: { fits } };
    },
    async transformAsync(df: DataFrame) {
      applies++;
      if (fail) throw new Error(fail);
      return { df, diagnostics: [`apply ${applies}`] } as TransformResult;
    },
  } as unknown as Transform;
  return { t, fits: () => fits, applies: () => applies };
}

beforeEach(() => dropHeld());
afterEach(() => {
  dropHeld();
  vi.useRealTimers();
});

describe("a run a fold made is the step in memory's, once", () => {
  it("is taken by the same step, settings and table, and not run again", async () => {
    const s = counted();
    const ran: Ran[] = [];
    const made = await fitRecorded(s.t, frame([1, 2, null]), { a: 1, b: [1, 2] }, ran);
    expect(s.fits()).toBe(1);
    holdAll(ran);
    // the settings written in another order are the same settings; the table is the same table, another object
    const taken = await fitOnce(s.t, frame([1, 2, null]), { b: [1, 2], a: 1 });
    expect(s.fits(), "not run again").toBe(1);
    expect(taken.result).toBe(made.result);
    expect(taken.state).toBe(made.state);
    // once
    await fitOnce(s.t, frame([1, 2, null]), { a: 1, b: [1, 2] });
    expect(s.fits(), "the next one runs").toBe(2);
    expect(anyHeld()).toBe(false);
  });

  it("is not taken for another table, other settings, another step or the other kind of run", async () => {
    const s = counted();
    const other = counted("other");
    const ran: Ran[] = [];
    await fitRecorded(s.t, frame([1, 2, 3]), { a: 1 }, ran);
    holdAll(ran);
    for (const [why, table, params, step] of [
      ["a cell that differs", frame([1, 2, 4]), { a: 1 }, s],
      ["a cell that is empty", frame([1, 2, null]), { a: 1 }, s],
      ["a row more", frame([1, 2, 3, 3]), { a: 1 }, s],
      ["another setting", frame([1, 2, 3]), { a: 2 }, s],
      ["another step", frame([1, 2, 3]), { a: 1 }, other],
      ["metadata", frame([1, 2, 3], { metadata: { imageShape: [2, 2, 3] } }), { a: 1 }, s],
    ] as const) {
      const before = step.fits();
      await fitOnce(step.t, table, params);
      expect(step.fits(), why).toBe(before + 1);
    }
    // the held run is still there for its own table
    const before = s.fits();
    await fitOnce(s.t, frame([1, 2, 3]), { a: 1 });
    expect(s.fits(), "its own table takes it").toBe(before);
    // a run applied to a state is not a run that fitted
    const apply: Ran[] = [];
    await fitRecorded(s.t, frame([5]), {}, apply);
    holdAll(apply);
    const appliesBefore = s.applies();
    await transformOnce(s.t, frame([5]), {}, { fits: 1 });
    expect(s.applies(), "an apply is not a fit").toBe(appliesBefore + 1);
  });

  it("tells numbers apart that a text of them would not: a negative zero, a NaN, a number and its text", async () => {
    expect(tableId(frame([0]))).not.toBe(tableId(frame([-0])));
    expect(tableId(frame([Number.NaN]))).not.toBe(tableId(frame([null])));
    expect(tableId(frame([1]))).not.toBe(tableId(frame(["1"])));
    expect(tableId(frame([true]))).not.toBe(tableId(frame([false])));
    expect(tableId(frame(["", null]))).not.toBe(tableId(frame([null, ""])));
    expect(tableId(frame([1, 2]))).toBe(tableId(frame([1, 2])));
    // a column's name and type, and the order of the columns
    const a: DataFrame = { columns: [{ name: "a", type: "float64", values: [1] }, { name: "b", type: "float64", values: [2] }], rowCount: 1 };
    const swapped: DataFrame = { columns: [a.columns[1], a.columns[0]], rowCount: 1 };
    const renamed: DataFrame = { columns: [{ ...a.columns[0], name: "c" }, a.columns[1]], rowCount: 1 };
    const retyped: DataFrame = { columns: [{ ...a.columns[0], type: "int64" }, a.columns[1]], rowCount: 1 };
    expect(new Set([a, swapped, renamed, retyped].map(tableId)).size).toBe(4);
  });

  it("hands an error over as the error: the step in memory throws it and does not run the code again", async () => {
    const s = counted("fails", "no good");
    const ran: Ran[] = [];
    await expect(fitRecorded(s.t, frame([1]), {}, ran)).rejects.toThrow("no good");
    expect(ran).toHaveLength(1);
    holdAll(ran);
    await expect(fitOnce(s.t, frame([1]), {})).rejects.toThrow("no good");
    expect(s.fits(), "one run").toBe(1);
    await expect(fitOnce(s.t, frame([1]), {})).rejects.toThrow("no good");
    expect(s.fits(), "once only").toBe(2);
  });

  it("a step applied to a state is held under the state: the same state takes it, another does not", async () => {
    const s = counted();
    const ran: Ran[] = [];
    const result = await transformRecorded(s.t, frame([1, 2]), { a: 1 }, { size: 3, names: ["p", "q"] }, ran);
    holdAll(ran);
    await transformOnce(s.t, frame([1, 2]), { a: 1 }, { size: 4, names: ["p", "q"] });
    expect(s.applies(), "another state runs").toBe(2);
    const taken = await transformOnce(s.t, frame([1, 2]), { a: 1 }, { names: ["p", "q"], size: 3 });
    expect(s.applies(), "the same state, its keys in another order, takes the run").toBe(2);
    expect(taken).toBe(result);
  });

  it("is dropped after a minute, and only a few are held at once, the oldest dropped", async () => {
    vi.useFakeTimers();
    const s = counted();
    const ran: Ran[] = [];
    await fitRecorded(s.t, frame([1]), {}, ran);
    holdAll(ran);
    expect(anyHeld()).toBe(true);
    vi.advanceTimersByTime(HOLD_MS + 1);
    expect(anyHeld(), "a minute is as long as it is held").toBe(false);
    await fitOnce(s.t, frame([1]), {});
    expect(s.fits(), "so the step ran").toBe(2);

    const many: Ran[] = [];
    for (let i = 0; i <= MAX_HELD; i++) await fitRecorded(s.t, frame([i]), { i }, many);
    holdAll(many);
    const before = s.fits();
    await fitOnce(s.t, frame([0]), { i: 0 });
    expect(s.fits(), "the oldest of more than the most was dropped").toBe(before + 1);
    await fitOnce(s.t, frame([MAX_HELD]), { i: MAX_HELD });
    expect(s.fits(), "the newest is held").toBe(before + 1);
  });

  it("is worked out before the step runs: a step that changes the table it is given does not change what it is held under", async () => {
    const t = {
      id: "greedy",
      async fitAsync(df: DataFrame) {
        df.columns[0].values[0] = 99;
        return { result: { df, diagnostics: [] } as TransformResult, state: {} };
      },
    } as unknown as Transform;
    const ran: Ran[] = [];
    await fitRecorded(t, frame([1, 2]), {}, ran);
    holdAll(ran);
    let fits = 0;
    const counting = { ...t, async fitAsync(df: DataFrame) { fits++; return { result: { df, diagnostics: [] } as TransformResult, state: {} }; } } as unknown as Transform;
    await fitOnce(counting, frame([1, 2]), {});
    expect(fits, "the table the step read is the table it is held under").toBe(0);
  });
});
