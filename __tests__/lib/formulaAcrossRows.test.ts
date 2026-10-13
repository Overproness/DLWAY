// The functions of the rows around a row (RANK, RUNNINGTOTAL, PREVIOUS...), OVER for a value per group, FIRST / LAST / CORREL, ALLEXCEPT, repeatable RAND,
// and the other ways to write a column (a leading =, Table[Column], table.column).
import { describe, it, expect } from "vitest";
import { aggregateContextFor, augmentRecordsWithCalculatedFields, evalNode, isMeasureExpression, parseExpression, expressionFieldNames } from "../../lib/formula/engine";
import { evaluateFormulaColumn } from "../../lib/ml/preprocessing/expressionEngine";
import { validateFormula } from "../../lib/formula/validate";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

type Row = Record<string, unknown>;

/** The formula worked out for every row of a table, the way a calculated column does it. */
function column(formula: string, rows: Row[]): unknown[] {
  const ast = parseExpression(formula);
  const ctx = aggregateContextFor(rows);
  return rows.map((row) => evalNode(ast, row, ctx));
}

const scores: Row[] = [{ s: 30 }, { s: 10 }, { s: 20 }, { s: 20 }, { s: null }, { s: 40 }];

describe("rank and its relatives", () => {
  it("RANK gives 1 to the largest, and equal values share a rank with a gap after", () => {
    expect(column("RANK([s])", scores)).toEqual([2, 5, 3, 3, null, 1]);
  });

  it("RANK can count from the smallest", () => {
    expect(column("RANK([s], FALSE)", scores)).toEqual([4, 1, 2, 2, null, 5]);
  });

  it("PERCENTRANK runs from 0 for the smallest to 1 for the largest", () => {
    expect(column("PERCENTRANK([s])", scores)).toEqual([0.75, 0, 0.25, 0.25, null, 1]);
    expect(column("PERCENTRANK([s])", [{ s: 5 }])).toEqual([0]);
  });

  it("NTILE puts the rows in equal groups by value, the first groups a row bigger as SQL's NTILE does", () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({ v: (i + 1) * 10 }));
    // 7 rows in 3 groups: 3, 2, 2.
    expect(column("NTILE([v], 3)", rows)).toEqual([1, 1, 1, 2, 2, 3, 3]);
    // More groups than rows: one row each.
    expect(column("NTILE([v], 10)", rows.slice(0, 3))).toEqual([1, 2, 3]);
    expect(column("NTILE([v], 0)", rows)).toEqual(new Array(7).fill(null));
  });

  it("ties in NTILE are split in table order", () => {
    expect(column("NTILE([v], 2)", [{ v: 5 }, { v: 5 }, { v: 5 }, { v: 5 }])).toEqual([1, 1, 2, 2]);
  });

  it("ZSCORE is how many standard deviations from the average, and empty when nothing varies", () => {
    const z = column("ZSCORE([s])", [{ s: 10 }, { s: 20 }, { s: 30 }]);
    expect(z).toEqual([-1, 0, 1]);
    expect(column("ZSCORE([s])", [{ s: 4 }, { s: 4 }])).toEqual([null, null]);
  });
});

describe("running totals, shares, windows and neighbours", () => {
  const sales: Row[] = [{ v: 10 }, { v: 15 }, { v: null }, { v: 15 }, { v: 60 }];

  it("RUNNINGTOTAL adds up in row order and leaves an empty cell empty", () => {
    expect(column("RUNNINGTOTAL([v])", sales)).toEqual([10, 25, null, 40, 100]);
  });

  it("PERCENTOFTOTAL is a share of the column, as a fraction, and empty for a total of 0", () => {
    expect(column("PERCENTOFTOTAL([v])", sales)).toEqual([0.1, 0.15, null, 0.15, 0.6]);
    expect(column("PERCENTOFTOTAL([v])", [{ v: 5 }, { v: -5 }])).toEqual([null, null]);
  });

  it("MOVINGAVERAGE averages this row and the ones before, fewer at the top, skipping empty cells", () => {
    expect(column("MOVINGAVERAGE([v], 2)", sales)).toEqual([10, 12.5, 15, 15, 37.5]);
    expect(column("MOVINGAVERAGE([v], 0)", sales)).toEqual(new Array(5).fill(null));
  });

  it("PREVIOUS and NEXT look at the row before and after, or further", () => {
    expect(column("PREVIOUS([v])", sales)).toEqual([null, 10, 15, null, 15]);
    expect(column("NEXT([v])", sales)).toEqual([15, null, 15, 60, null]);
    expect(column("PREVIOUS([v], 2)", sales)).toEqual([null, null, 10, 15, null]);
    expect(column("[v] - PREVIOUS([v])", sales)).toEqual([null, 5, null, null, 45]);
  });

  it("ROWNUMBER counts from 1", () => {
    expect(column("ROWNUMBER()", sales)).toEqual([1, 2, 3, 4, 5]);
  });

  it("is told what it needs", () => {
    expect(() => column("RANK(5)", sales)).toThrow(/takes a column/);
    expect(() => column("NTILE([v])", sales)).toThrow(/takes a column and a number/);
    expect(() => column("ROWNUMBER(1)", sales)).toThrow(/takes nothing/);
  });
});

describe("OVER: a value for each group", () => {
  const rows: Row[] = [
    { g: "a", x: 1 },
    { g: "b", x: 10 },
    { g: "a", x: 3 },
    { g: "b", x: 20 },
    { g: "a", x: 5 },
    { g: null, x: 7 },
  ];

  it("works a summary out per group, and writes it on every row of the group", () => {
    expect(column("AVG([x]) OVER ([g])", rows)).toEqual([3, 15, 3, 15, 3, 7]);
    expect(column("SUM([x]) OVER ([g])", rows)).toEqual([9, 30, 9, 30, 9, 7]);
    expect(column("COUNTROWS() OVER ([g])", rows)).toEqual([3, 2, 3, 2, 3, 1]);
    expect(column("MAX([x]) OVER ([g])", rows)).toEqual([5, 20, 5, 20, 5, 7]);
  });

  it("gives a row's difference from its group's average", () => {
    expect(column("[x] - AVG([x]) OVER ([g])", rows)).toEqual([-2, -5, 0, 5, 2, 0]);
  });

  it("takes several columns", () => {
    const pairs: Row[] = [{ a: 1, b: "x", v: 2 }, { a: 1, b: "y", v: 4 }, { a: 1, b: "x", v: 6 }];
    expect(column("SUM([v]) OVER ([a], [b])", pairs)).toEqual([8, 4, 8]);
  });

  it("makes a row function work within each group", () => {
    expect(column("RANK([x]) OVER ([g])", rows)).toEqual([3, 2, 2, 1, 1, 1]);
    expect(column("RUNNINGTOTAL([x]) OVER ([g])", rows)).toEqual([1, 10, 4, 30, 9, 7]);
    expect(column("ROWNUMBER() OVER ([g])", rows)).toEqual([1, 1, 2, 2, 3, 1]);
  });

  it("reads a condition inside the group too", () => {
    expect(column("COUNTIF([x] > 2) OVER ([g])", rows)).toEqual([2, 2, 2, 2, 2, 1]);
  });

  it("must follow a summary or a row function, and name columns", () => {
    expect(() => column("ABS([x]) OVER ([g])", rows)).toThrow(/OVER goes after a summary/);
    expect(() => parseExpression("AVG([x]) OVER ()")).toThrow(/at least one column/);
    expect(() => parseExpression("AVG([x]) OVER [g]")).toThrow(/columns in brackets/);
  });

  it("is a value for the row, not a measure, and its group columns count as read", () => {
    expect(isMeasureExpression(parseExpression("AVG([x]) OVER ([g])"))).toBe(false);
    expect(isMeasureExpression(parseExpression("RANK([x])"))).toBe(false);
    expect(isMeasureExpression(parseExpression("SUM([x]) / COUNTROWS()"))).toBe(true);
    expect(expressionFieldNames("AVG([x]) OVER ([g], [h])").sort()).toEqual(["g", "h", "x"]);
  });

  it("is checked beside the formula: a column that is not there, or a function that cannot take OVER", () => {
    const columns = ["x", "g"];
    expect(validateFormula("AVG([x]) OVER ([g])", columns)).toEqual([]);
    expect(validateFormula("AVG([x]) OVER ([region])", columns)[0].message).toMatch(/no column called \[region\] to group by/);
    expect(validateFormula("ROUND([x]) OVER ([g])", columns)[0].message).toMatch(/OVER goes after a summary/);
  });
});

describe("FIRST, LAST and CORREL", () => {
  const rows: Row[] = [{ a: null, p: "x", n: 1, m: 2 }, { a: "first", p: "y", n: 2, m: 4 }, { a: "mid", p: null, n: 3, m: 6.5 }, { a: null, p: null, n: 4, m: 8 }];

  it("FIRST and LAST give the first and last cell that has a value, of any kind", () => {
    expect(evalNode(parseExpression("FIRST([a])"), {}, aggregateContextFor(rows))).toBe("first");
    expect(evalNode(parseExpression("LAST([a])"), {}, aggregateContextFor(rows))).toBe("mid");
    expect(evalNode(parseExpression("LAST([p])"), {}, aggregateContextFor(rows))).toBe("y");
    expect(evalNode(parseExpression("FIRST([zzz])"), {}, aggregateContextFor(rows))).toBeNull();
  });

  it("CORREL is Pearson's r over the rows where both have a number", () => {
    const r = evalNode(parseExpression("CORREL([n], [m])"), {}, aggregateContextFor(rows)) as number;
    // By hand: sums of products 10.25, of squares 5 and 21.1875: 10.25 / sqrt(5 * 21.1875).
    expect(r).toBeCloseTo(0.99586, 4);
    expect(evalNode(parseExpression("CORREL([n], [n])"), {}, aggregateContextFor(rows))).toBeCloseTo(1, 10);
    expect(evalNode(parseExpression("CORREL([n], [m])"), {}, aggregateContextFor(rows.slice(0, 2)))).toBeNull();
  });

  it("are summaries, so they make a measure", () => {
    expect(isMeasureExpression(parseExpression("CORREL([n], [m])"))).toBe(true);
    expect(isMeasureExpression(parseExpression("FIRST([a])"))).toBe(true);
  });

  it("take columns only", () => {
    expect(() => evalNode(parseExpression("CORREL([n], 3)"), {}, aggregateContextFor(rows))).toThrow(/two columns/);
    expect(() => evalNode(parseExpression("FIRST(3)"), {}, aggregateContextFor(rows))).toThrow(/one column/);
  });
});

describe("ALLEXCEPT", () => {
  const rows: Row[] = [
    { country: "PK", city: "Lahore" }, { country: "PK", city: "Karachi" }, { country: "PK", city: "Lahore" },
    { country: "IN", city: "Delhi" }, { country: "IN", city: "Mumbai" },
  ];
  const everything = () => rows;

  it("keeps the filters on the named columns and drops the others", () => {
    // In view: the Lahore rows. ALL() would count all 5 rows; ALLEXCEPT([country]) counts the 3 rows of PK.
    const inView = rows.filter((r) => r.city === "Lahore");
    const ctx = aggregateContextFor(inView, undefined, everything);
    expect(evalNode(parseExpression("CALCULATE(COUNTROWS(), ALL())"), {}, ctx)).toBe(5);
    expect(evalNode(parseExpression("CALCULATE(COUNTROWS(), ALLEXCEPT([country]))"), {}, ctx)).toBe(3);
    expect(evalNode(parseExpression("CALCULATE(COUNTROWS(), ALLEXCEPT([city]))"), {}, ctx)).toBe(2);
  });

  it("gives a share within the country", () => {
    const inView = rows.filter((r) => r.city === "Lahore");
    const ctx = aggregateContextFor(inView, undefined, everything);
    expect(evalNode(parseExpression("DIVIDE(COUNTROWS(), CALCULATE(COUNTROWS(), ALLEXCEPT([country])))"), {}, ctx)).toBeCloseTo(2 / 3, 10);
  });

  it("takes columns, and is not a function on its own", () => {
    const ctx = aggregateContextFor(rows, undefined, everything);
    expect(() => evalNode(parseExpression("CALCULATE(COUNTROWS(), ALLEXCEPT(3))"), {}, ctx)).toThrow(/takes columns/);
    expect(() => evalNode(parseExpression("ALLEXCEPT([country])"), {}, ctx)).toThrow(/filter for CALCULATE/);
  });
});

describe("RAND and RANDBETWEEN", () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({ i }));

  it("give the same numbers every time, so a preview matches what is saved", () => {
    expect(column("RAND()", rows)).toEqual(column("RAND()", rows));
    expect(column("RANDBETWEEN(1, 6)", rows)).toEqual(column("RANDBETWEEN(1, 6)", rows));
  });

  it("RAND is from 0 up to, not including, 1, and varies from row to row", () => {
    const values = column("RAND()", rows) as number[];
    expect(values.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(new Set(values).size).toBeGreaterThan(190);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    expect(mean).toBeGreaterThan(0.4);
    expect(mean).toBeLessThan(0.6);
  });

  it("two RAND() in one formula are different numbers", () => {
    const diff = column("RAND() - RAND()", rows) as number[];
    expect(diff.filter((d) => d === 0).length).toBe(0);
  });

  it("RANDBETWEEN gives whole numbers inside the range, all of them over enough rows, and swaps a reversed range", () => {
    const dice = column("RANDBETWEEN(1, 6)", rows) as number[];
    expect(dice.every((d) => Number.isInteger(d) && d >= 1 && d <= 6)).toBe(true);
    expect(new Set(dice)).toEqual(new Set([1, 2, 3, 4, 5, 6]));
    expect((column("RANDBETWEEN(6, 1)", rows) as number[]).every((d) => d >= 1 && d <= 6)).toBe(true);
    expect(column("RANDBETWEEN(3, 3)", rows.slice(0, 3))).toEqual([3, 3, 3]);
    expect(column("RANDBETWEEN(1, [missing])", rows.slice(0, 2))).toEqual([null, null]);
  });
});

describe("other ways to write a column and a formula", () => {
  it("accepts a leading =, but not as part of ==", () => {
    expect(column("=[a] + 1", [{ a: 1 }])).toEqual([2]);
    expect(column("  = SUM([a])", [{ a: 1 }, { a: 2 }])).toEqual([3, 3]);
    expect(column("[a] == 1", [{ a: 1 }])).toEqual([true]);
    expect(() => parseExpression("== 1")).toThrow();
  });

  it("accepts Table[Column] and table.column for a column", () => {
    expect(column("Orders[Amount] * 2", [{ Amount: 4 }])).toEqual([8]);
    expect(column("orders.amount + 1", [{ amount: 4 }])).toEqual([5]);
    expect(column("SUM(orders.amount)", [{ amount: 4 }, { amount: 5 }])).toEqual([9, 9]);
    expect(expressionFieldNames("orders.amount + Orders[Qty]").sort()).toEqual(["Qty", "amount"]);
  });

  it("still reads a number with a decimal point and a bare name as before", () => {
    expect(column(".5 + 1.25", [{}])).toEqual([1.75]);
    expect(column("price * 2", [{ price: 3 }])).toEqual([6]);
  });
});

describe("through the two ways a calculated column is made", () => {
  const records = [{ g: "a", x: 4 }, { g: "b", x: 8 }, { g: "a", x: 6 }, { g: "b", x: 2 }];

  it("a Custom column step finds each row's place, so RANK and RUNNINGTOTAL work there", () => {
    const df = dfFromRecords(records);
    expect(evaluateFormulaColumn(df, "RANK([x])").values).toEqual([3, 1, 2, 4]);
    expect(evaluateFormulaColumn(df, "RUNNINGTOTAL([x])").values).toEqual([4, 12, 18, 20]);
    expect(evaluateFormulaColumn(df, "AVG([x]) OVER ([g])").values).toEqual([5, 5, 5, 5]);
    expect(evaluateFormulaColumn(df, "PREVIOUS([x])").values).toEqual([null, 4, 8, 6]);
  });

  it("a dashboard calculated field does too, even though it works on a copy of each row", () => {
    const out = augmentRecordsWithCalculatedFields(records, [
      { id: "r", name: "Rank", expression: "RANK([x])", resultType: "measure", datasetId: "d" },
      { id: "t", name: "Running", expression: "RUNNINGTOTAL([x])", resultType: "measure", datasetId: "d" },
      { id: "o", name: "Group average", expression: "AVG([x]) OVER ([g])", resultType: "measure", datasetId: "d" },
    ]);
    expect(out.map((r) => r.Rank)).toEqual([3, 1, 2, 4]);
    expect(out.map((r) => r.Running)).toEqual([4, 12, 18, 20]);
    expect(out.map((r) => r["Group average"])).toEqual([5, 5, 5, 5]);
  });
});
