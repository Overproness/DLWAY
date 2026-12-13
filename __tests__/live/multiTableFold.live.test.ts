// Opt-in: the steps that read two or more tables and write a table of their own (lib/dataHub/transform/foldReport.ts `foldMultiReport`, D-61): Compare two tables, Consolidate, Blend data,
// Update a slowly changing dimension, Record linkage and Geocode from a table of places. Each table is read whole from the engine, the step's own `fitMulti` and `transformMulti` run on them
// in the page (as PrepFlow's graph runs a step of two tables), and the table the step makes goes into the query as values: it must equal the step's in memory, with its note and its verdict,
// on a REAL DuckDB; and what the step would refuse, or write another way, or what is too big to read, stays in memory. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, expect, it, vi } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { foldTable, sameFrame, step, type ColumnSpec, type FoldTable } from "../helpers/foldParity";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { MAX_READ_ROWS, foldMultiReport } from "../../lib/dataHub/transform/foldReport";
import { compileStepsWithMultiInput } from "../../lib/dataHub/transform/compileMultiInputSql";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

// Transform names the second table by its dataset: the project's library is not here, so each dataset is a table the test made
const hoisted = vi.hoisted(() => ({ tables: {} as Record<string, string> }));
vi.mock("../../lib/dataHub/transform/loadDatasetSource", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../lib/dataHub/transform/loadDatasetSource")>();
  return { ...original, loadDatasetSource: async (_project: string, datasetId: string) => (hoisted.tables[datasetId] ? { tableSql: hoisted.tables[datasetId] } : null) };
});

const text = (name: string): ColumnSpec => ({ name, sql: "VARCHAR", type: "string" });
const whole = (name: string): ColumnSpec => ({ name, sql: "INTEGER", type: "int64" });
const real = (name: string): ColumnSpec => ({ name, sql: "DOUBLE", type: "float64" });

const from = (t: FoldTable) => ({ sql: `SELECT * FROM ${t.name}` });

/** The step folded onto the tables, and run in memory as PrepFlow's graph runs a step of two tables: the same table, note and verdict. */
async function equalMulti(engine: EngineHandle, tables: FoldTable[], id: string, params: Record<string, unknown>, label: string) {
  const folded = await foldMultiReport(step(id, params), tables.map(from), engine);
  expect(folded, `${label}: folds`).not.toBeNull();
  const t = getTransform(id)!;
  const frames = tables.map((x) => x.df);
  const state = t.fitMulti ? t.fitMulti(frames, params as never) : undefined;
  const memory = t.transformMulti!(frames, params as never, state as never);
  sameFrame(label, await engine.query(folded!.sql), memory.df);
  expect(folded!.notes, `${label}: notes`).toEqual(memory.diagnostics);
  expect(folded!.assertionPassed === false, `${label}: verdict`).toBe(memory.assertionPassed === false);
  return { folded: folded!, memory };
}

async function staysMulti(engine: EngineHandle, tables: FoldTable[], id: string, params: Record<string, unknown>, label: string) {
  expect(await foldMultiReport(step(id, params), tables.map(from), engine), `${label}: stays in memory`).toBeNull();
}

describe.skipIf(!DUCKDB_ENABLED)("the steps that read two tables fold as reports of the tables they make", { timeout: 300_000 }, () => {
  it("Compare two tables: the rows added, removed and changed, with the columns that differ", async () => {
    const engine = await realEngine();
    const spec = [whole("id"), text("name"), whole("qty"), real("price")];
    const older = await foldTable(engine, spec, [[1, "Ann", 3, 10.5], [2, "Bob", 5, 7], [3, "Cy", 1, null], [4, "Dee", 2, 4.25], [5, "Eve", 9, 1]]);
    const newer = await foldTable(engine, spec, [[1, "Ann", 3, 10.5], [2, "Bobby", 5, 7], [3, "Cy", 2, 3], [5, "Eve", 9, 1], [6, "Fay", 4, 8]]);
    const changes = await equalMulti(engine, [older, newer], "compare-tables", { keyColumns: ["id"] }, "the differences");
    expect(changes.memory.df.rowCount, "two changed, one removed, one added").toBe(4);
    await equalMulti(engine, [older, newer], "compare-tables", { keyColumns: ["id"], show: "all" }, "every row");
    await equalMulti(engine, [older, newer], "compare-tables", { keyColumns: ["id"], secondIsNewer: false, compareColumns: ["qty"] }, "the other way round, one column compared");
    await equalMulti(engine, [older, newer], "compare-tables", { keyColumns: ["id", "name"] }, "two key columns");
    // a key the second table lacks: the first table as it was, and a failed verdict
    const lacking = await foldTable(engine, [whole("id")], [[1], [2]]);
    const noKey = await equalMulti(engine, [older, lacking], "compare-tables", { keyColumns: ["name"] }, "a key that is not in both tables");
    expect(noKey.folded.assertionPassed).toBe(false);
    await staysMulti(engine, [older, newer], "compare-tables", { keyColumns: [] }, "no key");
    await staysMulti(engine, [older], "compare-tables", { keyColumns: ["id"] }, "one table");
  });

  it("Consolidate: tables laid out the same way added up, by position or by the label in the first column, any number of them", async () => {
    const engine = await realEngine();
    const spec = [text("region"), real("sales"), real("units")];
    const a = await foldTable(engine, spec, [["North", 10, 1], ["South", 20, 2], ["East", 30, null]]);
    const b = await foldTable(engine, spec, [["south", 5, 1], ["North", 7, 4], ["West", 9, 2]]);
    const c = await foldTable(engine, spec, [["North", 1, 1], ["East", 2, 2]]);
    for (const fn of ["sum", "average", "count", "min", "max", "stdev"]) await equalMulti(engine, [a, b, c], "consolidate", { by: "category", fn }, `by category: ${fn}, three tables`);
    await equalMulti(engine, [a, b], "consolidate", { by: "position", fn: "sum", sourceColumnName: "tables" }, "by position, the tables counted");
    await equalMulti(engine, [a, b], "consolidate", { by: "category", fn: "sum", byHeader: false }, "columns by position");
    await staysMulti(engine, [a], "consolidate", { by: "category" }, "one table");
  });

  it("Blend data: what the second table says of each row of the first, summarised by the linking value", async () => {
    const engine = await realEngine();
    const customers = await foldTable(engine, [whole("id"), text("name"), real("total")], [[1, "Ann", 5], [2, "Bob", 6], [3, "Cy", 7], [4, "Dee", null]]);
    const orders = await foldTable(engine, [whole("cust"), real("amount"), text("note")], [[1, 10, "a"], [1, 20.5, "b"], [2, 3, null], [2, null, "c"], [9, 100, "d"], [null, 1, "e"]]);
    const keyPairs = [{ left: "id", right: "cust" }];
    const out = await equalMulti(engine, [customers, orders], "blend-data", { keyPairs, aggregations: [{ column: "amount", function: "sum", outputName: "spent" }, { column: "", function: "count_all", outputName: "orders" }, { column: "note", function: "count_distinct", outputName: "notes" }] }, "a sum, a count and distinct notes");
    expect(out.memory.df.rowCount).toBe(4);
    // an output named like a column of the first table is numbered
    await equalMulti(engine, [customers, orders], "blend-data", { keyPairs, aggregations: [{ column: "amount", function: "max", outputName: "total" }] }, "an output that has the name of a column");
    await staysMulti(engine, [customers, orders], "blend-data", { keyPairs, aggregations: [{ column: "nothing", function: "sum", outputName: "x" }] }, "a column the second table lacks");
    await staysMulti(engine, [customers, orders], "blend-data", { keyPairs: [], aggregations: [] }, "no link");
  });

  it("Update a slowly changing dimension: the dimension brought up to date from a fresh extract", async () => {
    const engine = await realEngine();
    const spec = [whole("id"), text("name"), text("city")];
    const dimension = await foldTable(engine, spec, [[1, "Ann", "Lahore"], [2, "Bob", "Karachi"], [3, "Cy", "Quetta"]]);
    const extract = await foldTable(engine, spec, [[1, "Ann", "Multan"], [2, "Bob", "Karachi"], [4, "Dee", "Peshawar"]]);
    await equalMulti(engine, [dimension, extract], "scd-merge", { keyColumns: ["id"], scdType: "1" }, "type 1, overwritten");
    await equalMulti(engine, [dimension, extract], "scd-merge", { keyColumns: ["id"], scdType: "1", trackColumns: ["name"] }, "type 1, only the name tracked");
    // type 2 closes the old row and adds a new one, with the dates of each
    const two = await equalMulti(engine, [dimension, extract], "scd-merge", { keyColumns: ["id"], scdType: "2", asOf: "2024-06-01" }, "type 2, the history kept");
    expect(two.memory.df.columns.map((c) => c.name)).toEqual(expect.arrayContaining(["valid_from", "valid_to", "is_current"]));
    await equalMulti(engine, [dimension, extract], "scd-merge", { keyColumns: ["id"], scdType: "2", asOf: "2024-06-01", closeMissing: true, surrogateKeyColumn: "sk" }, "type 2, the missing keys closed, a surrogate key");
    await staysMulti(engine, [dimension, extract], "scd-merge", { keyColumns: [] }, "no key");
  });

  it("Record linkage: the pairs of rows that describe the same thing, with their weights", async () => {
    const engine = await realEngine();
    const people = await foldTable(engine, [whole("id"), text("name"), text("city"), text("born")], [[1, "Alice Smith", "Lahore", "1990-01-05"], [2, "Bob Jones", "Karachi", "1985-03-02"], [3, "Carol White", "Quetta", "1970-11-30"], [4, "Dan Brown", "Multan", "2000-02-02"]]);
    const registry = await foldTable(engine, [whole("rid"), text("full_name"), text("town"), text("dob")], [[10, "Alice Smyth", "Lahore", "1990-01-05"], [11, "Robert Jones", "Karachi", "1985-03-02"], [12, "Carol White", "Quetta", "1970-11-03"], [13, "Zed Zulu", "Gwadar", "1999-09-09"]]);
    const fields = [{ left: "name", right: "full_name" }, { left: "city", right: "town" }, { left: "born", right: "dob" }];
    const matched = await equalMulti(engine, [people, registry], "record-linkage", { fields }, "matches and possible matches");
    expect(matched.memory.df.rowCount).toBeGreaterThan(0);
    await equalMulti(engine, [people, registry], "record-linkage", { fields, keep: "all", oneToOne: false }, "every pair compared");
    await equalMulti(engine, [people, registry], "record-linkage", { fields, blockLeft: "city", blockRight: "town", keep: "matches" }, "blocked on the city");
    // a column that is not in its table: the first table as it was, and a failed verdict
    const bad = await equalMulti(engine, [people, registry], "record-linkage", { fields: [...fields.slice(0, 2), { left: "nothing", right: "dob" }] }, "a field the table lacks");
    expect(bad.folded.assertionPassed).toBe(false);
    await staysMulti(engine, [people, registry], "record-linkage", { fields: fields.slice(0, 1) }, "one field alone");
  });

  it("Geocode from a table of places: the coordinates of the place each row names", async () => {
    const engine = await realEngine();
    const rows = await foldTable(engine, [whole("id"), text("city"), text("country")], [[1, "Springfield", "US"], [2, "Lahore", "Pakistan"], [3, "Nowhereville", null], [4, "Karachi", null], [5, null, "US"], [6, "Springfeld", "US"]]);
    const places = await foldTable(engine, [text("name"), real("lat"), real("lon"), text("country"), real("population")], [["Springfield", 39.8, -89.6, "US", 100000], ["Springfield", 42.1, -72.6, "US", 150000], ["Lahore", 31.5, 74.3, "Pakistan", 11000000], ["Karachi", 24.9, 67.0, "Pakistan", 15000000]]);
    const out = await equalMulti(engine, [rows, places], "geocode-places", { cityColumn: "city", countryColumn: "country" }, "a table of places and the built-in list");
    expect(out.memory.df.columns.length).toBeGreaterThan(3);
    await equalMulti(engine, [rows, places], "geocode-places", { cityColumn: "city", useBuiltIn: false, fuzzy: 1, outputName: "g" }, "one letter wrong allowed, no built-in list");
    // a table of places with no latitude is an error the step in memory says
    const noLat = await foldTable(engine, [text("name"), text("country")], [["Lahore", "Pakistan"]]);
    await staysMulti(engine, [rows, noLat], "geocode-places", { cityColumn: "city" }, "no latitude in the table of places");
    await staysMulti(engine, [rows, places], "geocode-places", { cityColumn: "nothing" }, "a column the table lacks");
  });

  it("what is too big to read, a page's own table, and the steps that are not here", async () => {
    const engine = await realEngine();
    const spec = [whole("id"), text("name")];
    const small = await foldTable(engine, spec, [[1, "a"], [2, "b"], [3, "c"]]);
    const big = await foldTable(engine, spec, Array.from({ length: MAX_READ_ROWS + 1 }, (_, i) => [i, `n${i}`]));
    await staysMulti(engine, [small, big], "compare-tables", { keyColumns: ["id"] }, "a second table of more rows than the page reads");
    await staysMulti(engine, [big, small], "compare-tables", { keyColumns: ["id"] }, "a first table of more rows than the page reads");
    // the same big table twice: the comparison is empty and small, but the tables are read to find that out, so it is the read that is refused
    await staysMulti(engine, [big, big], "compare-tables", { keyColumns: ["id"] }, "two tables of more rows than the page reads, with nothing that differs");
    // a table the page holds is used as it is: no need for the engine to hold it
    const folded = await foldMultiReport(step("compare-tables", { keyColumns: ["id"] }), [from(small), { df: { rowCount: 2, columns: [{ name: "id", type: "int64", values: [1, 4] }, { name: "name", type: "string", values: ["a", "d"] }] } }], engine);
    expect(folded, "one table in the engine, one in the page").not.toBeNull();
    const rows = await engine.query(folded!.sql);
    expect(rows.rows.map((r) => r[rows.columns.findIndex((c) => c.name === "change")]).sort()).toEqual(["added", "removed", "removed"]);
    // a join and a union have folders of their own, and a step of one table is not read as two
    expect(await foldMultiReport(step("join", { keyPairs: [{ left: "id", right: "id" }] }), [from(small), from(small)], engine)).toBeNull();
    expect(await foldMultiReport(step("filter-rows", {}), [from(small), from(small)], engine)).toBeNull();
    // a date (the page reads it as milliseconds): the report holds it as the date it is (D-65)
    const dated = await foldTable(engine, [whole("id"), { name: "day", sql: "DATE", type: "datetime" }], [[1, "2024-01-05"], [2, "2024-02-06"]]);
    await equalMulti(engine, [dated, dated], "compare-tables", { keyColumns: ["id"], show: "all" }, "tables with a column of dates");
  });

  it("Transform's second table: the step folds with the steps around it, and a dataset that cannot be opened keeps it in memory", async () => {
    const engine = await realEngine();
    const spec = [whole("id"), text("name"), whole("qty")];
    const older = await foldTable(engine, spec, [[1, "Ann", 3], [2, "Bob", 5], [3, "Cy", 1], [4, "Dee", 2]]);
    const newer = await foldTable(engine, spec, [[1, "Ann", 3], [2, "Bobby", 5], [3, "Cy", 2], [5, "Eve", 9]]);
    hoisted.tables.ds2 = newer.name;
    const steps = [
      { ...step("compare-tables", { secondaryDatasetId: "ds2", keyColumns: ["id"] }, "s1") },
      { ...step("filter-rows", { conditions: [{ column: "change", operator: "neq", value: "removed" }], logic: "AND", action: "keep" }, "s2") },
    ];
    const compiled = await compileStepsWithMultiInput(steps, older.name, { projectId: "p", engine });
    expect(compiled.blockedAtStepId, "nothing stops the fold").toBeNull();
    expect(compiled.foldedCount).toBe(2);
    const t = getTransform("compare-tables")!;
    const memory = t.transformMulti!([older.df, newer.df], { keyColumns: ["id"] } as never, t.fitMulti!([older.df, newer.df], {} as never) as never);
    const kept = memory.df.columns.find((c) => c.name === "change")!.values.filter((v) => v !== "removed").length;
    const result = await engine.query(compiled.sql!);
    expect(result.rowCount, "the rows after the filter").toBe(kept);
    // a dataset that cannot be opened: the step stays in memory, and so does everything after it
    const lost = await compileStepsWithMultiInput([{ ...steps[0], params: { secondaryDatasetId: "gone", keyColumns: ["id"] } }, steps[1]], older.name, { projectId: "p", engine });
    expect(lost.blockedAtStepId).toBe("s1");
    expect(lost.foldedCount).toBe(0);
  });
});
