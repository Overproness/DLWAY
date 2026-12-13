// Opt-in: the steps whose input and result are the whole table, or a column of it written over (lib/dataHub/transform/foldReport.ts, D-61): Promote header, Merge duplicates, Resample to a fixed
// rate, Parse JSON / XML, Apply steps to each group, Build JSON / XML, Flatten hierarchy, Audio waveform resampling and Label noise diagnostics. Each runs its OWN code on the columns it reads and
// the result goes into the query as values, so the table and the note must equal the step's in memory on a REAL DuckDB; and what the step would refuse, write another way, or write larger than a
// query can say stays in memory. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, expect, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, sameFrame, staysInMemory, step, type ColumnSpec } from "../helpers/foldParity";
import { foldTypedStep } from "../../lib/dataHub/transform/compileTypedSql";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { MAX_REPORT_CHARS } from "../../lib/dataHub/transform/foldReport";
import type { RecipeRef } from "../../lib/ml/preprocessing/subRecipe";
import type { CellValue } from "../../lib/ml/preprocessing/types";

const text = (name: string): ColumnSpec => ({ name, sql: "VARCHAR", type: "string" });
const whole = (name: string): ColumnSpec => ({ name, sql: "INTEGER", type: "int64" });
const real = (name: string): ColumnSpec => ({ name, sql: "DOUBLE", type: "float64" });

describe.skipIf(!DUCKDB_ENABLED)("the steps that take the whole table fold as reports, and the steps that write a column over fold in place", { timeout: 300_000 }, () => {
  it("Promote header: a row of the table becomes the names, the rows above it go, the types are worked out again", async () => {
    const engine = await realEngine();
    const spec = [text("c1"), text("c2"), text("c3")];
    const t = await foldTable(engine, spec, [["Quarterly report", null, null], ["id", "name", "amount"], ["1", "Ann", "10.5"], ["2", "Bob", "7"], ["3", "Cy", null], ["4", null, "3"], ["5", "Dee", "0.25"]]);
    const one = await equalFold(engine, t, "promote-header", { rowIndex: 1 }, "the second row, a title above it", { notes: true, state: true });
    expect(one.sql!.columns.map((c) => c.name)).toEqual(["id", "name", "amount"]);
    expect(one.sql!.rowCount).toBe(5);
    // the names it worked out are its state: applied to another table, they are the ones used, and the whole table is read for it
    const other = await foldTable(engine, spec, [["top", "of", "page"], ["a", "b", "c"], ["7", "Zed", "1.5"], ["8", null, "2"]]);
    const memory = getTransform("promote-header")!.transform(other.df, { rowIndex: 1 } as never, one.folded!.state as never);
    const applied = await foldTypedStep(step("promote-header", { rowIndex: 1 }), `SELECT * FROM ${other.name}`, engine, one.folded!.state);
    expect(applied, "applied folds").toBeTruthy();
    expect(applied!.notes).toEqual(memory.diagnostics);
    sameFrame("applied", await engine.query(applied!.sql), memory.df);
    expect((await engine.query(applied!.sql)).columns.map((c) => c.name), "the names of the state").toEqual(["id", "name", "amount"]);
    // names that repeat or are empty are numbered, a row that is not there leaves the table as it is
    const dup = await foldTable(engine, spec, [["a", "a", ""], ["1", "x", "2"], ["2", "y", "3"]]);
    await equalFold(engine, dup, "promote-header", { rowIndex: 0 }, "names that repeat, and an empty one", { notes: true, state: true });
    await equalFold(engine, t, "promote-header", { rowIndex: 40 }, "a row that is not there", { notes: true });
    // numbers written as text become numbers (a whole column of them an integer one)
    const numbers = await foldTable(engine, spec, [["x", "y", "z"], ["1", "2.5", "a"], ["2", "3", "b"], ["3", "", "c"]]);
    await equalFold(engine, numbers, "promote-header", { rowIndex: 0 }, "text of numbers", { notes: true });
    // a column of dates is written as the dates it holds (D-65)
    const dates = await foldTable(engine, spec, [["when", "n", "m"], ["2024-01-05", "1", "x"], ["2024-02-06", "2", "y"]]);
    const promoted = await equalFold(engine, dates, "promote-header", { rowIndex: 0 }, "a column of dates", { notes: true, state: true });
    expect(promoted.sql!.columns.find((c) => c.name === "when")!.type, "a column of dates").toMatch(/^Date/);
    await staysInMemory(engine, t, "promote-header", { rowIndex: -1 }, "a row number below 0");
  });

  it("Merge duplicates: one record for each group, every field chosen by its rule", async () => {
    const engine = await realEngine();
    const spec = [whole("id"), text("email"), text("name"), text("city"), real("seen"), real("amount")];
    const rows: CellValue[][] = [
      [1, "ann@x.org", "Ann", null, 1, 10], [2, "bob@x.org", "Robert Smith", "Lahore", 2, 5], [3, "ann@x.org", "Ann Lee", "Karachi", 3, 7.5], [4, "cy@x.org", "Cy", "Quetta", 1, 1],
      [5, "bob@x.org", "Bob", null, 5, 2], [6, "ann@x.org", null, "Karachi", 2, null], [7, null, "Nobody", "Multan", 1, 3], [8, null, "Noone", null, 2, 4],
    ];
    const t = await foldTable(engine, spec, rows);
    const first = await equalFold(engine, t, "merge-duplicates", { columns: ["email"] }, "the first that is filled in", { notes: true });
    expect(first.sql!.rowCount).toBeLessThan(rows.length);
    await equalFold(engine, t, "merge-duplicates", { columns: ["email"], defaultRule: "newest", orderColumn: ["seen"], rules: { name: "longest", amount: "sum", city: "most-common" }, countColumn: "merged" }, "rules for some fields, the newest for the rest, the rows counted", { notes: true });
    await equalFold(engine, t, "merge-duplicates", { columns: ["name"], fuzzy: true, fuzzyThreshold: 1 }, "near-identical names", { notes: true });
    await equalFold(engine, t, "merge-duplicates", { columns: ["email", "city"], defaultRule: "max" }, "two columns that must match, the largest of the rest", { notes: true });
    await staysInMemory(engine, t, "merge-duplicates", { columns: ["nothing"] }, "a column the table lacks");
    await staysInMemory(engine, t, "merge-duplicates", { columns: [] }, "no column to match on");
    // a table with a column of dates: the records keep the dates they hold, as dates
    const dated = await foldTable(engine, [...spec, { name: "day", sql: "DATE", type: "datetime" }], rows.map((r, i) => [...r, `2024-01-${String(1 + i).padStart(2, "0")}`]));
    const withDates = await equalFold(engine, dated, "merge-duplicates", { columns: ["email"] }, "a table with a column of dates", { notes: true });
    expect(withDates.sql!.columns.find((c) => c.name === "day")!.type, "a column of dates").toMatch(/^Date/);
    // the records are the report: 100,001 rows of 2 columns with nothing to merge make more values than a query holds, so the report is written into a table of the engine; 10 records of a table of as many rows are a few values
    const wide = await foldTable(engine, [whole("id"), text("k")], Array.from({ length: 100_001 }, (_, i) => [i, `k${i % 10}`]));
    const every = await equalFold(engine, wide, "merge-duplicates", { columns: ["id"] }, "a table with nothing to merge, of more values than a query holds", { notes: true });
    expect(every.folded!.sql).toMatch(/fold_p_/);
    expect(every.sql!.rowCount).toBe(100_001);
    const merged = await equalFold(engine, wide, "merge-duplicates", { columns: ["k"], countColumn: "n" }, "100,001 rows merged into 10 records", { notes: true });
    expect(merged.sql!.rowCount).toBe(10);
  });

  it("Resample to a fixed rate: every session on a regular grid, the other columns from the nearest sample", async () => {
    const engine = await realEngine();
    const spec = [text("session"), real("t"), real("ax"), text("label")];
    const rows: CellValue[][] = [];
    for (let i = 0; i < 40; i++) {
      for (const [k, name] of ["A", "B"].entries()) {
        // 20 samples a second, a little uneven, one empty cell and a stall in B
        const time = i / 20 + (i % 7 === 3 ? 0.004 : 0) + (k === 1 && i > 24 ? 0.6 : 0);
        rows.push([name, Math.round(time * 1e6) / 1e6, i % 11 === 5 && k === 0 ? null : Math.sin(i / 3 + k), i % 2 ? "up" : "down"]);
      }
    }
    const t = await foldTable(engine, spec, rows);
    const down = await equalFold(engine, t, "signal-resample", { columns: ["ax"], targetRateHz: 10, method: "linear" }, "to 10 Hz, linear", { notes: true });
    expect(down.sql!.rowCount, "fewer samples").toBeLessThan(rows.length);
    await equalFold(engine, t, "signal-resample", { columns: ["ax"], targetRateHz: 40, method: "linear", maxGapSeconds: 0.2 }, "to 40 Hz, not over the stall", { notes: true });
    // a recording of one sample is left out, and says so
    const lone = await foldTable(engine, spec, [...rows, ["C", 0, 1, "up"]]);
    await equalFold(engine, lone, "signal-resample", { columns: ["ax"], targetRateHz: 10, method: "linear" }, "a session of one sample", { notes: true });
    await staysInMemory(engine, t, "signal-resample", { columns: ["nothing"], targetRateHz: 10 }, "a channel the table lacks");
    await staysInMemory(engine, t, "signal-resample", { columns: ["ax"], targetRateHz: 123.457, method: "polyphase", sampleRateHz: 20 }, "a rate that is not a simple ratio");
    // the result is bigger than a query holds: written into a table of the engine
    const upsampled = await equalFold(engine, t, "signal-resample", { columns: ["ax"], targetRateHz: 20_000, method: "linear" }, "a result of more values than a query holds", { notes: true });
    expect(upsampled.folded!.sql).toMatch(/fold_p_/);
  });

  it("Parse JSON / XML: the fields become columns and an array becomes rows, the other columns carried along", async () => {
    const engine = await realEngine();
    const spec = [whole("id"), text("payload"), text("tag")];
    const rows: CellValue[][] = [
      [1, '{"a":1,"b":{"c":"x"},"list":[1,2,3]}', "p"], [2, '[{"k":1,"s":"u"},{"k":2,"s":"v"}]', "q"], [3, "{bad json", "r"], [4, null, "s"], [5, "", "t"], [6, '{"a":2.5,"b":{"c":"y"},"list":[]}', "u"],
    ];
    const t = await foldTable(engine, spec, rows);
    const out = await equalFold(engine, t, "parse-structured", { column: ["payload"] }, "an array becomes rows", { notes: true });
    expect(out.sql!.rowCount).toBeGreaterThan(rows.length);
    await equalFold(engine, t, "parse-structured", { column: ["payload"], arrays: "columns", keepOriginal: true }, "an array becomes columns, the text kept", { notes: true });
    await equalFold(engine, t, "parse-structured", { column: ["payload"], arrays: "json", keepEmpty: false, separator: "_" }, "an array kept as JSON, an empty one gives no row", { notes: true });
    await equalFold(engine, t, "parse-structured", { column: ["payload"], path: "$.b" }, "a part picked by a path", { notes: true });
    const xml = await foldTable(engine, spec, [[1, "<r><a>1</a><b>t</b></r>", "x"], [2, "<r><a>2</a><b>u</b></r>", "y"], [3, null, "z"]]);
    await equalFold(engine, xml, "parse-structured", { column: ["payload"], format: "xml" }, "XML", { notes: true });
    // text the step is told to stop at
    await staysInMemory(engine, t, "parse-structured", { column: ["payload"], onFailure: "error" }, "a text that cannot be read, when it stops the run");
    await staysInMemory(engine, t, "parse-structured", { column: ["nothing"] }, "a column the table lacks");
  });

  it("Build JSON / XML: a record for each row is a new last column, the whole table one document, a group one list", async () => {
    const engine = await realEngine();
    const spec = [whole("id"), text("region"), whole("qty"), real("price"), { name: "ok", sql: "BOOLEAN", type: "boolean" } as ColumnSpec];
    const rows: CellValue[][] = Array.from({ length: 12 }, (_, i) => [i + 1, ["North", "South", "East"][i % 3], i % 5 === 4 ? null : i * 3, i % 4 === 1 ? null : i * 1.25, i % 2 === 0]);
    const t = await foldTable(engine, spec, rows);
    const rec = await equalFold(engine, t, "build-structured", { format: "json", scope: "row", columns: ["id", "qty", "price"], outputName: "rec" }, "a record for each row", { notes: true });
    expect(rec.sql!.columns.map((c) => c.name)).toEqual(["id", "region", "qty", "price", "ok", "rec"]);
    await equalFold(engine, t, "build-structured", { format: "xml", scope: "row", columns: [], outputName: "doc", pretty: true }, "every column, as XML, indented", { notes: true });
    await equalFold(engine, t, "build-structured", { format: "json", scope: "table", columns: ["id", "region"], outputName: "all" }, "the whole table as one document", { notes: true });
    await equalFold(engine, t, "build-structured", { format: "json", scope: "group", groupBy: ["region"], columns: ["qty", "price"], outputName: "rows" }, "a list for each group", { notes: true });
    await equalFold(engine, t, "build-structured", { format: "xml", scope: "group", groupBy: ["region", "ok"], columns: [], outputName: "rows", rootName: "list", rowName: "item" }, "a list for each of two keys, as XML", { notes: true });
    // a record written into a column the table has: the step in memory takes that column out and writes a new one last
    await staysInMemory(engine, t, "build-structured", { format: "json", scope: "row", columns: ["id", "qty"], outputName: "region" }, "a column of the name of the new one, not read");
    await staysInMemory(engine, t, "build-structured", { format: "json", scope: "row", columns: ["id", "qty"], outputName: "qty" }, "a column of the name of the new one, read");
    await staysInMemory(engine, t, "build-structured", { format: "json", scope: "group", groupBy: [], columns: ["qty"], outputName: "rows" }, "a group with no key");
    await staysInMemory(engine, t, "build-structured", { format: "json", scope: "row", columns: ["nothing"], outputName: "rec" }, "a column the table lacks");
    // one document of the whole table is the one cell of the report: a smaller one is a value of the query, and a document of more characters than a query holds is written into a table of the engine
    const long = "x".repeat(500_000);
    const few = await foldTable(engine, [whole("id"), text("body")], Array.from({ length: 10 }, (_, i) => [i, long]));
    const doc = await equalFold(engine, few, "build-structured", { format: "json", scope: "table", columns: [], outputName: "all" }, "ten texts of 500,000 characters as one document", { notes: true });
    expect(doc.sql!.rowCount).toBe(1);
    const many = await foldTable(engine, [whole("id"), text("body")], Array.from({ length: Math.ceil(MAX_REPORT_CHARS / long.length) + 2 }, (_, i) => [i, long]));
    const huge = await equalFold(engine, many, "build-structured", { format: "json", scope: "table", columns: [], outputName: "all" }, "a document of more characters than a query holds", { notes: true });
    expect(huge.folded!.sql).toMatch(/fold_p_/);
    expect(String(huge.sql!.rows[0][0]).length).toBeGreaterThan(MAX_REPORT_CHARS);
  });

  it("Flatten hierarchy: the path, the depth, a column for each level and a mark for the leaves, as the last columns", async () => {
    const engine = await realEngine();
    const spec = [whole("id"), whole("parent"), text("name"), text("note")];
    const rows: CellValue[][] = [[1, null, "Chair", "a"], [2, 1, "Vice", "b"], [3, 1, "Ops", "c"], [4, 2, "Analyst", "d"], [5, 3, "Clerk", "e"], [6, 3, "Intern", "f"], [7, 99, "Lost", "g"], [8, null, "Founder", "h"]];
    const t = await foldTable(engine, spec, rows);
    const named = await equalFold(engine, t, "flatten-hierarchy", { idColumn: ["id"], parentColumn: ["parent"], labelColumn: ["name"] }, "a name shown at each level, a parent that is not in the table", { notes: true });
    expect(named.sql!.columns.map((c) => c.name)).toEqual(["id", "parent", "name", "note", "path", "depth", "Level1", "Level2", "Level3", "is_leaf"]);
    await equalFold(engine, t, "flatten-hierarchy", { idColumn: ["id"], parentColumn: ["parent"], labelColumn: ["name"], separator: "/", levelPrefix: "L" }, "another separator and prefix", { notes: true });
    // with no names the levels hold the ids, which are numbers in a column of text: left to the step in memory
    await staysInMemory(engine, t, "flatten-hierarchy", { idColumn: ["id"], parentColumn: ["parent"] }, "the ids shown at each level");
    // a loop is an error the step in memory says
    const loop = await foldTable(engine, spec, [[1, 2, "a", "x"], [2, 1, "b", "y"]]);
    await staysInMemory(engine, loop, "flatten-hierarchy", { idColumn: ["id"], parentColumn: ["parent"], labelColumn: ["name"] }, "a hierarchy that loops");
    // a table that already has a column called depth: the step in memory calls its own depth_2
    const clash = await foldTable(engine, [...spec, whole("depth")], rows.map((r, i) => [...r, i]));
    await staysInMemory(engine, clash, "flatten-hierarchy", { idColumn: ["id"], parentColumn: ["parent"], labelColumn: ["name"] }, "a column of the name of a new one");
  });

  it("Apply steps to each group: the runs' tables stacked, or a value for each row, as the step does", async () => {
    const engine = await realEngine();
    const spec = [whole("id"), text("grp"), real("amount")];
    const rows: CellValue[][] = Array.from({ length: 18 }, (_, i) => [i + 1, ["a", "b", "c"][i % 3], i % 7 === 6 ? null : (i * 3.5) % 11]);
    const t = await foldTable(engine, spec, rows);
    const recipe = (steps: ReturnType<typeof step>[], more: Partial<RecipeRef> = {}): RecipeRef => ({ id: "r1", name: "My recipe", steps, ...more });
    const keep = recipe([step("filter-rows", { conditions: [{ column: "amount", operator: "gt", value: "4" }], logic: "AND", action: "keep" })]);
    const double = recipe([step("derive-column", { outputName: "dbl", formulaExpression: "[amount] * 2" })]);
    const stacked = await equalFold(engine, t, "apply-per-group", { mode: "group", groupColumns: ["grp"], recipe: keep, output: "stack" }, "the rows of each group that meet a condition, stacked", { notes: true });
    expect(stacked.sql!.rowCount).toBeLessThan(rows.length);
    // a run of one row whose value is empty gives a column of no type, which the step stacks as text: left to the step in memory
    await staysInMemory(engine, t, "apply-per-group", { mode: "row", recipe: double, output: "stack" }, "runs of one row, some with an empty value");
    const full = await foldTable(engine, spec, rows.map((r, i) => [r[0], r[1], typeof r[2] === "number" ? r[2] : i + 0.5]));
    await equalFold(engine, full, "apply-per-group", { mode: "row", recipe: double, output: "stack" }, "a recipe run for each row, stacked", { notes: true });
    const value = await equalFold(engine, t, "apply-per-group", { mode: "group", groupColumns: ["grp"], recipe: double, output: "value", resultColumn: "first_dbl" }, "a value of each group on its rows", { notes: true });
    expect(value.sql!.columns.map((c) => c.name)).toEqual(["id", "grp", "amount", "first_dbl"]);
    await equalFold(engine, t, "apply-per-group", { mode: "row", recipe: double, output: "value", resultColumn: "twice" }, "a value of each row", { notes: true });
    // the value is written into a column the table has: the step in memory takes it out and writes a new one last
    await staysInMemory(engine, t, "apply-per-group", { mode: "group", groupColumns: ["grp"], recipe: double, output: "value", resultColumn: "amount" }, "a column of the name of the new one");
    await staysInMemory(engine, t, "apply-per-group", { mode: "group", groupColumns: ["nothing"], recipe: keep }, "a group column the table lacks");
    await staysInMemory(engine, t, "apply-per-group", { mode: "group", groupColumns: ["grp"], recipe: null }, "no recipe picked");
    await staysInMemory(engine, t, "apply-per-group", { mode: "group", groupColumns: [], recipe: keep }, "no group column");
  });

  it("Audio waveform resampling: each waveform written over, and a table of waveforms too big for a query stays in memory", async () => {
    const engine = await realEngine();
    const spec = [whole("id"), text("wave"), text("who")];
    const wave = (n: number, seed: number): string => JSON.stringify(Array.from({ length: n }, (_, i) => Math.round(Math.sin(i / 7 + seed) * 1e6) / 1e6));
    const rows: CellValue[][] = [[1, wave(441, 0), "a"], [2, wave(200, 1), "b"], [3, null, "c"], [4, "not a waveform", "d"], [5, wave(10, 2), "e"]];
    const t = await foldTable(engine, spec, rows);
    const out = await equalFold(engine, t, "resample-waveform", { column: "wave", sourceSampleRate: 44100, targetSampleRate: 16000 }, "44.1 kHz to 16 kHz", { notes: true, state: true });
    expect(out.sql!.columns.map((c) => c.name)).toEqual(["id", "wave", "who"]);
    // the rates are its state: applied to another table, they are the ones used
    const more = await foldTable(engine, spec, [[7, wave(100, 3), "x"], [8, null, "y"]]);
    const memory = getTransform("resample-waveform")!.transform(more.df, { column: "wave", sourceSampleRate: 8000, targetSampleRate: 2000 } as never, out.folded!.state as never);
    const applied = await foldTypedStep(step("resample-waveform", { column: "wave", sourceSampleRate: 8000, targetSampleRate: 2000 }), `SELECT * FROM ${more.name}`, engine, out.folded!.state);
    expect(applied, "applied folds").toBeTruthy();
    expect(applied!.notes).toEqual(memory.diagnostics);
    sameFrame("applied", await engine.query(applied!.sql), memory.df);
    await equalFold(engine, t, "resample-waveform", { column: "wave", sourceSampleRate: 8000, targetSampleRate: 16000 }, "up to 16 kHz", { notes: true });
    await staysInMemory(engine, t, "resample-waveform", { column: "nothing", sourceSampleRate: 44100, targetSampleRate: 16000 }, "a column the table lacks");
    // waveforms of 6 MB of text: the table is written as values in one query when it is under MAX_REPORT_CHARS, and into a table of the engine when it is over
    const sample = (n: number): string => JSON.stringify(Array.from({ length: n }, (_, i) => Math.round(Math.sin(i / 11) * 1e8) / 1e8));
    const one = sample(100_000);
    const perRow = one.length;
    // the waveforms written over are the values of the query: half the rate gives about half the text, double the rate more than double
    const fits = Math.floor((MAX_REPORT_CHARS * 0.6) / perRow);
    const small = await foldTable(engine, spec, Array.from({ length: fits }, (_, i) => [i, one, "s"]));
    const halved = await equalFold(engine, small, "resample-waveform", { column: "wave", sourceSampleRate: 16000, targetSampleRate: 8000 }, `${fits} waveforms of ${perRow.toLocaleString()} characters, at half the rate`, { notes: true });
    expect(halved.sql!.rowCount).toBe(fits);
    const rows2 = Math.ceil((MAX_REPORT_CHARS * 0.7) / perRow);
    const big = await foldTable(engine, spec, Array.from({ length: rows2 }, (_, i) => [i, one, "s"]));
    const doubled = await equalFold(engine, big, "resample-waveform", { column: "wave", sourceSampleRate: 16000, targetSampleRate: 32000 }, `${rows2} waveforms at twice the rate: more characters than a query holds`, { notes: true });
    expect(doubled.folded!.sql).toMatch(/fold_n_|fold_p_/);
  });

  it("Label noise diagnostics: a quality score and a mark for each row, the thresholds as the step's state, applied to another table", async () => {
    const engine = await realEngine();
    const spec = [whole("id"), text("label"), real("p_a"), real("p_b"), text("junk")];
    const rows: CellValue[][] = Array.from({ length: 30 }, (_, i) => {
      const truth = i % 3 === 0 ? "b" : "a";
      const pa = i % 13 === 0 ? null : Math.round(((i * 37) % 100) / 100 * 1e3) / 1e3;
      return [i, i % 9 === 8 ? null : truth, pa, Math.round(((i * 53) % 100) / 100 * 1e3) / 1e3, `j${i}`];
    });
    const t = await foldTable(engine, spec, rows);
    const params = { labelColumn: "label", probabilityColumns: ["p_a", "p_b"] };
    const learned = await equalFold(engine, t, "label-noise-diagnostics", params, "scores and marks", { notes: true, state: true });
    expect(learned.sql!.columns.map((c) => c.name)).toEqual(["id", "label", "p_a", "p_b", "junk", "label_quality_score", "is_label_issue"]);
    // applied to another table with the same columns, the thresholds are the learned ones
    const other = await foldTable(engine, spec, rows.map((r, i) => [r[0], i % 2 ? "b" : "a", typeof r[2] === "number" ? 1 - r[2] : r[2], typeof r[3] === "number" ? r[3] / 2 : r[3], r[4]]));
    const transform = getTransform("label-noise-diagnostics")!;
    const memory = transform.transform(other.df, params as never, learned.folded!.state as never);
    const applied = await foldTypedStep(step("label-noise-diagnostics", params), `SELECT * FROM ${other.name}`, engine, learned.folded!.state);
    expect(applied, "applied folds").toBeTruthy();
    expect(applied!.notes).toEqual(memory.diagnostics);
    sameFrame("applied", await engine.query(applied!.sql), memory.df);
    // a table that lacks a column the step names is left to the step in memory
    const lacking = await foldTable(engine, spec.filter((c) => c.name !== "p_b"), rows.map((r) => r.filter((_, i) => i !== 3)));
    expect(await foldTypedStep(step("label-noise-diagnostics", params), `SELECT * FROM ${lacking.name}`, engine, learned.folded!.state)).toBeNull();
    await staysInMemory(engine, t, "label-noise-diagnostics", { labelColumn: "nothing", probabilityColumns: ["p_a", "p_b"] }, "a label column the table lacks");
  });
});
