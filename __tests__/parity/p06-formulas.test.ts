// P06 — Calculations and the formula engine, run on GlobalMart Mini: the Excel function library, plus the DAX, Tableau and KNIME ones the formula language can say
// (GOLD-50…59). Every formula and its golden value is in fixtures/formulaCases.ts.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini } from "./harness/engine";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { monthlyFrame, groupsFrame, oneRow } from "./harness/formulaTables";
import { FORMULA_CASES } from "./fixtures/formulaCases";
import { gap, ok } from "./harness/parity";
import { runOnFrame, step } from "./harness/recipe";
import { values } from "./harness/golden";
import { evaluateFormulaColumn } from "../../lib/ml/preprocessing/expressionEngine";
import { completionsAt } from "../../lib/formula/autocomplete";
import { getFormulaFunction, signatureOf } from "../../lib/formula/catalog";
import { validateFormula } from "../../lib/formula/validate";
import { parseExpression } from "../../lib/formula/engine";
import { sqlProblem } from "../../lib/pipelines/data/sqlStep";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

let engine: EngineHandle;
let enriched: Enriched;
beforeAll(async () => {
  engine = await openEngine();
  enriched = await enrichedOrders(engine, await loadMini(engine));
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const tableOf = (over: string | undefined): DataFrame => (over === "monthly" ? monthlyFrame() : over === "groups" ? groupsFrame() : over === "none" ? oneRow() : enriched.df);
const evaluate = (df: DataFrame, formula: string): unknown => {
  const result = evaluateFormulaColumn(df, formula);
  if (result.error) throw new Error(`${formula}: ${result.error}`);
  return result.values[0];
};

describe("P06 Stage B — the Excel function library on Mini (GOLD-50…56)", () => {
  for (const c of FORMULA_CASES) {
    ok(c.id, `${c.group}: ${c.formula}`, () => {
      const got = evaluate(tableOf(c.over), c.formula);
      if (typeof c.expected === "number") {
        expect(typeof got, `${c.formula} gave ${JSON.stringify(got)}`).toBe("number");
        expect(Math.abs((got as number) - c.expected), `${c.formula}: ${got} vs ${c.expected}`).toBeLessThanOrEqual(c.tolerance ?? 1e-4);
      } else expect(got).toBe(c.expected);
    });
  }
});

describe("P06 lookups on the columns of one table", () => {
  const customers = (): DataFrame => enriched.customers;
  ok("P06.S050", "XLOOKUP with a not-found value: C009 → Unknown (GOLD-52)", () => {
    expect(evaluate(customers(), 'XLOOKUP("C009", [cust_id], [name], "Unknown")')).toBe("Unknown");
    expect(evaluate(customers(), 'XLOOKUP("C004", [cust_id], [name], "Unknown")')).toBe("Diana Prince");
  });
  ok("P06.S050", "XLOOKUP match modes: exact or next smaller, wildcard, search from the last", () => {
    const df: DataFrame = { rowCount: 4, columns: [{ name: "k", type: "float64", values: [10, 20, 30, 20] }, { name: "v", type: "string", values: ["a", "b", "c", "d"] }] };
    expect(evaluate(df, "XLOOKUP(25, [k], [v], \"-\", -1)")).toBe("b");
    expect(evaluate(df, "XLOOKUP(20, [k], [v], \"-\", 0, -1)")).toBe("d");
    expect(evaluate(df, 'XLOOKUP("*", [v], [k], 0, 2)')).toBe(10);
  });
  ok("P06.S050", "MATCH and INDEX: the two-step lookup", () => {
    expect(evaluate(customers(), 'INDEX([name], MATCH("C003", [cust_id], 0))')).toBe("Chen Wei");
    expect(evaluate(customers(), 'MATCH("C003", [cust_id], 0)')).toBe(3);
  });
  ok("P06.S050", "LOOKUP: the last value not above it", () => {
    const df: DataFrame = { rowCount: 3, columns: [{ name: "lo", type: "float64", values: [0, 100, 500] }, { name: "band", type: "string", values: ["low", "mid", "high"] }] };
    expect(evaluate(df, "LOOKUP(250, [lo], [band])")).toBe("mid");
  });
  ok("P06.S050", "CHOOSE", () => expect(evaluate(oneRow(), 'CHOOSE(2, "a", "b", "c")')).toBe("b"));

  gap("P06.S050b", "VLOOKUP, HLOOKUP over a table range (VLOOKUP(\"P02\", products, 6, FALSE) → 150)", "a formula reads the columns of its own table; a range of another table is a join (P05)");
});

describe("P06 Stage A — the formula editor", () => {
  ok("P06.S001", "Autocomplete of functions and columns", () => {
    const functions = completionsAt("SUMI", 4, [{ name: "sales" }]);
    expect(functions?.items.map((i) => i.label)).toEqual(expect.arrayContaining(["SUMIF", "SUMIFS"]));
    const columns = completionsAt("[sa", 3, [{ name: "sales" }, { name: "qty" }]);
    expect(columns?.items.map((i) => i.label)).toEqual(["sales"]);
  });
  ok("P06.S002", "Signature help and documentation for a function", () => {
    expect(signatureOf(getFormulaFunction("XLOOKUP")!)).toBe("XLOOKUP(value, lookup column, return column, [if not found], [match mode], [search mode])");
    expect(getFormulaFunction("T.TEST")?.summary).toMatch(/paired/);
  });
  ok("P06.S003", "Validation as you type: an unknown function and a wrong number of values are named, with an example", () => {
    expect(validateFormula("SUMIFX([a])", ["a"])[0].message).toMatch(/Did you mean SUMIF/);
    expect(validateFormula("LARGE([a])", ["a"])[0].message).toMatch(/LARGE needs 2 values, but has 1.*For example/);
    expect(validateFormula("LARGE([a], 2)", ["a"])).toEqual([]);
  });
  ok("P06.S004", "Comments: // to the end of the line and /* */", () => {
    expect(evaluate(oneRow(), "1 + 2 // three\n + 4 /* four */")).toBe(7);
    expect(evaluate(oneRow(), '"a//b"')).toBe("a//b");
  });
  ok("P06.S007", "Variables inside a formula (LET), each able to use the one before", () => {
    expect(evaluate(oneRow(), "LET(a, 2, b, a * 3, a + b)")).toBe(8);
    expect(() => parseExpression("LET(a, 1)")).toThrow(/pairs/);
  });
  ok("P06.S011", "Errors become empty cells: IFERROR, ISERROR, IFNA; the language has no #DIV/0! or #N/A values", () => {
    expect(evaluate(oneRow(), "ISERROR(1 / 0)")).toBe(true);
    expect(evaluate(oneRow(), "1 / 0")).toBeNull();
  });
  ok("P06.S062", "& joins text, binding looser than + and tighter than a comparison, as in Excel", () => {
    expect(evaluate(oneRow(), '"a" & 1 + 2 & "b"')).toBe("a3b");
    expect(evaluate(oneRow(), '"a" & "b" = "ab"')).toBe(true);
  });
  ok("P06.S065", "Quotes inside a text are doubled, as in Excel", () => {
    expect(evaluate(oneRow(), '"say ""hi"""')).toBe('say "hi"');
  });

  gap("P06.S005", "Drag fields into the editor", "fields are inserted by click or typing");
  gap("P06.S006", "Ad-hoc calculation typed on a chart shelf", "a calculation is a calculated field made first");
  gap("P06.S008", "User-defined functions (LAMBDA, custom functions, DAX functions)", "no function definitions; a recipe's parameters are the nearest");
  gap("P06.S009", "Evaluate a formula step by step", "a formula shows its result, not its steps");
  gap("P06.S010", "Trace precedents and dependents", "no formula auditing");
});

describe("P06 what the language does not have", () => {
  gap("P06.S025", "SUBTOTAL / AGGREGATE (ignore hidden rows or errors)", "no hidden rows; a filter step removes them");
  gap("P06.S026", "MMULT, MINVERSE, MDETERM, SERIESSUM", "no matrices or arrays");
  gap("P06.S040", "FORECAST.ETS, .CONFINT, .SEASONALITY, .STAT", "exponential smoothing is on charts (P09); no function");
  gap("P06.S043", "FREQUENCY and PROB (arrays)", "no array results; the Bin step and a Group by count give the same table");
  gap("P06.S051", "FILTER, UNIQUE, SORT, SORTBY, TAKE, DROP, SEQUENCE and the other dynamic-array functions", "a formula gives one value per row; arrays are tables, made with the Transform steps");
  gap("P06.S054", "TAKE / DROP / CHOOSECOLS / VSTACK / HSTACK / TOROW / WRAPROWS", "no arrays");
  gap("P06.S055", "GROUPBY, PIVOTBY, PERCENTOF", "Group by and Pivot are steps");
  gap("P06.S056", "OFFSET, INDIRECT, ADDRESS, ROW(S), COLUMN(S), TRANSPOSE, HYPERLINK, FORMULATEXT", "no cell references");
  gap("P06.S057", "Spill ranges and implicit intersection", "no spreadsheet grid (P14)");
  gap("P06.S058", "MAP, REDUCE, SCAN, BYROW, BYCOL", "no LAMBDA; a running total is RUNNINGTOTAL");
  gap("P06.S067", "ARRAYTOTEXT, VALUETOTEXT, TEXTSPLIT", "no arrays");
  gap("P06.S068", "TRANSLATE, DETECTLANGUAGE, COPILOT()", "AI functions are in the assistant (P19)");
  gap("P06.S093", "Bond functions: PRICE, YIELD, DURATION, ACCRINT, COUPDAYS", "loan, depreciation and cash-flow functions only");
  gap("P06.S094", "STOCKHISTORY and Data Types fields", "no data-type cells");
  gap("P06.S100", "Database functions DSUM, DAVERAGE, DCOUNT, DGET, DMAX with criteria ranges", "COUNTIFS, SUMIFS and the like do the work; no criteria ranges");
  gap("P06.S101", "CONVERT, BIN2DEC, HEX2DEC, BITAND, COMPLEX, IMSUM, DELTA", "BASE and DECIMAL convert bases; no engineering functions");
  gap("P06.S102", "WEBSERVICE, FILTERXML, ENCODEURL", "a table is read from the web in the Data Hub, not by a formula");
  gap("P06.S103", "CUBEVALUE, CUBEMEMBER, CUBESET against the data model", "no cube formulas");
  gap("P06.S104", "GETPIVOTDATA", "no PivotTable in a grid (P14)");
  gap("P06.S120", "Power Query M: Table.*, Text.*, List.*, Record.*, try … otherwise, let … in, custom functions", "recipes are steps with a code view in SQL and pandas; M is not the language");
  gap("P06.S143", "DAX table functions: FILTER, VALUES, SUMMARIZE, ADDCOLUMNS, TOPN, GENERATE, CROSSJOIN, UNION, INTERSECT", "a measure gives a number; tables are made by steps");
  gap("P06.S144", "DAX context functions: HASONEVALUE, SELECTEDVALUE, ISFILTERED, ISINSCOPE, EARLIER, RELATED, RELATEDTABLE, LOOKUPVALUE", "no filter context across a model's relationships");
  gap("P06.S145", "Time intelligence: TOTALYTD, SAMEPERIODLASTYEAR, DATEADD on a model, DATESBETWEEN, CLOSINGBALANCE", "no date table or time-intelligence functions");
  gap("P06.S146", "DAX window functions: OFFSET, INDEX, WINDOW, ORDERBY, PARTITIONBY", "the OVER form and PREVIOUS / NEXT cover the common cases");
  gap("P06.S148", "PATH, PATHITEM, PATHLENGTH, PATHCONTAINS (parent–child)", "no hierarchy functions (P07)");
  gap("P06.S153", "DAX query view: EVALUATE, DEFINE MEASURE", "no query language over the model; SQL runs over tables");
  gap("P06.S154", "Quick measures (running total, % of total, YoY, weighted average, star rating)", "the field menu offers percent of total, average, running total, difference, rank");
  gap("P06.S174", "Tableau LOD: {FIXED}, {INCLUDE}, {EXCLUDE}, {MIN([date])}", "FIXED is OVER([column]) or CALCULATE(…, ALLEXCEPT(…)); INCLUDE and EXCLUDE have no form");
  gap("P06.S175", "Table calculations: WINDOW_*, LOOKUP, PREVIOUS_VALUE, TOTAL, RANK_DENSE, SCRIPT_*", "RUNNINGTOTAL, MOVINGAVERAGE, PREVIOUS, NEXT, RANK, PERCENTOFTOTAL; the rest are not functions");
  gap("P06.S177", "Spatial functions: MAKEPOINT, MAKELINE, DISTANCE, BUFFER, INTERSECTS", "no geometry functions (P11)");
  gap("P06.S178", "USERNAME, FULLNAME, ISMEMBEROF", "no user functions (P17)");
  gap("P06.S179", "RAWSQL pass-through", "SQL is a step of its own");
  gap("P06.S193", "KNIME Column Expressions: multi-column, multi-line", "one formula makes one column");
  gap("P06.S197", "Flow-variable-driven expressions ($${Dthreshold}$$)", "recipe parameters ({{name}}) fill steps, not formulas");
  gap("P06.S210", "Qlik set analysis", "no associative model");
  gap("P06.S211", "LookML measures, derived tables and Liquid templating", "no LookML");
  gap("P06.S213", "Google Sheets QUERY(), ARRAYFORMULA, IMPORTRANGE, GOOGLEFINANCE", "no spreadsheet grid");
});

describe("P06 the same calculation by every route", () => {
  ok("P06.S190", "Math formula: qty × unit_price × (1 − discount) in a Derive column step = GOLD-02", async () => {
    const out = await runOnFrame(enriched.df, [step("derive-column", { outputName: "check", formulaExpression: "ROUND([qty] * [unit_price] * (1 - [discount]), 2)" })]);
    expect(values(out.df, "check")).toEqual(values(enriched.df, "sales"));
  });
  ok("P06.S192", "Rule engine: ordered rules, the first that matches wins", () => {
    expect(evaluate(oneRow(), 'IFS(1 > 2, "a", 2 > 1, "b", TRUE(), "c")')).toBe("b");
  });
  ok("P06.S214", "SQL as a calculation language: a SELECT over the tables data / other / third is checked, then run in DuckDB", async () => {
    expect(sqlProblem("SELECT region, SUM(qty) FROM data GROUP BY region")).toBeNull();
    expect(sqlProblem("DROP TABLE data")).not.toBeNull();
    const result = await engine.query("SELECT 6 * 7 AS answer");
    expect(result.rows[0][0]).toBe(42);
  });
});
