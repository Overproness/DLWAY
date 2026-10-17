import { describe, it, expect } from "vitest";
import {
  FORMULA_FUNCTIONS,
  arityOf,
  buildCall,
  getFormulaFunction,
  searchFormulaFunctions,
  signatureOf,
} from "../../lib/formula/catalog";
import { activeCallAt, applyCompletion, completionsAt } from "../../lib/formula/autocomplete";
import { closestName, validateFormula } from "../../lib/formula/validate";
import { aggregateContextFor, evalNode, isKnownFunction, parseExpression } from "../../components/studio/dashboard/calculatedFields";
import { evaluateFormulaColumn } from "../../lib/ml/preprocessing/expressionEngine";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

const columns = [{ name: "price", type: "number" }, { name: "quantity" }, { name: "Product Name" }, { name: "region" }];

describe("catalog", () => {
  it("lists only functions the engine can run, and the engine runs all of them", () => {
    for (const fn of FORMULA_FUNCTIONS) expect(isKnownFunction(fn.name), fn.name).toBe(true);
    for (const alias of ["AVERAGE", "CEIL"]) expect(isKnownFunction(alias)).toBe(true);
  });

  it("every example parses", () => {
    for (const fn of FORMULA_FUNCTIONS) expect(() => parseExpression(fn.example), fn.example).not.toThrow();
  });

  it("every example passes the formula check against a table with those columns", () => {
    const cols = ["lat", "lon", "region_shape", "owner", "price", "sales", "score", "name", "country", "email", "city", "code", "phone", "first", "last", "notes", "sku", "file", "discount", "mobile", "home", "income", "change", "hours", "age", "area", "side", "rate", "profit", "cap", "quantity", "churn", "total", "tag", "state", "plan", "rating", "signup", "signup_text", "year", "month", "cancelled", "invoice", "ordered_at", "order", "a", "b", "birth", "cash", "comment", "cost", "created", "date", "end", "epoch", "expected", "express", "flag", "growth", "id", "lat", "m", "month_no", "n", "numerals", "observed", "order_date", "path", "price_text", "qty", "refund", "serial", "ship_date", "ship_mode", "speed", "standard", "start", "status", "text", "ts", "unit_price", "x", "y"];
    for (const fn of FORMULA_FUNCTIONS) expect(validateFormula(fn.example, cols), fn.example).toEqual([]);
  });

  it("writes signatures", () => {
    expect(signatureOf(getFormulaFunction("ROUND")!)).toBe("ROUND(number, [decimals])");
    expect(signatureOf(getFormulaFunction("CONCAT")!)).toBe("CONCAT(a, b, ...)");
  });

  it("knows how many arguments a call takes", () => {
    expect(arityOf(getFormulaFunction("ROUND")!)).toEqual({ min: 1, max: 2 });
    expect(arityOf(getFormulaFunction("CONCAT")!)).toEqual({ min: 2, max: Infinity });
    expect(arityOf(getFormulaFunction("SUM")!)).toEqual({ min: 1, max: 1 });
  });

  it("finds functions by name, alias and what they do", () => {
    expect(searchFormulaFunctions("rou")[0].name).toBe("ROUND");
    expect(searchFormulaFunctions("average")[0].name).toBe("AVG");
    expect(searchFormulaFunctions("total column")[0].name).toBe("SUM");
    expect(searchFormulaFunctions("nonsense-word-xyz")).toEqual([]);
  });

  it("limits a search to one category", () => {
    expect(searchFormulaFunctions("", "text").every((fn) => fn.category === "text")).toBe(true);
    expect(searchFormulaFunctions("sum", "text")).toEqual([]);
  });

  it("builds a call from the arguments filled in, dropping empty optional ones", () => {
    const round = getFormulaFunction("ROUND")!;
    expect(buildCall(round, ["[price]", ""])).toBe("ROUND([price])");
    expect(buildCall(round, ["[price]", "2"])).toBe("ROUND([price], 2)");
    expect(buildCall(round, ["", ""])).toBe("ROUND()");
  });
});

describe("completionsAt", () => {
  it("lists matching columns as soon as [ and a letter are typed", () => {
    const text = "[p";
    const result = completionsAt(text, text.length, columns)!;
    expect(result.items.map((i) => i.label)).toEqual(["price", "Product Name"]);
    expect(applyCompletion(text, result, result.items[0])).toEqual({ text: "[price]", caret: 7 });
  });

  it("shows only columns that start with the typed letters, not ones that merely contain them", () => {
    const cols = [{ name: "petal_length" }, { name: "petal_width" }, { name: "sepal_length" }, { name: "species" }];
    const result = completionsAt("[p", 2, cols)!;
    expect(result.items.map((i) => i.label)).toEqual(["petal_length", "petal_width"]);
  });

  it("falls back to columns that contain the letters when none start with them", () => {
    const result = completionsAt("[ength", 6, [{ name: "petal_length" }, { name: "species" }])!;
    expect(result.items.map((i) => i.label)).toEqual(["petal_length"]);
  });

  it("lists every column after a bare [", () => {
    const result = completionsAt("[", 1, columns)!;
    expect(result.items.map((i) => i.label).sort()).toEqual(["Product Name", "price", "quantity", "region"]);
  });

  it("matches the start of any word in a column name", () => {
    const result = completionsAt("[nam", 4, columns)!;
    expect(result.items.map((i) => i.label)).toEqual(["Product Name"]);
  });

  it("replaces an existing closing bracket instead of doubling it", () => {
    const text = "[pr] * 2";
    const result = completionsAt(text, 3, columns)!;
    expect(applyCompletion(text, result, result.items[0]).text).toBe("[price] * 2");
  });

  it("suggests nothing for an unknown column", () => {
    expect(completionsAt("[zzz", 4, columns)).toBeNull();
  });

  it("suggests columns and functions for a word, and puts the caret inside the brackets of a function", () => {
    const text = "SU";
    const result = completionsAt(text, 2, columns)!;
    const sum = result.items.find((i) => i.label === "SUM")!;
    expect(sum).toBeTruthy();
    expect(applyCompletion(text, result, sum)).toEqual({ text: "SUM()", caret: 4 });
  });

  it("offers a bare-typed column as [column]", () => {
    const text = "2 * qu";
    const result = completionsAt(text, text.length, columns)!;
    const item = result.items.find((i) => i.kind === "column")!;
    expect(applyCompletion(text, result, item).text).toBe("2 * [quantity]");
  });

  it("does not add a second ( when one follows", () => {
    const text = "RO(1)";
    const result = completionsAt(text, 2, columns)!;
    const round = result.items.find((i) => i.label === "ROUND")!;
    expect(applyCompletion(text, result, round).text).toBe("ROUND(1)");
  });

  it("stays quiet inside a string and when nothing has been typed", () => {
    expect(completionsAt('"pri', 4, columns)).toBeNull();
    expect(completionsAt("[price] * ", 10, columns)).toBeNull();
  });

  it("lists everything on request", () => {
    expect(completionsAt("", 0, columns, true)!.items.length).toBeGreaterThan(0);
  });

  it("offers IF keywords while typing one", () => {
    const result = completionsAt("EL", 2, [])!;
    expect(result.items.map((i) => i.label)).toEqual(expect.arrayContaining(["ELSE", "ELSEIF"]));
  });

  it("ignores a name stuck to a number", () => {
    expect(completionsAt("5pr", 3, columns)).toBeNull();
  });
});

describe("activeCallAt", () => {
  it("finds the function and the argument the caret is in", () => {
    const text = "ROUND([price] * 2, ";
    const call = activeCallAt(text, text.length)!;
    expect(call.fn.name).toBe("ROUND");
    expect(call.argIndex).toBe(1);
  });

  it("ignores commas inside nested calls, strings and column names", () => {
    const text = 'CONCAT([a, b], "x,y", UPPER(';
    const call = activeCallAt(text, text.length)!;
    expect(call.fn.name).toBe("UPPER");
    expect(activeCallAt('CONCAT([a, b], "x,y", ', 22)!.argIndex).toBe(2);
  });

  it("is null outside any call", () => {
    expect(activeCallAt("[price] * 2", 5)).toBeNull();
    expect(activeCallAt("ROUND(1)", 8)).toBeNull();
  });
});

describe("validateFormula", () => {
  const cols = ["price", "quantity"];
  it("accepts a good formula, and an empty one", () => {
    expect(validateFormula("[price] * [quantity]", cols)).toEqual([]);
    expect(validateFormula("", cols)).toEqual([]);
  });

  it("explains syntax errors", () => {
    expect(validateFormula("[price", cols)[0].message).toMatch(/closing \]/);
    expect(validateFormula("ROUND([price]", cols)[0].message).toMatch(/not closed/);
  });

  it("names a function that does not exist and suggests the nearest", () => {
    expect(validateFormula("ROUNDD([price])", cols)[0].message).toMatch(/no function called ROUNDD.*ROUND/);
  });

  it("checks how many values a function is given", () => {
    expect(validateFormula("ROUND([price], 1, 2)", cols)[0].message).toMatch(/1 to 2 values/);
    expect(validateFormula("POWER([price])", cols)[0].message).toMatch(/needs 2 values/);
    expect(validateFormula("CONCAT([price])", cols)[0].message).toMatch(/at least 2/);
  });

  it("flags a column that does not exist, with a suggestion", () => {
    expect(validateFormula("[prise] * 2", cols)[0].message).toBe("There is no column called [prise]. Did you mean [price]?");
  });

  it("does not check columns when none are known", () => {
    expect(validateFormula("[anything] * 2", [])).toEqual([]);
  });

  it("allows MIN and MAX both ways but wants one column for SUM", () => {
    expect(validateFormula("MIN([price], [quantity])", cols)).toEqual([]);
    expect(validateFormula("MIN([price])", cols)).toEqual([]);
    // an expression over columns is summarised row by row, as in Excel (SUM(price * quantity)); one that reads no column is not a column
    expect(validateFormula("SUM([price] * 2)", cols)).toEqual([]);
    expect(validateFormula("SUM(2 * 3)", cols)[0].message).toMatch(/one column/);
    expect(validateFormula("SUM([price], [quantity])", cols)[0].message).toMatch(/one column/);
  });

  it("closestName only suggests close matches", () => {
    expect(closestName("pric", ["price", "quantity"])).toBe("price");
    expect(closestName("zzzzzz", ["price", "quantity"])).toBeNull();
  });
});

describe("the engine's new functions", () => {
  const run = (src: string, row: Record<string, unknown> = {}) => evalNode(parseExpression(src), row);

  it("does the maths", () => {
    expect(run("FLOOR(4.9)")).toBe(4);
    expect(run("CEIL(4.1)")).toBe(5);
    expect(run("POWER(3, 2)")).toBe(9);
    expect(run("SIGN(-8)")).toBe(-1);
    expect(run("LN(1)")).toBe(0);
    expect(run("LN(-1)")).toBeNull();
  });

  it("does text", () => {
    expect(run('TRIM("  hi ")')).toBe("hi");
    // the default also makes a run of inner spaces one (Excel); "ends" takes only the ends (SQL, pandas)
    expect(run('TRIM("  a   b ")')).toBe("a b");
    expect(run('TRIM("  a   b ", "all")')).toBe("a b");
    expect(run('TRIM("  a   b ", "ends")')).toBe("a   b");
    expect(run('TRIM("  a   b ", "bogus")')).toBeNull();
    expect(run('LEFT("PAK-12", 3)')).toBe("PAK");
    expect(run('RIGHT("PAK-12", 2)')).toBe("12");
    expect(run('SUBSTRING("PAK-12", 5, 2)')).toBe("12");
    expect(run('SUBSTRING("PAK-12", 5)')).toBe("12");
    expect(run('REPLACE("1-2-3", "-", "")')).toBe("123");
    expect(run('CONCAT("Ada", " ", [last])', { last: "Lovelace" })).toBe("Ada Lovelace");
    expect(run('STARTSWITH("AB12", "ab")')).toBe(true);
    expect(run('ENDSWITH("a.csv", ".csv")')).toBe(true);
  });

  it("does logic", () => {
    expect(run('IIF([score] >= 50, "Pass", "Fail")', { score: 70 })).toBe("Pass");
    expect(run('IIF([score] >= 50, "Pass", "Fail")', { score: 20 })).toBe("Fail");
    expect(run('COALESCE([a], [b], "none")', { a: "", b: "x" })).toBe("x");
  });

  it("keeps MIN and MAX per-row with several values", () => {
    expect(run("MIN(4, 9)")).toBe(4);
    expect(run("MAX([a], [b])", { a: 3, b: 8 })).toBe(8);
  });
});

describe("whole-column functions", () => {
  const rows = [{ x: 2 }, { x: 3 }, { x: 5 }, { x: null }, { x: "" }];
  const ctx = aggregateContextFor(rows);
  const run = (src: string, row: Record<string, unknown> = rows[0]) => evalNode(parseExpression(src), row, ctx);

  it("summarise the whole column", () => {
    expect(run("SUM([x])")).toBe(10);
    expect(run("AVG([x])")).toBeCloseTo(10 / 3);
    expect(run("AVERAGE([x])")).toBeCloseTo(10 / 3);
    expect(run("COUNT([x])")).toBe(3);
    expect(run("MEDIAN([x])")).toBe(3);
    expect(run("MIN([x])")).toBe(2);
    expect(run("MAX([x])")).toBe(5);
    expect(run("STDEV([x])")).toBeCloseTo(Math.sqrt(((2 - 10 / 3) ** 2 + (3 - 10 / 3) ** 2 + (5 - 10 / 3) ** 2) / 2));
  });

  it("can be combined with the row's own value", () => {
    expect(run("[x] / SUM([x])", rows[2])).toBe(0.5);
  });

  it("say so when there is no column to summarise", () => {
    expect(() => evalNode(parseExpression("SUM([x])"), rows[0])).toThrow(/whole column/);
    expect(() => run("SUM(1 + 2)")).toThrow(/one column/);
  });

  it("give nothing for a column of no numbers", () => {
    expect(evalNode(parseExpression("SUM([y])"), {}, aggregateContextFor([{ y: "abc" }]))).toBeNull();
  });
});

describe("evaluateFormulaColumn", () => {
  const df: DataFrame = {
    rowCount: 3,
    columns: [
      { name: "price", type: "float64", values: [10, 20, 30] },
      { name: "name", type: "string", values: ["a", "b", "c"] },
    ],
  } as DataFrame;

  it("derives a share-of-total column", () => {
    const { values, error } = evaluateFormulaColumn(df, "[price] / SUM([price])");
    expect(error).toBeNull();
    expect(values[0]).toBeCloseTo(1 / 6);
    expect(values[2]).toBeCloseTo(0.5);
  });

  it("reports a formula that fails on every row instead of filling the column with empties", () => {
    const { error } = evaluateFormulaColumn(df, "NOPE([price])");
    expect(error).toMatch(/Unknown function "NOPE"/);
  });

  it("still tolerates a row that cannot be worked out", () => {
    const { values, error } = evaluateFormulaColumn(df, "[price] * 2");
    expect(error).toBeNull();
    expect(values).toEqual([20, 40, 60]);
  });
});
