// Opt-in: the outlier steps (Outlier Detection, Outlier Treatment) and the encoders that learn from a target (Weight of Evidence, Target / Mean encoding) fold into SQL
// (lib/dataHub/transform/foldFit.ts) and give the table, the notes and the fitted state of the steps in memory, on a REAL DuckDB. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { foldTypedStep } from "../../lib/dataHub/transform/compileTypedSql";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { equalFold, foldTable, pipelineOf, sameFrame, sameState, staysInMemory, step, type ColumnSpec } from "../helpers/foldParity";
import type { CellValue } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

const COLUMNS: ColumnSpec[] = [
  { name: "id", sql: "INTEGER", type: "int64" },
  { name: "x", sql: "DOUBLE", type: "float64" },
  { name: "y", sql: "DOUBLE", type: "float64" },
  { name: "n", sql: "INTEGER", type: "int64" },
  { name: "price", sql: "DECIMAL(12,2)", type: "float64" },
  { name: "grp", sql: "VARCHAR", type: "string" },
  { name: "flag", sql: "BOOLEAN", type: "boolean" },
  { name: "t", sql: "INTEGER", type: "int64" },
  { name: "tf", sql: "DOUBLE", type: "float64" },
  { name: "tb", sql: "BOOLEAN", type: "boolean" },
  { name: "ts", sql: "VARCHAR", type: "string" },
  { name: "split", sql: "VARCHAR", type: "string" },
];

const GROUPS = ["a", "b", "c", "d", null, "e", ""];
// 40 rows: mostly modest numbers, a few far out (high and low), empty cells here and there, a column of one value, categories of several sizes, a 0/1 target with empty cells.
function rows(split: boolean): CellValue[][] {
  return Array.from({ length: 40 }, (_, i) => {
    const out = i === 7 ? 500 : i === 21 ? -400 : i === 33 ? 250 : null;
    const x = i % 11 === 5 ? null : out ?? 10 + ((i * 7) % 13) + (i % 3) * 0.25;
    const y = i === 12 ? 9000 : i % 9 === 4 ? null : 100 + ((i * 17) % 29);
    const n = i % 13 === 3 ? null : i === 30 ? 1000 : (i * 5) % 17;
    const price = i % 10 === 9 ? null : i === 2 ? 9999.99 : ((i * 37) % 200) / 4;
    const grp = GROUPS[(i * 3) % GROUPS.length];
    const flag = i % 8 === 2 ? null : i % 3 === 0;
    const t = i % 12 === 11 ? null : (i * 5) % 7 < 3 ? 1 : 0;
    const tf = i % 12 === 11 ? null : (i * 5) % 7 < 3 ? 1 : (i * 3) % 5 / 10;
    const tb = i % 12 === 11 ? null : (i * 5) % 7 < 3;
    const ts = i % 2 === 0 ? "1" : "0";
    const part = !split ? null : i % 5 === 3 ? "val" : i % 5 === 4 ? "test" : "train";
    return [i, x, y, n, price, grp, flag, t, tf, tb, ts, part];
  });
}
const NO_SPLIT_COLUMNS = COLUMNS.filter((c) => c.name !== "split");
const noSplit = (data: CellValue[][]): CellValue[][] => data.map((r) => r.slice(0, -1));

// Fewer than ten numbers: Outlier Detection reads the median and the median absolute deviation.
const FEW: CellValue[][] = [10, 11, 9, 12, 10.5, 11.5, 300, 10, 9.5].map((x, i) => [i, x, 5, 1, 1, "a", true, 1, 1, true, "1", null]);
const SAME: CellValue[][] = Array.from({ length: 12 }, (_, i) => [i, 5, 5, 5, 5, "a", true, 1, 1, true, "1", null]);

describe.skipIf(!DUCKDB_ENABLED)("the outlier steps and the target encoders fold into SQL", { timeout: 480_000 }, () => {
  it("outlier detection: z-score and IQR, flagged or removed, every column or chosen ones, with and without a split", async () => {
    const engine = await realEngine();
    const tables = {
      plain: await foldTable(engine, NO_SPLIT_COLUMNS, noSplit(rows(false))),
      split: await foldTable(engine, COLUMNS, rows(true)),
      few: await foldTable(engine, COLUMNS, FEW),
      same: await foldTable(engine, COLUMNS, SAME),
    };
    for (const [name, t] of Object.entries(tables)) {
      for (const method of ["zscore", "iqr"]) {
        for (const mode of ["flag", "remove"]) {
          for (const threshold of [1, 2, 3]) {
            await equalFold(engine, t, "outlier-flag", { method, mode, threshold }, `${name} ${method} ${mode} ${threshold}`, { notes: true, state: true });
          }
          await equalFold(engine, t, "outlier-flag", { method, mode, threshold: 1.5, columns: ["x", "price"] }, `${name} ${method} ${mode} x and price`, { notes: true, state: true });
          await equalFold(engine, t, "outlier-flag", { method, mode, threshold: 2, columns: ["nope", "n"] }, `${name} ${method} ${mode} a column that is not there`, { notes: true, state: true });
        }
      }
    }
    await staysInMemory(engine, tables.plain, "outlier-flag", { method: "zscore", mode: "flag", threshold: 2, columns: ["grp"] }, "a text column");
    await staysInMemory(engine, tables.plain, "outlier-flag", { method: "mad", mode: "flag", threshold: 2 }, "another method");
    await staysInMemory(engine, tables.plain, "outlier-flag", { method: "zscore", mode: "flag", threshold: "2" }, "a threshold that is text");
  });

  it("outlier treatment: z-score, IQR and percentiles; removed, capped or flagged", async () => {
    const engine = await realEngine();
    const tables = {
      plain: await foldTable(engine, NO_SPLIT_COLUMNS, noSplit(rows(false))),
      split: await foldTable(engine, COLUMNS, rows(true)),
      few: await foldTable(engine, COLUMNS, FEW),
      same: await foldTable(engine, COLUMNS, SAME),
    };
    for (const [name, t] of Object.entries(tables)) {
      for (const action of ["remove_rows", "cap_values", "flag_only"]) {
        await equalFold(engine, t, "outlier-treatment", { method: "z_score", zThreshold: 2, action }, `${name} z ${action}`, { notes: true, state: true });
        await equalFold(engine, t, "outlier-treatment", { method: "z_score", action }, `${name} z default ${action}`, { notes: true, state: true });
        await equalFold(engine, t, "outlier-treatment", { method: "iqr", iqrMultiplier: 1.5, action }, `${name} iqr ${action}`, { notes: true, state: true });
        await equalFold(engine, t, "outlier-treatment", { method: "iqr", iqrMultiplier: 0.5, action, columns: ["x", "n"] }, `${name} iqr chosen ${action}`, { notes: true, state: true });
        await equalFold(engine, t, "outlier-treatment", { method: "percentile_winsorize", winsorizeLowerPct: 5, winsorizeUpperPct: 95, action }, `${name} percentiles ${action}`, { notes: true, state: true });
        await equalFold(engine, t, "outlier-treatment", { method: "percentile_winsorize", action, columns: ["price", "y"] }, `${name} percentiles default ${action}`, { notes: true, state: true });
      }
    }
    await staysInMemory(engine, tables.plain, "outlier-treatment", { method: "z_score", action: "cap_values", columns: ["grp"] }, "a text column");
    await staysInMemory(engine, tables.plain, "outlier-treatment", { method: "isolation", action: "cap_values" }, "another method");
    await staysInMemory(engine, tables.plain, "outlier-treatment", { method: "z_score", action: "delete" }, "another action");
  });

  it("weight of evidence: text and true / false columns, a 0/1 or true / false target, empty cells, with and without a split", async () => {
    const engine = await realEngine();
    const plain = await foldTable(engine, NO_SPLIT_COLUMNS, noSplit(rows(false)));
    const split = await foldTable(engine, COLUMNS, rows(true));
    for (const [name, t] of Object.entries({ plain, split })) {
      for (const target of ["t", "tf", "tb"]) {
        await equalFold(engine, t, "woe-encode", { _targetColumn: target }, `${name} ${target} every column`, { notes: true, state: true });
        await equalFold(engine, t, "woe-encode", { _targetColumn: target, columns: ["grp"], epsilon: 0.1 }, `${name} ${target} grp`, { notes: true, state: true });
        await equalFold(engine, t, "woe-encode", { _targetColumn: target, columns: ["flag", "nope"], epsilon: 2 }, `${name} ${target} flag`, { notes: true, state: true });
      }
      await equalFold(engine, t, "woe-encode", {}, `${name} no target`, { notes: true, state: true });
      await equalFold(engine, t, "woe-encode", { _targetColumn: "nope" }, `${name} a target that is not there`, { notes: true, state: true });
    }
    await staysInMemory(engine, plain, "woe-encode", { _targetColumn: "ts" }, "a target of text");
    await staysInMemory(engine, plain, "woe-encode", { _targetColumn: "t", columns: ["t"] }, "the target itself named");
    await staysInMemory(engine, plain, "woe-encode", { _targetColumn: "t", columns: ["x"] }, "a number column");
  });

  it("target encoding: smoothed means of text and true / false columns, unseen and empty values, with and without a split", async () => {
    const engine = await realEngine();
    const plain = await foldTable(engine, NO_SPLIT_COLUMNS, noSplit(rows(false)));
    const split = await foldTable(engine, COLUMNS, rows(true));
    for (const [name, t] of Object.entries({ plain, split })) {
      for (const target of ["t", "tf", "n"]) {
        await equalFold(engine, t, "target-encode", { _targetColumn: target }, `${name} ${target} every column`, { notes: true, state: true });
        await equalFold(engine, t, "target-encode", { _targetColumn: target, columns: ["grp"], smoothingK: 0 }, `${name} ${target} grp k 0`, { notes: true, state: true });
        await equalFold(engine, t, "target-encode", { _targetColumn: target, columns: ["flag", "grp"], smoothingK: 3.5, folds: 0 }, `${name} ${target} flag and grp`, { notes: true, state: true });
      }
      await equalFold(engine, t, "target-encode", {}, `${name} no target`, { notes: true, state: true });
    }
    await staysInMemory(engine, plain, "target-encode", { _targetColumn: "t", folds: 5 }, "folds");
    await staysInMemory(engine, plain, "target-encode", { _targetColumn: "tb" }, "a true / false target");
    await staysInMemory(engine, plain, "target-encode", { _targetColumn: "ts" }, "a target of text");
  });

  it("a state learned in memory is applied by the engine: the same table, the same new rows", async () => {
    const engine: EngineHandle = await realEngine();
    const train = await foldTable(engine, NO_SPLIT_COLUMNS, noSplit(rows(false)).slice(0, 28));
    const fresh = await foldTable(engine, NO_SPLIT_COLUMNS, noSplit(rows(false)).slice(28).map((r, i) => (i === 0 ? [r[0], 1e6, ...r.slice(2, 5), "never seen", ...r.slice(6)] : r)));
    const cases: [string, Record<string, unknown>][] = [
      ["outlier-flag", { method: "zscore", mode: "flag", threshold: 1.5 }],
      ["outlier-flag", { method: "iqr", mode: "remove", threshold: 1.5 }],
      ["outlier-treatment", { method: "z_score", zThreshold: 2, action: "cap_values" }],
      ["outlier-treatment", { method: "iqr", action: "flag_only" }],
      ["outlier-treatment", { method: "percentile_winsorize", action: "remove_rows" }],
      ["woe-encode", { _targetColumn: "t" }],
      ["target-encode", { _targetColumn: "t", smoothingK: 4 }],
    ];
    for (const [transformId, params] of cases) {
      const s = step(transformId, params);
      const fitted = await PipelineRunner.fitTransform(pipelineOf([s]), train.df);
      const state = fitted.pipeline.fittedStates[s.id]?.state as Record<string, unknown>;
      const applied = await PipelineRunner.transform(fitted.pipeline, fresh.df, { strict: true });
      const folded = await foldTypedStep(s, `SELECT * FROM ${fresh.name}`, engine, state);
      expect(folded, `${transformId}: folds with a given state`).not.toBeNull();
      expect(sameState(folded!.state, state), `${transformId}: state kept`).toBeNull();
      sameFrame(`${transformId} applied`, await engine.query(folded!.sql), applied.df);
    }
  });
});
