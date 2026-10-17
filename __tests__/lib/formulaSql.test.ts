import { describe, it, expect } from "vitest";
import { columnFromDuckType, formulaToSql, type SqlColumn } from "../../lib/formula/sql";
import { evaluateFormulaColumn } from "../../lib/ml/preprocessing/expressionEngine";
import { toNumber } from "../../lib/formula/values";
import { parseBooleanLike } from "../../lib/ml/preprocessing/booleanWords";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

// The proof that the SQL gives the same cells as the engine is __tests__/live/formulaSqlParity.live.test.ts (needs a real DuckDB). These check the decisions that
// need no database: which formulas are translated, why the rest are not, and the engine rules the translation relies on.

const columns: Record<string, SqlColumn> = {
  price: { kind: "number", floating: true },
  qty: { kind: "integer" },
  big: { kind: "number" },
  flag: { kind: "boolean" },
  name: { kind: "text" },
  city: { kind: "text" },
};

const ok = (formula: string) => {
  const result = formulaToSql(formula, columns, { rowOrder: "_rn" });
  if (!result.ok) throw new Error(`${formula}: ${result.reason}`);
  return result;
};
const reason = (formula: string, rowOrder: string | null = "_rn") => {
  const result = formulaToSql(formula, columns, { rowOrder: rowOrder ?? undefined });
  if (result.ok) throw new Error(`${formula} was translated`);
  return result.reason;
};

describe("TRIM modes", () => {
  it("translates the default and the ends-only mode, and declines a mode it does not know", () => {
    const inner = ok("TRIM([name])").sql;
    const ends = ok('TRIM([name], "ends")').sql;
    expect(ok('TRIM([name], "all")').sql).toBe(inner);
    expect(inner).toContain("{2,}");
    expect(ends).not.toContain("{2,}");
    expect(reason('TRIM([name], "bogus")')).toMatch(/TRIM mode/);
    expect(reason("TRIM([name], [city])")).toMatch(/not written in the formula/);
  });
});

describe("column types", () => {
  it("reads DuckDB type names", () => {
    expect(columnFromDuckType("INTEGER")).toEqual({ kind: "integer" });
    expect(columnFromDuckType("tinyint")).toEqual({ kind: "integer" });
    expect(columnFromDuckType("BIGINT")).toEqual({ kind: "number" });
    expect(columnFromDuckType("DECIMAL(18,3)")).toEqual({ kind: "number" });
    expect(columnFromDuckType("DOUBLE")).toEqual({ kind: "number", floating: true });
    expect(columnFromDuckType("BOOLEAN")).toEqual({ kind: "boolean" });
    expect(columnFromDuckType("VARCHAR")).toEqual({ kind: "text" });
  });
  it("has no reading for dates, lists and the like, so a formula on them stays in memory", () => {
    for (const type of ["DATE", "TIMESTAMP", "TIMESTAMP WITH TIME ZONE", "INTEGER[]", "STRUCT(a INTEGER)", "UUID"]) expect(columnFromDuckType(type)).toBeNull();
  });
});

describe("what is translated", () => {
  it("names the type the formula gives", () => {
    expect(ok("[price] * 2").type).toBe("number");
    expect(ok("[price] > 2").type).toBe("boolean");
    expect(ok('[name] + ", " + [city]').type).toBe("text");
    expect(ok("[flag]").type).toBe("boolean");
    expect(ok('IF([price] > 1, "big", "small")').type).toBe("text");
  });

  it("writes a number as a DOUBLE literal, never as a decimal that SQL would add exactly", () => {
    expect(ok("0.1 + 0.2").sql).toContain("CAST('0.1' AS DOUBLE)");
  });

  it("reads columns by their exact name only", () => {
    expect(reason("[Price] * 2")).toMatch(/no column \[Price\]/);
  });

  it("guards the results that overflow and the numbers that only look like numbers", () => {
    expect(ok("[price] * [price]").sql).toContain("isfinite");
    expect(ok("[name] * 2").sql).toContain("regexp_matches");
  });

  it("asks for ASCII only where upper and lower case would differ", () => {
    expect(ok("UPPER([name])").asciiOnly).toEqual(["name"]);
    expect(ok('CONTAINS([name], "x")').asciiOnly).toEqual(["name"]);
    expect(ok('UPPER("abc")').asciiOnly).toEqual([]);
    expect(ok("LEN([name])").asciiOnly).toEqual([]);
    expect(reason('UPPER("Straße")')).toMatch(/non-ASCII/);
  });
});

describe("what is not, and why", () => {
  it("leaves a plus on unknown text alone: only the values say whether it adds or joins", () => {
    expect(reason("[name] + [city]")).toMatch(/adds or joins/);
    expect(reason("[name] + 1")).toMatch(/adds or joins/);
    // but a text literal that is not a number settles it
    expect(ok('[name] + "!"').type).toBe("text");
    expect(ok('[name] + ", " + [city]').type).toBe("text");
    // and numbers on both sides add
    expect(ok("[price] + [qty]").type).toBe("number");
    expect(ok('"5" + 1').type).toBe("number");
  });

  it("refuses branches of different kinds, because a SQL column has one type", () => {
    expect(reason('IF([price] > 1, [price], "none")')).toMatch(/different kinds/);
    expect(ok("IF([price] > 1, [price], 0)").type).toBe("number");
    expect(ok("IF([price] > 1, [price])").type).toBe("number");
  });

  it("refuses a calculated number written as text, which JavaScript and SQL spell differently", () => {
    expect(reason("LEN([price])")).toMatch(/written as text/);
    expect(reason('CONCAT([name], [price] * 2)')).toMatch(/written as text/);
    // a whole-number column writes the same digits in both
    expect(ok("LEN([qty])").type).toBe("number");
    expect(ok('CONCAT([name], "-", [qty])').type).toBe("text");
  });

  it("refuses what it has no exact twin for, and says why", () => {
    expect(reason("MODE([qty])")).toMatch(/MODE/);
    expect(reason('TEXT([price], "0.00")')).toMatch(/TEXT/);
    expect(reason('REGEXMATCH([name], "a+")')).toMatch(/regular expression/);
    expect(reason("BIN([price], 5)")).toMatch(/BIN/);
    expect(reason("YEAR([name])")).toMatch(/function YEAR/);
    expect(reason("CALCULATE(RANK([qty]), [price] > 1)")).toMatch(/inside CALCULATE/);
    expect(reason("ALL()")).toMatch(/outside CALCULATE/);
    expect(reason("ROUND([price], 2.5)")).toMatch(/whole number/);
    expect(reason("ROUNDUP([price], 2)")).toMatch(/decimal places/);
    expect(reason("[price] > [flag]")).toMatch(/true\/false/);
  });

  it("translates the functions of the rows around a row only when the table's row order is given", () => {
    for (const formula of ["ROWNUMBER()", "RANK([price])", "RUNNINGTOTAL([qty])", "PREVIOUS([name])", "FIRST([city])", "RAND()", "RANDBETWEEN(1, 6)"]) {
      expect(reason(formula, null), formula).toMatch(/row order/);
      expect(ok(formula).needsOrder, formula).toBe(true);
    }
    for (const formula of ["ROWNUMBER()", "RUNNINGTOTAL([qty])", "PREVIOUS([name])", "FIRST([city])", "RAND()"]) expect(ok(formula).sql, formula).toContain('"_rn"');
    expect(ok("[price] * 2").needsOrder).toBe(false);
    // a window that groups or orders rows hands them back in its own order, so the table's order is restored; one over the whole table keeps it
    expect(ok("SUM([qty]) OVER ([city])").needsOrder).toBe(true);
    expect(reason("SUM([qty]) OVER ([city])", null)).toMatch(/row order/);
    expect(ok("SUM([qty])").needsOrder).toBe(false);
  });

  it("groups by what OVER names: an empty text and a missing value are one group", () => {
    const sql = ok("RANK([price]) OVER ([city], [flag])").sql;
    expect(sql).toContain("PARTITION BY");
    expect(sql).toMatch(/PARTITION BY \(CASE WHEN .*city.* THEN NULL ELSE "city" END\), "flag"/);
    expect(ok("ROWNUMBER()").sql).toContain('CAST("_rn" AS DOUBLE)');
    expect(ok("ROWNUMBER() OVER ([flag])").sql).toContain("row_number()");
    expect(reason("RANK([price]) OVER ([nowhere])")).toMatch(/no column \[nowhere\]/);
    expect(reason("ABS([price]) OVER ([city])")).toMatch(/OVER after/);
  });

  it("needs a size, a position or a delimiter written in the formula, because SQL needs it before it reads a row", () => {
    expect(reason("NTILE([price], [qty])")).toMatch(/not written in the formula/);
    expect(reason("MOVINGAVERAGE([price], [qty])")).toMatch(/not written in the formula/);
    expect(reason("PREVIOUS([price], [qty])")).toMatch(/not written in the formula/);
    expect(reason("RANK([price], [flag])")).toMatch(/not written in the formula/);
    expect(reason("TEXTBEFORE([name], [city])")).toMatch(/not written in the formula/);
    expect(reason("TEXTAFTER([name], \",\", [qty])")).toMatch(/not written in the formula/);
    expect(reason("FIND(\"a\", [name], [qty])")).toMatch(/not written in the formula/);
    expect(reason("PADLEFT([name], [qty])")).toMatch(/not written in the formula/);
    expect(reason('TEXTJOIN(",", [flag], [name])')).toMatch(/not written in the formula/);
    expect(ok("NTILE([price], 4)").type).toBe("number");
    expect(ok('TEXTAFTER([name], ",", -1)').type).toBe("text");
  });

  it("refuses a row function inside a summary's condition, where it would be a window inside a window", () => {
    expect(reason("COUNTIF(RANK([price]) > 2)")).toMatch(/inside a summary/);
    expect(reason("SUMIF([qty], PREVIOUS([qty]) > 1)")).toMatch(/inside a summary/);
  });

  it("gives two RAND() calls of one formula different numbers, as the engine does", () => {
    const sql = ok("RAND() + RAND()").sql;
    const [first, second] = [ok("RAND()").sql, ok("RAND() - RAND()").sql];
    expect(sql.length).toBeGreaterThan(first.length);
    expect(second).not.toBe(first);
  });

  it("translates the rest of the math library and the text functions", () => {
    for (const formula of ["EXP([price])", "LN([price])", "LOG([price], 2)", "LOG10([qty])", "LOG2([qty])", "SIN([price])", "COS([price])", "TAN([price])", "POWER([price], 3)", "MROUND([price], 0.5)", "PRODUCT([qty])"]) expect(ok(formula).type, formula).toBe("number");
    for (const formula of ["PROPER([name])", "CLEAN([name])", "REPT([name], 2)", 'PADLEFT([name], 8, "0")', 'TEXTJOIN(", ", TRUE, [name], [city])', 'TEXTBEFORE([name], ",")', 'TEXTBETWEEN([name], "(", ")")', 'SPLIT([name], ",", 2)']) expect(ok(formula).type, formula).toBe("text");
    for (const formula of ["EXACT([name], [city])"]) expect(ok(formula).type, formula).toBe("boolean");
    for (const formula of ['FIND("a", [name])', 'SEARCH("a", [name], 2)', "VALUE([name])", "CORREL([price], [qty])"]) expect(ok(formula).type, formula).toBe("number");
    // PROPER and SEARCH change case, so they ask for plain ASCII like UPPER does
    expect(ok("PROPER([name])").asciiOnly).toEqual(["name"]);
    expect(ok('SEARCH("a", [name])').asciiOnly).toEqual(["name"]);
    expect(ok('FIND("a", [name])').asciiOnly).toEqual([]);
  });

  it("refuses a summary of a text column, which mixes numbers, words and other text", () => {
    expect(reason("SUM([name])")).toMatch(/text column/);
    expect(ok("COUNT([name])").type).toBe("number");
    expect(ok("SUM([qty])").type).toBe("number");
    expect(ok("SUM([flag])").type).toBe("number");
  });

  it("refuses a summary inside a summary's condition", () => {
    expect(reason("COUNTIF([price] > AVG([price]))")).toMatch(/inside a summary/);
  });

  it("reports a formula that does not parse", () => {
    expect(reason("[price] +")).toMatch(/Unexpected token/);
  });
});

describe("engine rules the translation depends on", () => {
  const frame = (name: string, values: (string | number | boolean | null)[]): DataFrame => ({ rowCount: values.length, columns: [{ name, type: "string", values }] }) as DataFrame;

  it("reads decimal notation as a number and nothing else (no hex, no underscores, no Infinity)", () => {
    for (const text of ["12", "-7", "+5", ".5", "5.", "1e3", "1E-3", " 3.5 ", "1,200", "1,200.50", "00123"]) expect(toNumber(text), text).not.toBeNull();
    for (const text of ["0x10", "0b11", "1_000", "Infinity", "NaN", "1e999", "1,20", "5e", "-", ".", "", " "]) expect(toNumber(text), text).toBeNull();
    expect(toNumber("1,200.50")).toBe(1200.5);
    expect(parseBooleanLike("0x1")).toBeNull();
    expect(parseBooleanLike("1.0")).toBe(true);
  });

  it("gives an empty cell when arithmetic overflows", () => {
    expect(evaluateFormulaColumn(frame("x", [1e300]), "[x] * [x]").values).toEqual([null]);
    expect(evaluateFormulaColumn(frame("x", [1e300]), "[x] * 10").values).toEqual([1e301]);
  });

  it("rounds half away from zero on the digits that print, whatever the size", () => {
    const rounded = (x: number, digits: number) => evaluateFormulaColumn(frame("x", [x]), `ROUND([x], ${digits})`).values[0];
    expect(rounded(1.005, 2)).toBe(1.01);
    expect(rounded(2.675, 2)).toBe(2.68);
    expect(rounded(-1.005, 2)).toBe(-1.01);
    expect(rounded(0.5, 0)).toBe(1);
    expect(rounded(-0.5, 0)).toBe(-1);
    expect(rounded(1234.5678, 2)).toBe(1234.57);
    expect(rounded(4.5e-7, 7)).toBe(5e-7);
    expect(rounded(123456789012345.6, 3)).toBe(123456789012345.6);
    expect(rounded(1e300, 4)).toBe(1e300);
    expect(rounded(0, 3)).toBe(0);
  });

  it("counts characters, not UTF-16 halves", () => {
    const text = frame("t", ["a😀b"]);
    expect(evaluateFormulaColumn(text, "LEN([t])").values).toEqual([3]);
    expect(evaluateFormulaColumn(text, "LEFT([t], 2)").values).toEqual(["a😀"]);
    expect(evaluateFormulaColumn(text, "RIGHT([t], 2)").values).toEqual(["😀b"]);
    expect(evaluateFormulaColumn(text, "SUBSTRING([t], 2, 1)").values).toEqual(["😀"]);
  });
});
