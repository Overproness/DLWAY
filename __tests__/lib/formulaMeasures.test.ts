import { describe, it, expect } from "vitest";
import {
  aggregateContextFor,
  compileMeasures,
  evalNode,
  evaluateMeasure,
  isKnownFunction,
  isMeasureExpression,
  parseExpression,
} from "../../components/studio/dashboard/calculatedFields";
import { computeWidgetChartData, type WidgetChartContext } from "../../components/studio/dashboard/chartData";
import { ROWS_FIELD } from "../../components/studio/dashboard/aggFns";
import { createShelfState, DEFAULT_MARKS, type CalculatedField, type DashboardWidget, type Field } from "../../components/studio/dashboard/types";

type Row = Record<string, unknown>;
const run = (src: string, row: Row = {}, rows?: Row[]) => evalNode(parseExpression(src), row, rows ? aggregateContextFor(rows) : undefined);

describe("empty cells and bad numbers in arithmetic (D4)", () => {
  it("dividing by zero gives an empty cell, and DIVIDE can name another answer", () => {
    expect(run("1 / 0")).toBeNull();
    expect(run("[a] / [b]", { a: 5, b: 0 })).toBeNull();
    expect(run("5 % 0")).toBeNull();
    expect(run("DIVIDE(10, 4)")).toBe(2.5);
    expect(run("DIVIDE(10, 0)")).toBeNull();
    expect(run("DIVIDE(10, 0, 0)")).toBe(0);
    expect(run("DIVIDE([a], [b], -1)", { a: 1, b: "" })).toBe(-1);
  });

  it("text that is not a number, and empty cells, give an empty result instead of 0", () => {
    expect(run("[a] * 2", { a: "abc" })).toBeNull();
    expect(run("[a] + [b]", { a: 1, b: null })).toBeNull();
    expect(run("[a] - 1", { a: "" })).toBeNull();
    expect(run("-[a]", { a: "n/a" })).toBeNull();
    expect(run("ABS([a])", { a: "x" })).toBeNull();
  });

  it("still reads numbers written as text, with a thousands comma", () => {
    expect(run("[a] * 2", { a: "21" })).toBe(42);
    expect(run("[a] + 1", { a: "1,200" })).toBe(1201);
  });

  it("joins when either side is real text, and true counts as 1", () => {
    expect(run('"a" + "b"')).toBe("ab");
    expect(run('[name] + 5', { name: "id" })).toBe("id5");
    expect(run("TRUE + 1")).toBe(2);
  });

  it("an empty cell is neither greater nor smaller, and two empty cells are equal", () => {
    expect(run("[a] > 3", { a: null })).toBe(false);
    expect(run("[a] <= 3", { a: "" })).toBe(false);
    expect(run("[a] = [b]", { a: null, b: "" })).toBe(true);
    expect(run('[a] = "x"', { a: null })).toBe(false);
  });

  it("compares a true/false column with true and with Yes/No", () => {
    expect(run('[Churn] = "Yes"', { Churn: true })).toBe(true);
    expect(run("[Churn] = TRUE", { Churn: "Yes" })).toBe(true);
    expect(run("[Churn] = TRUE", { Churn: "No" })).toBe(false);
    expect(run('IF([Churn], "stays", "leaves")', { Churn: "No" })).toBe("leaves");
  });
});

describe("the added functions", () => {
  it("does arithmetic by name", () => {
    expect(run("ADD(2, 3)")).toBe(5);
    expect(run("SUBTRACT(2, 3)")).toBe(-1);
    expect(run("MULTIPLY(4, 2.5)")).toBe(10);
    expect(run("MULTIPLY([a], [b])", { a: 3, b: "" })).toBeNull();
    expect(run("MOD(-7, 3)")).toBe(2);
    expect(run("MOD(7, 0)")).toBeNull();
    expect(run("QUOTIENT(7, 2)")).toBe(3);
    expect(run("QUOTIENT(-7, 2)")).toBe(-3);
    expect(run("INT(-4.2)")).toBe(-5);
  });

  it("rounds three ways, away from zero when it is a tie", () => {
    expect(run("ROUND(2.5)")).toBe(3);
    expect(run("ROUND(-2.5)")).toBe(-3);
    expect(run("ROUND(1.005, 2)")).toBe(1.01);
    expect(run("ROUND(1234.5678, -2)")).toBe(1200);
    expect(run("ROUNDUP(3.141, 2)")).toBe(3.15);
    expect(run("ROUNDUP(-3.141, 2)")).toBe(-3.15);
    expect(run("ROUNDDOWN(3.149, 2)")).toBe(3.14);
    expect(run("TRUNC(-3.9)")).toBe(-3);
    expect(run("MROUND(10, 3)")).toBe(9);
  });

  it("does logarithms, constants and limits", () => {
    expect(run("LOG(100)")).toBeCloseTo(2);
    expect(run("LOG(8, 2)")).toBeCloseTo(3);
    expect(run("LOG10(1000)")).toBeCloseTo(3);
    expect(run("LOG2(8)")).toBeCloseTo(3);
    expect(run("LOG(-1)")).toBeNull();
    expect(run("PI()")).toBeCloseTo(Math.PI);
    expect(run("SQRT(-4)")).toBeNull();
    expect(run("CLAMP(15, 0, 10)")).toBe(10);
    expect(run("CLAMP(-5, 0, 10)")).toBe(0);
    expect(run("MIN(4, [a], 9)", { a: "" })).toBe(4);
  });

  it("chooses with IF written like a function, IFS and SWITCH", () => {
    expect(run('IF([score] >= 50, "Pass", "Fail")', { score: 70 })).toBe("Pass");
    expect(run('IF([score] >= 50, "Pass")', { score: 20 })).toBeNull();
    expect(run('1 + IF(TRUE, 2, 3)')).toBe(3);
    expect(run('IF [score] >= 50 THEN "Pass" ELSE "Fail" END', { score: 70 })).toBe("Pass");
    expect(run('IFS([s] >= 90, "A", [s] >= 80, "B", TRUE, "C")', { s: 85 })).toBe("B");
    expect(run('IFS([s] >= 90, "A")', { s: 10 })).toBeNull();
    expect(run('SWITCH([plan], "a", 1, "b", 2, 0)', { plan: "b" })).toBe(2);
    expect(run('SWITCH([plan], "a", 1, "b", 2, 0)', { plan: "z" })).toBe(0);
    expect(run('SWITCH([plan], "a", 1)', { plan: "z" })).toBeNull();
  });

  it("only works out the branch it picks", () => {
    expect(run("IF(TRUE, 1, 1 / 0 + UNKNOWNFN(1))")).toBe(1);
  });

  it("does AND, OR, XOR, IN, BETWEEN and the type checks", () => {
    expect(run("AND(TRUE, 1 < 2, [a] > 0)", { a: 1 })).toBe(true);
    expect(run("AND(TRUE, FALSE)")).toBe(false);
    expect(run("OR(FALSE, [a] > 5)", { a: 1 })).toBe(false);
    expect(run("XOR(TRUE, TRUE)")).toBe(false);
    expect(run("NOT(FALSE)")).toBe(true);
    expect(run('IN([c], "PK", "IN", "US")', { c: "IN" })).toBe(true);
    expect(run('IN([c], "PK", "IN")', { c: "US" })).toBe(false);
    expect(run("BETWEEN(5, 1, 10)")).toBe(true);
    expect(run("BETWEEN(11, 1, 10)")).toBe(false);
    expect(run("ISNUMBER([a])", { a: "12" })).toBe(true);
    expect(run("ISNUMBER([a])", { a: "x" })).toBe(false);
    expect(run("ISTEXT([a])", { a: "x" })).toBe(true);
    expect(run("ISTEXT([a])", { a: "12" })).toBe(false);
    expect(run("ISBLANK([a])", { a: "  " })).toBe(true);
    expect(run("BLANK()")).toBeNull();
  });

  it("IFERROR gives the fallback when a value cannot be worked out", () => {
    expect(run("IFERROR(1 / 0, 0)")).toBe(0);
    expect(run("IFERROR([a] * 2, -1)", { a: "x" })).toBe(-1);
    expect(run("IFERROR([a] * 2, -1)", { a: 4 })).toBe(8);
  });

  it("accepts the names people know from other tools", () => {
    for (const name of ["AVERAGE", "MEAN", "COUNTD", "NUNIQUE", "CEILING", "MID", "LENGTH", "CONCATENATE", "COUNTA", "ISBLANK", "POW", "TOTAL", "STDDEV"]) {
      expect(isKnownFunction(name), name).toBe(true);
    }
    const rows = [{ x: 1 }, { x: 2 }, { x: 2 }];
    expect(run("MEAN([x])", {}, rows)).toBeCloseTo(5 / 3);
    expect(run("COUNTD([x])", {}, rows)).toBe(2);
    expect(run('MID("PAK-12", 5, 2)')).toBe("12");
    expect(run("CEILING(1.2)")).toBe(2);
  });
});

describe("the added whole-column functions", () => {
  const rows: Row[] = [
    { id: "a", amount: 10, churn: "Yes", tenure: 3 },
    { id: "b", amount: 20, churn: "No", tenure: 8 },
    { id: "a", amount: 30, churn: "Yes", tenure: 8 },
    { id: "c", amount: "", churn: "No", tenure: 14 },
    { id: "d", amount: null, churn: "Yes", tenure: 20 },
  ];
  const calc = (src: string) => run(src, {}, rows);

  it("counts rows, distinct values and blanks", () => {
    expect(calc("COUNTROWS()")).toBe(5);
    expect(calc("DISTINCTCOUNT([id])")).toBe(4);
    expect(calc("COUNT([amount])")).toBe(3);
    expect(calc("COUNTBLANK([amount])")).toBe(2);
  });

  it("summarises numbers", () => {
    expect(calc("PRODUCT([amount])")).toBe(6000);
    expect(calc("MODE([tenure])")).toBe(8);
    expect(calc("VARP([amount])")).toBeCloseTo(200 / 3);
    expect(calc("VAR([amount])")).toBeCloseTo(100);
    expect(calc("STDEVP([amount])")).toBeCloseTo(Math.sqrt(200 / 3));
    expect(calc("PERCENTILE([tenure], 0.5)")).toBe(8);
    expect(calc("PERCENTILE([tenure], 0)")).toBe(3);
    expect(calc("PERCENTILE([tenure], 1)")).toBe(20);
    expect(calc("PERCENTILE([tenure], 0.25)")).toBe(8);
  });

  it("summarises only the rows that meet a condition", () => {
    expect(calc('COUNTIF([churn] = "Yes")')).toBe(3);
    expect(calc('COUNTIF([churn] = "Yes" AND [tenure] > 5)')).toBe(2);
    expect(calc('SUMIF([amount], [churn] = "Yes")')).toBe(40);
    expect(calc('AVERAGEIF([amount], [churn] = "Yes")')).toBe(20);
    expect(calc("MINIF([amount], [tenure] > 5)")).toBe(20);
    expect(calc("MAXIF([amount], [tenure] > 5)")).toBe(30);
    expect(calc('DISTINCTCOUNTIF([id], [churn] = "Yes")')).toBe(2);
    expect(calc('COUNTIF([churn] = "Maybe")')).toBe(0);
  });

  it("says what is wrong when a call is not written right", () => {
    expect(() => calc("COUNTIF([churn])")).not.toThrow();
    expect(() => calc("COUNTIF()")).toThrow(/needs a condition/);
    expect(() => calc("SUMIF([amount])")).toThrow(/column and a condition/);
    expect(() => calc("SUMIF(1, [x] > 1)")).toThrow(/column and a condition/);
    expect(() => calc("PERCENTILE([tenure])")).toThrow(/column and a fraction/);
  });

  it("leaves a column's Yes/No as 1 and 0 when summing", () => {
    expect(calc("SUM([churn])")).toBe(3);
    expect(calc("AVG([churn])")).toBeCloseTo(0.6);
  });
});

describe("telling a measure from a column", () => {
  const isMeasure = (src: string, names: string[] = []) => isMeasureExpression(parseExpression(src), new Set(names));

  it("is a measure when it summarises columns and reads no row's own cell", () => {
    expect(isMeasure("SUM([a])")).toBe(true);
    expect(isMeasure("SUM([a]) / COUNT([a])")).toBe(true);
    expect(isMeasure('100 * COUNTIF([Churn] = "Yes") / COUNTROWS()')).toBe(true);
    expect(isMeasure("ROUND(AVG([a]), 1)")).toBe(true);
    expect(isMeasure("MIN([a])")).toBe(true);
    expect(isMeasure("DISTINCTCOUNT([id])")).toBe(true);
  });

  it("is a column when it reads the row", () => {
    expect(isMeasure("[a] * 2")).toBe(false);
    expect(isMeasure("[a] / SUM([a])")).toBe(false);
    expect(isMeasure("MIN([a], [b])")).toBe(false);
    expect(isMeasure("1 + 2")).toBe(false);
  });

  it("may name other measures", () => {
    expect(isMeasure("DIVIDE([Churned], [Total])", ["Churned", "Total"])).toBe(true);
    expect(isMeasure("DIVIDE([Churned], [Total])", ["Churned"])).toBe(false);
  });

  it("settles measures that name each other, in whatever order they were made", () => {
    const field = (id: string, name: string, expression: string, resultType: "measure" | "dimension" = "measure"): CalculatedField => ({ id, name, expression, resultType, datasetId: "d" }) as CalculatedField;
    const compiled = compileMeasures([
      field("3", "Churn Rate", "DIVIDE([Churned], [Total])"),
      field("1", "Total", "DISTINCTCOUNT([id])"),
      field("2", "Churned", 'COUNTIF([Churn] = "Yes")'),
      field("4", "Double", "[price] * 2"),
      field("5", "Label", 'IF(SUM([x]) > 1, "a", "b")', "dimension"),
    ]);
    expect([...compiled.byName.keys()].sort()).toEqual(["Churn Rate", "Churned", "Total"]);
    expect(compiled.byId.has("__calc_3")).toBe(true);
    expect(compiled.byId.has("__calc_4")).toBe(false);
    expect(compiled.byId.has("__calc_5")).toBe(false);
  });

  it("works one out on the rows it is given", () => {
    const rows: Row[] = [{ id: 1, Churn: "Yes" }, { id: 2, Churn: "No" }, { id: 3, Churn: "No" }, { id: 4, Churn: "Yes" }];
    const names = new Map([
      ["Total", parseExpression("DISTINCTCOUNT([id])")],
      ["Churned", parseExpression('COUNTIF([Churn] = "Yes")')],
    ]);
    const rate = parseExpression("DIVIDE([Churned], [Total])");
    expect(evaluateMeasure(rate, rows, names)).toBe(0.5);
    expect(evaluateMeasure(rate, rows.slice(0, 3), names)).toBeCloseTo(1 / 3);
    expect(evaluateMeasure(rate, [], names)).toBeNull();
  });

  it("reports a measure that refers to itself, naming the way round", () => {
    const names = new Map([
      ["A", parseExpression("[B] + 1")],
      ["B", parseExpression("[A] + 1")],
    ]);
    expect(() => evalNode(parseExpression("[A]"), {}, aggregateContextFor([], names))).toThrow(/A refers to itself through B/);
    expect(evaluateMeasure(parseExpression("[A]"), [], names)).toBeNull();
    expect(() => evalNode(parseExpression("[S]"), {}, aggregateContextFor([], new Map([["S", parseExpression("[S] * 2")]])))).toThrow(/S refers to itself$/);
  });
});

describe("a measure on a chart is worked out per bar, not summed (the 186.9K card)", () => {
  const dimension = (id: string): Field => ({ id, name: id, type: "dimension" }) as Field;
  const calcField = (id: string, name: string, expression: string): CalculatedField => ({ id, name, expression, resultType: "measure", datasetId: "d1" }) as CalculatedField;
  const asField = (cf: CalculatedField): Field => ({ id: `__calc_${cf.id}`, name: cf.name, type: "measure", calc: true, formulaMeasure: true }) as Field;
  const widget = (chartType: string, patch: Partial<DashboardWidget["shelves"]>): DashboardWidget => ({
    id: "w1",
    chartType,
    shelves: { ...createShelfState(), ...patch },
    marks: { ...DEFAULT_MARKS },
    datasetId: "d1",
    x: 0,
    y: 0,
    width: 320,
    height: 280,
  });

  // 8 customers: Male 4 (2 churned = 50%), Female 4 (1 churned = 25%). Overall 3 / 8 = 37.5%.
  const records: Row[] = [
    { customerID: "m1", gender: "Male", Churn: "Yes", tenure: 2, spend: 10 },
    { customerID: "m2", gender: "Male", Churn: "No", tenure: 5, spend: 20 },
    { customerID: "m3", gender: "Male", Churn: "Yes", tenure: 9, spend: 30 },
    { customerID: "m4", gender: "Male", Churn: "No", tenure: 14, spend: 40 },
    { customerID: "f1", gender: "Female", Churn: "No", tenure: 3, spend: 50 },
    { customerID: "f2", gender: "Female", Churn: "No", tenure: 7, spend: 60 },
    { customerID: "f3", gender: "Female", Churn: "Yes", tenure: 11, spend: 70 },
    { customerID: "f4", gender: "Female", Churn: "No", tenure: 16, spend: 80 },
  ];
  const rate = calcField("rate", "Churn Rate %", '100 * COUNTIF([Churn] = "Yes") / COUNTROWS()');
  const customers = calcField("cust", "Total Customers", "DISTINCTCOUNT([customerID])");
  const churned = calcField("churned", "Churned Customers", 'COUNTIF([Churn] = "Yes")');
  const share = calcField("ratio", "Churn Rate", "DIVIDE([Churned Customers], [Total Customers])");
  const ctx = (calculatedFields: CalculatedField[]): WidgetChartContext => ({
    parameters: [],
    sources: [],
    datasetCache: { d1: { id: "d1", name: "d1", headers: ["customerID", "gender", "Churn", "tenure", "spend"], records } as never },
    aggregateCache: {},
    calculatedFields,
    conditionsFor: () => [],
  });
  const byName = (result: ReturnType<typeof computeWidgetChartData>, key: string) => Object.fromEntries(result.chartData.map((d) => [d.name, d[key]]));

  it("a card shows the rate itself (37.5), not the rate times the number of rows", () => {
    const result = computeWidgetChartData(widget("card", { rows: [asField(rate)] }), ctx([rate]));
    expect(result.chartData[0][asField(rate).id]).toBeCloseTo(37.5);
  });

  it("each bar shows that bar's own rate", () => {
    const result = computeWidgetChartData(widget("bar", { columns: [dimension("gender")], rows: [asField(rate)] }), ctx([rate]));
    const rates = byName(result, asField(rate).id);
    expect(rates.Male).toBeCloseTo(50);
    expect(rates.Female).toBeCloseTo(25);
  });

  it("a total is the measure over all the rows, not the sum of the bars", () => {
    const bars = computeWidgetChartData(widget("bar", { columns: [dimension("gender")], rows: [asField(rate)] }), ctx([rate]));
    const barsTotal = bars.chartData.reduce((sum, d) => sum + Number(d[asField(rate).id]), 0);
    const card = computeWidgetChartData(widget("card", { rows: [asField(rate)] }), ctx([rate]));
    expect(barsTotal).toBeCloseTo(75);
    expect(Number(card.chartData[0][asField(rate).id])).not.toBeCloseTo(barsTotal);
  });

  it("measures that name other measures work out per bar, and a bar by a numeric field's bins keeps its own rate", () => {
    const result = computeWidgetChartData(widget("bar", { columns: [dimension("gender")], rows: [asField(share)] }), ctx([customers, churned, share]));
    const rates = byName(result, asField(share).id);
    expect(rates.Male).toBeCloseTo(0.5);
    expect(rates.Female).toBeCloseTo(0.25);
    const counts = computeWidgetChartData(widget("bar", { columns: [dimension("gender")], rows: [asField(customers)] }), ctx([customers]));
    expect(byName(counts, asField(customers).id)).toEqual({ Male: 4, Female: 4 });
  });

  it("each colour series is that series' own value in each bar", () => {
    const result = computeWidgetChartData(widget("bar", { columns: [dimension("gender")], rows: [asField(customers)], color: [dimension("Churn")] }), ctx([customers]));
    const male = result.chartData.find((d) => d.name === "Male")!;
    const female = result.chartData.find((d) => d.name === "Female")!;
    expect(male).toMatchObject({ Yes: 2, No: 2 });
    expect(female).toMatchObject({ Yes: 1, No: 3 });
  });

  it("a plain row-level formula is still summed with the field's own function", () => {
    const double = { id: "dbl", name: "Double", expression: "[spend] * 2", resultType: "measure", datasetId: "d1" } as CalculatedField;
    const field = { id: "__calc_dbl", name: "Double", type: "measure", calc: true, agg: "sum" } as Field;
    const result = computeWidgetChartData(widget("bar", { columns: [dimension("gender")], rows: [field] }), ctx([double]));
    expect(byName(result, "__calc_dbl")).toEqual({ Male: 200, Female: 520 });
  });

  it("Number of rows still works next to measures", () => {
    const result = computeWidgetChartData(widget("bar", { columns: [dimension("gender")], rows: [ROWS_FIELD, asField(rate)] }), ctx([rate]));
    expect(result.chartData.find((d) => d.name === "Male")).toMatchObject({ __rows__: 4 });
  });
});

describe("the catalogue and the engine stay in step", () => {
  it("lists every function the engine runs", async () => {
    const { engineFunctionNames } = await import("../../components/studio/dashboard/calculatedFields");
    const { getFormulaFunction } = await import("../../lib/formula/catalog");
    const missing = engineFunctionNames().filter((name) => !getFormulaFunction(name));
    expect(missing).toEqual([]);
  });

  it("finds a function by the name people know it by", async () => {
    const { getFormulaFunction, searchFormulaFunctions } = await import("../../lib/formula/catalog");
    expect(getFormulaFunction("MEAN")?.name).toBe("AVG");
    expect(getFormulaFunction("COUNTD")?.name).toBe("DISTINCTCOUNT");
    expect(getFormulaFunction("CEILING")?.name).toBe("CEIL");
    expect(searchFormulaFunctions("average")[0].name).toBe("AVG");
    expect(searchFormulaFunctions("count distinct")[0].name).toBe("DISTINCTCOUNT");
    expect(searchFormulaFunctions("multiply")[0].name).toBe("MULTIPLY");
    expect(searchFormulaFunctions("divide")[0].name).toBe("DIVIDE");
  });
});

describe("checking the added functions", () => {
  const cols = ["churn", "amount", "id", "age"];
  const check = async (text: string) => (await import("../../lib/formula/validate")).validateFormula(text, cols).map((issue) => issue.message);

  it("accepts good calls", async () => {
    for (const text of ['COUNTIF([churn] = "Yes")', 'SUMIF([amount], [churn] = "Yes")', "DISTINCTCOUNT([id])", "COUNTROWS()", "PERCENTILE([amount], 0.9)", "DIVIDE(1, 2, 0)", "IF([age] > 1, 1, 2)", 'IFS([age] > 1, "a", TRUE, "b")', "MEAN([amount])", "MIN([age])", "MIN([age], [amount])"]) {
      expect(await check(text), text).toEqual([]);
    }
  });

  it("says what a condition function wants, with an example", async () => {
    expect((await check("COUNTIF()"))[0]).toMatch(/COUNTIF needs 1 value, but has 0.*COUNTIF\(condition\).*For example: COUNTIF\(\[churn\] = "Yes"\)/);
    expect((await check("SUMIF([amount])"))[0]).toMatch(/SUMIF needs 2 values, but has 1/);
  });

  it("wants a column where a column is meant", async () => {
    expect((await check("SUMIF(5, [age] > 1)"))[0]).toMatch(/needs a column for column/);
    expect((await check("DISTINCTCOUNT(5 + 1)"))[0]).toMatch(/takes one column/);
    // an expression over columns is worked out for every row first, so these are fine
    expect(await check("SUMIF([amount] * 2, [age] > 1)")).toEqual([]);
    expect(await check("DISTINCTCOUNT([id] + 1)")).toEqual([]);
    expect((await check("COUNTROWS([id])"))[0]).toMatch(/COUNTROWS needs 0 values, but has 1/);
  });

  it("still names a function that does not exist", async () => {
    expect((await check("COUNTIFF([churn] = 1)"))[0]).toMatch(/no function called COUNTIFF.*COUNTIF/);
  });
});

describe("a Custom column in Transform", () => {
  it("counts the rows that could not be calculated and says why", async () => {
    const { deriveColumn } = await import("../../lib/ml/preprocessing/transforms/derive/deriveColumn");
    const df = {
      columns: [
        { name: "a", type: "float64", values: [10, 5, 0, null, "x"] },
        { name: "b", type: "float64", values: [2, 5, 0, 1, 1] },
      ],
      rowCount: 5,
      metadata: {},
    } as never;
    const result = deriveColumn.transform(df, { outputName: "ratio", formulaExpression: "[a] / [b]" }, {});
    const column = result.df.columns.find((c: { name: string }) => c.name === "ratio") as { values: unknown[] };
    expect(column.values).toEqual([5, 1, null, null, null]);
    expect(result.diagnostics.join(" ")).toMatch(/3 of 5 rows could not be calculated/);
    const clean = deriveColumn.transform(df, { outputName: "sum", formulaExpression: "DIVIDE([a], [b], 0)" }, {});
    expect(clean.df.columns.find((c: { name: string }) => c.name === "sum")!.values).toEqual([5, 1, 0, 0, 0]);
  });
});

describe("a measure on a dataset that is not held in the browser", () => {
  it("says it is not available, rather than drawing a number that would be wrong", () => {
    const rate: CalculatedField = { id: "r", name: "Churn Rate", expression: 'COUNTIF([Churn] = "Yes") / COUNTROWS()', resultType: "measure", datasetId: "big" } as CalculatedField;
    const widget: DashboardWidget = {
      id: "w",
      chartType: "bar",
      shelves: {
        ...createShelfState(),
        columns: [{ id: "gender", name: "gender", type: "dimension" } as Field],
        rows: [{ id: "__calc_r", name: "Churn Rate", type: "measure", calc: true, formulaMeasure: true } as Field],
      },
      marks: { ...DEFAULT_MARKS },
      datasetId: "big",
      x: 0,
      y: 0,
      width: 320,
      height: 280,
    };
    const ctx: WidgetChartContext = {
      parameters: [],
      sources: [{ id: "big", name: "big", access: "cursor", totalRows: 5_000_000 } as never],
      datasetCache: {},
      aggregateCache: {},
      calculatedFields: [rate],
      conditionsFor: () => [],
    };
    const result = computeWidgetChartData(widget, ctx);
    expect(result.hasConfig).toBe(false);
    expect(result.chartData).toEqual([]);
    expect(result.notice).toMatch(/Churn Rate is a measure, which needs every row of each bar/);
  });
});
