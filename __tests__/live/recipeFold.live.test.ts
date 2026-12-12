// Opt-in: Run a saved recipe folds into SQL (lib/dataHub/transform/foldRecipe.ts) when every step of the recipe folds, and gives the table and the line of the step in memory on a REAL DuckDB:
// steps in order, a step switched off, a parameter given a value, a recipe inside a recipe. Anything the step in memory would stop at (a step that needs a second table, a column the table lacks,
// a setting left empty, a check that fails, a parameter with no value) or a step that does not fold keeps the whole step in memory. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, expect, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, staysInMemory, step, type ColumnSpec } from "../helpers/foldParity";
import type { CellValue, PipelineStep, RecipeParameter } from "../../lib/ml/preprocessing/types";
import type { RecipeRef } from "../../lib/ml/preprocessing/subRecipe";

const COLUMNS: ColumnSpec[] = [
  { name: "id", sql: "INTEGER", type: "int64" },
  { name: "grp", sql: "VARCHAR", type: "string" },
  { name: "x", sql: "DOUBLE", type: "float64" },
  { name: "n", sql: "INTEGER", type: "int64" },
];
const ROWS: CellValue[][] = [
  [1, "a", 1.5, 10],
  [2, "a", 2.5, 20],
  [3, "b", 0.5, null],
  [4, null, 4.25, 30],
  [5, "b", -2, 10],
  [6, "", 9, 40],
  [7, "c", 3, 50],
  [8, "a", 2.5, 20],
];

const filter = (id: string, value: string, column = "x") => step("filter-rows", { conditions: [{ column, operator: "gt", value }], logic: "AND" }, id);
const derive = (id: string, outputName: string, formulaExpression: string) => step("derive-column", { outputName, formulaExpression }, id);
const recipe = (steps: PipelineStep[], more: Partial<RecipeRef> = {}): RecipeRef => ({ id: "r1", name: "My recipe", steps, ...more });
const use = (ref: RecipeRef) => ({ recipe: ref });

describe.skipIf(!DUCKDB_ENABLED)("run a saved recipe folds into SQL", { timeout: 300_000 }, () => {
  it("runs the steps of the recipe in order and says what the step in memory says", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, ROWS);
    await equalFold(engine, t, "use-recipe", use(recipe([filter("a", "1"), derive("b", "double", "[x] * 2"), step("reverse-rows", {}, "c"), step("index-column", { outputName: "no", start: 1, step: 1 }, "d")])), "four steps", { notes: true });
    // the order matters: the filter reads the column the derive step made
    await equalFold(engine, t, "use-recipe", use(recipe([derive("a", "double", "[x] * 2"), filter("b", "5", "double")])), "derive then filter", { notes: true });
    await equalFold(engine, t, "use-recipe", use(recipe([filter("a", "5", "double"), derive("b", "double", "[x] * 2")])), "filter on a column that is not made yet", { notes: true }).then(
      () => expect.unreachable("the column is not there yet"),
      () => undefined,
    );
  });

  it("counts the steps that are on, writes 'step' and 'steps' as the step does, and follows the newest copy only in its words", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, ROWS);
    const off = { ...derive("b", "never", "[x] + 1"), enabled: false };
    await equalFold(engine, t, "use-recipe", use(recipe([filter("a", "0"), off, derive("c", "twice", "[n] * 2")])), "a step switched off", { notes: true });
    await equalFold(engine, t, "use-recipe", use(recipe([filter("a", "0")])), "one step", { notes: true });
    await equalFold(engine, t, "use-recipe", use(recipe([off])), "one step, switched off", { notes: true });
    await equalFold(engine, t, "use-recipe", use(recipe([])), "no steps", { notes: true });
    await equalFold(engine, t, "use-recipe", use(recipe([filter("a", "0"), derive("c", "twice", "[n] * 2")], { follow: "latest" })), "the newest copy", { notes: true });
    await equalFold(engine, t, "use-recipe", use(recipe([filter("a", "0"), derive("c", "twice", "[n] * 2")], { follow: "snapshot" })), "the snapshot", { notes: true });
  });

  it("puts the values given to the recipe's parameters into its steps", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, ROWS);
    // a number given whole to a filter's value reaches it as a number, which the filter's fold does not take (it stays in memory); text does, and so does a number written inside a formula
    const parameters: RecipeParameter[] = [{ name: "minimum", type: "string", default: "2" }];
    const steps = [filter("a", "{{minimum}}")];
    await equalFold(engine, t, "use-recipe", use(recipe(steps, { parameters })), "the default", { notes: true });
    await equalFold(engine, t, "use-recipe", use(recipe(steps, { parameters, values: { minimum: "4" } })), "a value given", { notes: true });
    await equalFold(engine, t, "use-recipe", use(recipe(steps, { parameters, values: { minimum: "-10" } })), "everything kept", { notes: true });
    await equalFold(engine, t, "use-recipe", use(recipe(steps, { parameters, values: { minimum: "100" } })), "nothing kept", { notes: true });
    const factor: RecipeParameter[] = [{ name: "k", type: "number", default: 3 }];
    const scaled = [derive("a", "scaled", "[x] * {{k}}")];
    await equalFold(engine, t, "use-recipe", use(recipe(scaled, { parameters: factor })), "a number inside a formula", { notes: true });
    await equalFold(engine, t, "use-recipe", use(recipe(scaled, { parameters: factor, values: { k: 10 } })), "another number inside a formula", { notes: true });
    await staysInMemory(engine, t, "use-recipe", use(recipe([filter("a", "{{k}}")], { parameters: factor })), "a number given whole to a filter");
    // a parameter that is not declared, or has no value, is stopped by the step in memory
    await staysInMemory(engine, t, "use-recipe", use(recipe(steps)), "a parameter nobody declared");
    await staysInMemory(engine, t, "use-recipe", use(recipe(steps, { parameters: [{ name: "minimum", type: "number" }] })), "a parameter with no value");
  });

  it("runs a recipe inside a recipe, and keeps going when an inner step is a check that holds", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, ROWS);
    const inner = recipe([filter("i1", "0"), derive("i2", "half", "[x] / 2")], { id: "inner", name: "Inner" });
    await equalFold(engine, t, "use-recipe", use(recipe([step("use-recipe", use(inner), "o1"), derive("o2", "label", 'IF([half] > 1, "big", "small")')], { name: "Outer" })), "inside", { notes: true });
    await equalFold(engine, t, "use-recipe", use(recipe([step("assert-not-null", { columns: ["id"] }, "a"), filter("b", "2")])), "a check that holds", { notes: true });
  });

  it("stays in memory when a step of the recipe does not fold", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, ROWS);
    await staysInMemory(engine, t, "use-recipe", use(recipe([filter("a", "0"), step("tfidf-vectorize", { column: "grp" }, "b")])), "a step that reads the whole column");
    await staysInMemory(engine, t, "use-recipe", use(recipe([step("apply-per-group", { groupBy: ["grp"], recipe: recipe([filter("z", "0")]) }, "a")])), "a recipe run for each group");
    await staysInMemory(engine, t, "use-recipe", use(recipe([step("custom-code", { code: "return df;" }, "a")])), "the person's own code");
  });

  it("stays in memory for what the step in memory would stop at", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, ROWS);
    await staysInMemory(engine, t, "use-recipe", use(recipe([filter("a", "1", "nope")])), "a column the table does not have");
    await staysInMemory(engine, t, "use-recipe", use(recipe([step("filter-rows", { conditions: [], logic: "AND" }, "a")])), "a setting left empty");
    await staysInMemory(engine, t, "use-recipe", use(recipe([derive("a", "bad", "[x] +* 2")])), "a formula that cannot be read");
    await staysInMemory(engine, t, "use-recipe", use(recipe([step("join", { rightColumn: "id", leftColumn: "id" }, "a")])), "a step that needs a second table");
    await staysInMemory(engine, t, "use-recipe", use(recipe([step("assert-not-null", { columns: ["n"] }, "a")])), "a check that fails");
    // each of these folds on its own (the step's folder does not look at the setting or the column), so it is the recipe's own look at the step that stops it
    await staysInMemory(engine, t, "use-recipe", use(recipe([step("keep-rows", {}, "a")])), "a setting the step asks for, left empty");
    await staysInMemory(engine, t, "use-recipe", use(recipe([step("z-score-standardization", { columns: ["x", "nope"] }, "a")])), "a scaling of a column the table does not have");
    await staysInMemory(engine, t, "use-recipe", use(recipe([step("min-max-scaling", { columns: ["nope"] }, "a")])), "a second scaling of a column the table does not have");
    await staysInMemory(engine, t, "use-recipe", use(recipe([step("hash-column", { columns: ["grp"] }, "a")])), "a step that runs in the background");
    await staysInMemory(engine, t, "use-recipe", use(recipe([step("z-score-standardization", { columns: ["x", "later"] }, "a"), derive("b", "later", "[x] + 1")])), "a column the recipe makes only after the step");
    await equalFold(engine, t, "use-recipe", use(recipe([derive("a", "later", "[x] + 1"), step("z-score-standardization", { columns: ["x", "later"] }, "b")])), "a column the recipe made before the step", { notes: true });
    await staysInMemory(engine, t, "use-recipe", { recipe: null }, "no recipe picked");
    await staysInMemory(engine, t, "use-recipe", {}, "no setting");
  });

  it("takes a recipe of sixty steps and not sixty-one", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, ROWS);
    const many = (n: number) => recipe(Array.from({ length: n }, (_, i) => (i % 2 === 0 ? step("reverse-rows", {}, `s${i}`) : derive(`s${i}`, `c${i}`, "[x] + 1"))));
    await equalFold(engine, t, "use-recipe", use(many(60)), "sixty steps", { notes: true });
    await staysInMemory(engine, t, "use-recipe", use(many(61)), "sixty-one steps");
  });

  it("works on a table of no rows and on a bigger one", async () => {
    const engine = await realEngine();
    const steps = [filter("a", "1"), derive("b", "double", "[x] * 2"), step("index-column", { outputName: "no", start: 1, step: 1 }, "c")];
    await equalFold(engine, await foldTable(engine, COLUMNS, []), "use-recipe", use(recipe(steps)), "no rows", { notes: true });
    const many: CellValue[][] = Array.from({ length: 3000 }, (_, i) => [i, `g${i % 5}`, (i % 17) / 3, i % 7 === 0 ? null : i % 11]);
    await equalFold(engine, await foldTable(engine, COLUMNS, many), "use-recipe", use(recipe(steps)), "3000 rows", { notes: true });
  });
});
