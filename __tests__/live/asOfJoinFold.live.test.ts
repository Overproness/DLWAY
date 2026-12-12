// Opt-in: the As-Of Temporal Join folds into SQL (lib/dataHub/transform/foldSpecial.ts) and gives the table, the note and the state of the step in memory on a REAL DuckDB, for dates and times written the
// plain way, and stays in memory when a left cell is anything else (`new Date` takes many layouts and rolls "2024-02-30" over to March 1). Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, staysInMemory } from "../helpers/foldParity";
import { serializeDataFrame } from "../../lib/ml/preprocessing/types";
import type { CellValue, DataFrame } from "../../lib/ml/preprocessing/types";

const columns = [{ name: "id", sql: "INTEGER", type: "int64" as const }, { name: "at", sql: "VARCHAR", type: "string" as const }];
const left = (values: CellValue[]) => values.map((v, i) => [i + 1, v] as CellValue[]);

/** A right table, as the step is given it: a snapshot of a data frame. */
function snapshot(rows: CellValue[][]) {
  const names = ["ts", "price", "label", "flag", "mixed"];
  const col = (i: number, type: "string" | "float64" | "boolean") => ({ name: names[i], type, values: rows.map((r) => r[i]) });
  const df = { rowCount: rows.length, columns: [col(0, "string"), col(1, "float64"), col(2, "string"), col(3, "boolean"), col(4, "string")] } as DataFrame;
  return serializeDataFrame(df);
}

const RIGHT: CellValue[][] = [
  ["2024-01-03", 10.5, "a", true, "x"],
  ["2024-01-01", 9, "b", false, null],
  ["2024-01-05T12:00:00Z", 11.25, "it's", null, "y"],
  ["2024-01-05", 12, null, true, "z"],
  ["2024-01-05", 13, "same time, later row", false, "w"],
  ["2024-02-29T23:59:59.999Z", 20, "leap", true, "v"],
  [null, 1, "no time", true, "u"],
  ["2024-01-10", 14.5, "j", false, "t"],
];
const LEFT = [
  "2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05", "2024-01-05T11:59:59Z", "2024-01-05T12:00:00Z", "2024-01-05T12:00:00.001Z", "2024-01-09", "2024-01-10", "2024-03-01", "2023-12-31",
  "2024-02-29T23:59:59.998Z", "2024-02-29T23:59:59.999Z", "2024-02-29T23:59Z", "1999-12-31", null, "2024-01-05T00:00Z", "2024-01-04T23:59:59.999Z", "2024-01-05T12:00:00.5Z",
];

describe.skipIf(!DUCKDB_ENABLED)("the as-of join folds into SQL", { timeout: 300_000 }, () => {
  it("joins the last right row not after each left row: ties, a tolerance, empty times, columns of every kind", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, left(LEFT));
    const snap = snapshot(RIGHT);
    for (const params of [
      { leftTimestampColumn: "at", rightDatasetSnapshot: snap, rightTimestampColumn: "ts", rightColumns: ["price"] },
      { leftTimestampColumn: "at", rightDatasetSnapshot: snap, rightTimestampColumn: "ts", rightColumns: ["price", "label", "flag", "mixed"] },
      { leftTimestampColumn: "at", rightDatasetSnapshot: snap, rightTimestampColumn: "ts", rightColumns: ["price", "label"], tolerance: 0 },
      { leftTimestampColumn: "at", rightDatasetSnapshot: snap, rightTimestampColumn: "ts", rightColumns: ["price", "label"], tolerance: 86_400_000 },
      { leftTimestampColumn: "at", rightDatasetSnapshot: snap, rightTimestampColumn: "ts", rightColumns: ["price"], tolerance: 1 },
      { leftTimestampColumn: "at", rightDatasetSnapshot: snap, rightTimestampColumn: "ts", rightColumns: ["price"], tolerance: -5 },
      { leftTimestampColumn: "at", rightDatasetSnapshot: snap, rightTimestampColumn: "ts", rightColumns: ["nothing", "price"] },
      { leftTimestampColumn: "at", rightDatasetSnapshot: snap, rightTimestampColumn: "ts", rightColumns: [] },
    ]) await equalFold(engine, t, "as-of-join", params, JSON.stringify({ ...params, rightDatasetSnapshot: "…" }), { notes: true, state: true });
  });

  it("works when the right table is empty, has one row, or the left table has no rows", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, left(LEFT));
    await equalFold(engine, t, "as-of-join", { leftTimestampColumn: "at", rightDatasetSnapshot: snapshot([]), rightTimestampColumn: "ts", rightColumns: ["price"] }, "no right rows", { notes: true, state: true });
    await equalFold(engine, t, "as-of-join", { leftTimestampColumn: "at", rightDatasetSnapshot: snapshot([["2024-01-04", 5, "only", true, "m"]]), rightTimestampColumn: "ts", rightColumns: ["price", "label"] }, "one right row", { notes: true, state: true });
    await equalFold(engine, await foldTable(engine, columns, []), "as-of-join", { leftTimestampColumn: "at", rightDatasetSnapshot: snapshot(RIGHT), rightTimestampColumn: "ts", rightColumns: ["price"] }, "no left rows", { notes: true, state: true });
  });

  it("agrees with the step on hundreds of random times", async () => {
    const engine = await realEngine();
    let seed = 99;
    const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
    const iso = (ms: number, whole: boolean) => (whole ? new Date(ms).toISOString().slice(0, 10) : new Date(ms).toISOString());
    const base = Date.UTC(2023, 0, 1);
    for (let round = 0; round < 6; round++) {
      const right: CellValue[][] = Array.from({ length: 40 }, (_, i) => [next() < 0.05 ? null : iso(base + Math.floor(next() * 400) * 86_400_000 + (next() < 0.5 ? 0 : Math.floor(next() * 86_400) * 1000), next() < 0.5), i, `r${i}`, next() < 0.5, null]);
      const cells = Array.from({ length: 150 }, () => (next() < 0.05 ? null : iso(base - 5 * 86_400_000 + Math.floor(next() * 420 * 86_400) * 1000 + (next() < 0.3 ? 0 : Math.floor(next() * 1000)), next() < 0.4)));
      const t = await foldTable(engine, columns, left(cells));
      const tolerance = [undefined, 0, 3_600_000, 5 * 86_400_000][round % 4];
      await equalFold(engine, t, "as-of-join", { leftTimestampColumn: "at", rightDatasetSnapshot: snapshot(right), rightTimestampColumn: "ts", rightColumns: ["price", "label", "flag"], tolerance }, `round ${round}`, { notes: true, state: true });
    }
  });

  it("stays in memory for a time written another way, a column or a name it would not mean the same for", async () => {
    const engine = await realEngine();
    const params = { leftTimestampColumn: "at", rightDatasetSnapshot: snapshot(RIGHT), rightTimestampColumn: "ts", rightColumns: ["price"] };
    for (const cell of ["2024-02-30", "2024-13-01", "2024-1-5", "2024-01-05T10:00:00", "2024-01-05 10:00:00", "2024-01-05T24:00:00Z", "2024-01-05T10:00:60Z", "2024-01-05T10:00:00.1234Z", "01/05/2024", "Jan 5, 2024", "", "null", "1704412800000", " 2024-01-05", "2024-01-05T10:00:00+02:00", "0099-01-01", "2024-01-05T10:00:00z"]) {
      await staysInMemory(engine, await foldTable(engine, columns, left(["2024-01-05", cell])), "as-of-join", params, `a left cell ${JSON.stringify(cell)}`);
    }
    const t = await foldTable(engine, columns, left(["2024-01-05"]));
    await staysInMemory(engine, t, "as-of-join", { ...params, leftTimestampColumn: "missing" }, "a column that is not there");
    await staysInMemory(engine, t, "as-of-join", { ...params, leftTimestampColumn: "id" }, "a column of numbers");
    await staysInMemory(engine, t, "as-of-join", { ...params, leftTimestampColumn: ["at"] }, "the column named in a list");
    await staysInMemory(engine, t, "as-of-join", { ...params, rightColumns: ["price", "price"] }, "a right column twice");
    await staysInMemory(engine, t, "as-of-join", { ...params, rightColumns: ["id"] }, "a right column the left table has");
    await staysInMemory(engine, t, "as-of-join", { ...params, tolerance: "5000" }, "a tolerance written as text");
    await staysInMemory(engine, t, "as-of-join", { leftTimestampColumn: "at", rightDatasetSnapshot: snapshot([["2024-01-04", 1, "a", true, "b"], ["not a time", 2, "b", false, "c"]]), rightTimestampColumn: "ts", rightColumns: ["price"] }, "a right time that is not one (the step's sort has no order for it)");
    const reserved = await foldTable(engine, [{ name: "__lt", sql: "VARCHAR", type: "string" as const }], [["2024-01-05"]]);
    await staysInMemory(engine, reserved, "as-of-join", { ...params, leftTimestampColumn: "__lt" }, "a column called like one the fold uses");
  });
});
