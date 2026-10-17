// The awkward table and the formulas the formula parity tests run, shared by the SQL one (formulaSqlParity.live.test.ts) and the pandas one
// (formulaPandasParity.live.test.ts) so both are held to the same values: numbers written as text, Yes/No words, empty and blank cells, thousands commas, hex and
// underscores that only look like numbers, decimals that round differently in binary, non-ASCII letters. Data and a seeded generator of random formulas; no database here.
import type { DataFrame } from "../../lib/ml/preprocessing/types";
import { LIBRARY_FORMULAS } from "./formulaFuzzLibrary";

export const NUMBERS: (number | null)[] = [null, 0, 1, -1, 2, 2.5, -2.5, 0.5, 1.005, 2.675, 0.285, 1.255, -1.005, 3.14159, 100, 1234.5678, -1234.5678, 1e-7, 4.5e-7, 5e-7, 123456789.123, 1e15, 1e16, 0.1, 0.2, 0.3, 1 / 3, 7, 10, 99.99, -0.4, 0.49999999999999994, 4.35, 8.345, 123456789012345.6];
export const INTEGERS: (number | null)[] = [null, 0, 1, 2, 3, -5, 100, -7, 2147483647, 12, 10];
export const BOOLS: (boolean | null)[] = [true, false, null];
export const TEXTS: (string | null)[] = [
  null, "", " ", "12", "12.5", " 3.5 ", "1,200", "1,200.50", "Yes", "no", "Y", "TRUE", "false", "abc", "ABC", "Hello World", "0", "1", "1.0", "0.0", "-7", "1e3", "0x10", "1_000", "+5", ".5", "5.", "Infinity", "NaN",
  "N/A", "padded ", " 12 ", "a,b", "5, ", "done.", "x1", "1,2,3", "00123", "paris", "Paris", "PARIS", "on", "off", "0x1", "1e999", "-", ".",
];
export const DATES: (string | null)[] = [
  null, "", " ", "2021-03-05", "2021-03-05 10:11:12", "3/5/2021", "2020-02-29", "2021-02-29", "2021-12-31T23:59:59Z", "2021-1-5", " 2021-03-05 ", "1999-12-31", "2000-01-31", "2021-01-31 08:00",
  "12/31/2021 23:59", "abc", "2021-13-01", "2021-03-05T10:11:12+05:30", "1970-01-01", "2024-02-29 00:00:00", "2021-07-04", "2019-12-30", "2021-01-03", "2022-11-15 13:45:00",
];
export const EXTRA_TEXTS: (string | null)[] = ["Straße", "İstanbul", "naïve", "emoji 😀 here", "日本語", "ÀÉÎ"];

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const ROWS = 360;
export interface Row {
  id: number;
  n: number | null;
  i: number | null;
  b: boolean | null;
  t: string | null;
  a: string | null;
  u: string | null;
  d: string | null;
  e: string | null;
}
export function buildRows(): Row[] {
  const rand = mulberry32(12345);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
  const ascii = TEXTS.filter((v) => v === null || /^[\x00-\x7f]*$/.test(v));
  const rows: Row[] = [];
  for (let id = 0; id < ROWS; id++) {
    rows.push({ id, n: pick(NUMBERS), i: pick(INTEGERS), b: pick(BOOLS), t: pick([...TEXTS, ...EXTRA_TEXTS]), a: pick(ascii), u: pick([...TEXTS, ...EXTRA_TEXTS]), d: pick(DATES), e: pick(DATES) });
  }
  return rows;
}

export function dataFrame(rows: Row[]): DataFrame {
  const col = (name: keyof Row, type: "float64" | "boolean" | "string") => ({ name, type, values: rows.map((r) => r[name]) });
  return { rowCount: rows.length, columns: [col("id", "float64"), col("n", "float64"), col("i", "float64"), col("b", "boolean"), col("t", "string"), col("a", "string"), col("u", "string"), col("d", "string"), col("e", "string")] } as DataFrame;
}

export type FixedFormula = { formula: string; tolerance?: number };
export const FIXED: { formula: string; tolerance?: number }[] = [
  // arithmetic on numbers, integers, flags, and numbers written as text
  { formula: "[n] + 1" }, { formula: "[n] - [i]" }, { formula: "[n] * [i]" }, { formula: "[n] / [i]" }, { formula: "[i] / 0" }, { formula: "[n] % 3" }, { formula: "[n] % [i]" },
  { formula: "-[n]" }, { formula: "[b] + 1" }, { formula: "[b] * [n]" }, { formula: "[n] * 1e300 * 1e300" }, { formula: "([n] + [i]) * 2 - 1" },
  { formula: '"5" + 1' }, { formula: '" " + 1' }, { formula: '[n] + "2"' }, { formula: '"abc" + [n]' },
  { formula: "[t] * 2" }, { formula: "[t] - [n]" }, { formula: "[t] / [i]" }, { formula: "[u] * [t]" },
  // joins
  { formula: '[t] + ", " + [u]' }, { formula: '[a] + "-" + [i]' }, { formula: '"id: " + [b]' }, { formula: 'CONCAT([t], "|", [u], [b])' }, { formula: 'CONCAT("a", 1, 2.5, TRUE)' },
  // comparisons
  { formula: "[n] > 1" }, { formula: "[n] >= [i]" }, { formula: "[n] < [i]" }, { formula: "[n] <= 2.5" }, { formula: "[n] == [i]" }, { formula: "[n] != [i]" }, { formula: "[n] == 0" },
  { formula: '[t] == "Yes"' }, { formula: '[t] == "paris"' }, { formula: '[t] != "Paris"' }, { formula: '[t] == "12"' }, { formula: '[t] == "12.0"' }, { formula: '[t] == ""' }, { formula: '[t] == " "' },
  { formula: "[t] == [u]" }, { formula: "[t] != [u]" }, { formula: "[t] > [u]" }, { formula: "[t] <= [u]" }, { formula: "[t] > 5" }, { formula: "[t] <= 12" }, { formula: "[t] == 12" }, { formula: '[t] >= "5"' }, { formula: '[t] < "abc"' },
  { formula: "[n] == [t]" }, { formula: "[i] > [t]" }, { formula: '[n] > "1"' },
  { formula: "[b] == TRUE" }, { formula: "[b] != FALSE" }, { formula: '[b] == "yes"' }, { formula: '[b] == "maybe"' }, { formula: "[b] == 1" }, { formula: "[b] == 0" }, { formula: "[b] == [b]" }, { formula: "[t] == TRUE" }, { formula: "[t] == [b]" }, { formula: "[i] == [b]" },
  { formula: "BLANK() == [n]" }, { formula: "[n] == BLANK()" }, { formula: "ISNULL([n])" }, { formula: "ISNULL([t])" }, { formula: "ISNULL([b])" },
  // logic
  { formula: "[n] > 1 AND [i] > 1" }, { formula: "[n] > 1 OR [t] == \"Yes\"" }, { formula: "NOT ([n] > 1)" }, { formula: "[t] AND [n]" }, { formula: "NOT [t]" }, { formula: "[b] AND [i]" }, { formula: "NOT [n]" },
  { formula: "AND([n] > 1, [i] > 1, [b])" }, { formula: "OR([t], [u])" }, { formula: "XOR([b], [n] > 1)" }, { formula: "XOR([t], [u], [b])" },
  { formula: "ISNUMBER([t])" }, { formula: "ISNUMBER([n])" }, { formula: "ISNUMBER([b])" }, { formula: "ISTEXT([t])" }, { formula: "ISTEXT([n])" },
  { formula: 'IN([t], "Yes", "no", "12")' }, { formula: "IN([n], 1, 2, 100)" }, { formula: 'IN([t], 12, 1)' }, { formula: "IN([b], TRUE)" }, { formula: "BETWEEN([n], 0, 10)" }, { formula: "BETWEEN([t], 1, 100)" }, { formula: 'BETWEEN([u], "a", "z")' },
  // IF and friends
  { formula: 'IF([n] > 1, "big", "small")' }, { formula: 'IF([n] > 1, "big")' }, { formula: "IF([n] > 1, 1, 0)" }, { formula: "IF([t], 1, 0)" }, { formula: 'IF([t] == "Yes", [n], [i])' }, { formula: 'IF([n] > 1, [t], "none")' },
  { formula: 'IF([n] > 1, [n], "none")' }, { formula: 'IF [n] > 1 THEN "a" ELSEIF [n] > 0 THEN "b" ELSE "c" END' },
  { formula: 'IFS([n] > 100, "huge", [n] > 1, "big", TRUE, "small")' }, { formula: 'IFS([n] > 100, 3, [n] > 1, 2)' }, { formula: 'SWITCH([t], "Yes", 1, "no", 0, -1)' }, { formula: 'SWITCH([i], 1, "one", 2, "two")' }, { formula: "SWITCH([b], TRUE, 1, FALSE, 0)" },
  { formula: "IFNULL([n], 0)" }, { formula: 'IFNULL([t], "none")' }, { formula: "IFERROR([n] / [i], -1)" }, { formula: "COALESCE([n], [i], 0)" }, { formula: 'COALESCE([t], [u], "none")' }, { formula: "COALESCE([b], FALSE)" },
  { formula: "IF([b], 1, 0)" }, { formula: "IF([b], [b], FALSE)" }, { formula: "IF([n] > 1, TRUE, [b])" }, { formula: 'IIF([n] > 1, "big", "small")' }, { formula: "IIF([b], [i])" },
  // math
  { formula: "ABS([n])" }, { formula: "SIGN([n])" }, { formula: "FLOOR([n])" }, { formula: "INT([n])" }, { formula: "CEIL([n])" }, { formula: "SQRT([n])" }, { formula: "PI()" }, { formula: "PI() * [n]" },
  { formula: "ADD([n], [i])" }, { formula: "SUBTRACT([n], [i])" }, { formula: "MULTIPLY([n], [i])" }, { formula: "MOD([n], 3)" }, { formula: "MOD([n], [i])" }, { formula: "MOD([n], -3)" }, { formula: "QUOTIENT([n], 3)" }, { formula: "QUOTIENT([n], [i])" },
  { formula: "POWER([n], 2)" }, { formula: "DIVIDE([n], [i])" }, { formula: "DIVIDE([n], [i], 0)" }, { formula: "DIVIDE([n], [i], [n])" }, { formula: "CLAMP([n], 0, 10)" }, { formula: "CLAMP([n], [i], 10)" },
  { formula: "MIN([n], [i])" }, { formula: "MAX([n], [i], 3)" }, { formula: "MIN([n], [t])" }, { formula: "MAX([t], [u])" },
  { formula: "ROUND([n])" }, { formula: "ROUND([n], 1)" }, { formula: "ROUND([n], 2)" }, { formula: "ROUND([n], 3)" }, { formula: "ROUND([n] / 3, 4)" }, { formula: "ROUND([t], 2)" }, { formula: "ROUND([n], 8)" }, { formula: "ROUND([n], 12)" },
  { formula: "TRUNC([n])" }, { formula: "ROUNDUP([n])" }, { formula: "ROUNDDOWN([n])" }, { formula: "ROUND([n] * 100)/100" },
  // text
  { formula: "LEN([t])" }, { formula: "LEN([u])" }, { formula: "LEN([n])" }, { formula: "LEN([i])" }, { formula: "TRIM([t])" }, { formula: "TRIM([u])" }, { formula: 'TRIM([t], "ends")' }, { formula: 'TRIM([u], "all")' }, { formula: 'TRIM([t], "bogus")' }, { formula: "LEFT([t], 2)" }, { formula: "RIGHT([u], 3)" }, { formula: "RIGHT([t], 0)" }, { formula: "SUBSTRING([t], 2)" }, { formula: "SUBSTRING([u], 2, 3)" }, { formula: "SUBSTRING([t], 0, 2)" },
  { formula: 'REPLACE([t], ",", "")' }, { formula: 'REPLACE([u], "a", "A")' }, { formula: 'REPLACE([t], " ", "_")' },
  { formula: "UPPER([a])" }, { formula: "LOWER([a])" }, { formula: "UPPER([t])" }, { formula: "LOWER([u])" }, { formula: 'CONTAINS([a], "o")' }, { formula: 'CONTAINS([t], "A")' }, { formula: 'STARTSWITH([a], "p")' }, { formula: 'ENDSWITH([a], "S")' }, { formula: 'CONTAINS([a], "")' },
  // whole-column summaries (the order rows are added in differs, so decimals are compared to a few digits)
  { formula: "SUM([n])", tolerance: 1e-9 }, { formula: "AVG([n])", tolerance: 1e-9 }, { formula: "SUM([i])" }, { formula: "AVG([i])", tolerance: 1e-12 }, { formula: "MIN([n])" }, { formula: "MAX([i])" }, { formula: "COUNT([t])" }, { formula: "COUNT([n])" }, { formula: "COUNTBLANK([t])" }, { formula: "COUNTBLANK([b])" },
  { formula: "DISTINCTCOUNT([t])" }, { formula: "DISTINCTCOUNT([i])" }, { formula: "DISTINCTCOUNT([b])" }, { formula: "MEDIAN([n])", tolerance: 1e-12 }, { formula: "MEDIAN([i])" }, { formula: "PERCENTILE([n], 0.9)", tolerance: 1e-12 }, { formula: "PERCENTILE([i], 0.25)", tolerance: 1e-12 },
  { formula: "STDEV([n])", tolerance: 1e-9 }, { formula: "STDEVP([i])", tolerance: 1e-9 }, { formula: "VAR([i])", tolerance: 1e-9 }, { formula: "VARP([n])", tolerance: 1e-9 }, { formula: "SUM([b])" }, { formula: "AVG([b])", tolerance: 1e-12 }, { formula: "COUNTROWS()" },
  { formula: "[n] - AVG([n])", tolerance: 1e-9 }, { formula: "[n] / SUM([n])", tolerance: 1e-9 }, { formula: "[i] > AVG([i])", tolerance: 0 }, { formula: "ROUND([n] / SUM([i]) * 100, 2)", tolerance: 1e-9 },
  { formula: "COUNTIF([n] > 1)" }, { formula: 'COUNTIF([t] == "Yes")' }, { formula: "SUMIF([i], [n] > 1)" }, { formula: "AVERAGEIF([i], [b])", tolerance: 1e-12 }, { formula: "MINIF([n], [i] > 0)" }, { formula: "MAXIF([i], [b])" }, { formula: "DISTINCTCOUNTIF([t], [n] > 0)" },
  { formula: "PRODUCT([i])", tolerance: 1e-9 }, { formula: "PRODUCT([b])" }, { formula: "COUNTROWS() OVER ([b])" }, { formula: "AVG([n]) OVER ([b])", tolerance: 1e-9 }, { formula: "SUM([i]) OVER ([a])" }, { formula: "COUNT([n]) OVER ([t])" },
  { formula: "MAX([i]) OVER ([a], [b])" }, { formula: "COUNTIF([n] > 1) OVER ([b])" }, { formula: "MEDIAN([n]) OVER ([a])", tolerance: 1e-12 }, { formula: "[n] - AVG([n]) OVER ([b])", tolerance: 1e-9 },
  // CALCULATE: a measure on the rows that meet a condition
  { formula: "CALCULATE(SUM([i]), [b])" }, { formula: "CALCULATE(COUNTROWS(), [n] > 1)" }, { formula: "CALCULATE(AVG([i]), ALL())", tolerance: 1e-12 }, { formula: "[i] / CALCULATE(SUM([i]), ALL())" }, { formula: "CALCULATE(SUM([i]), [b], [n] > 0)" },
  { formula: "CALCULATE(COUNT([t]), [b]) + CALCULATE(COUNT([t]), NOT [b])" }, { formula: "CALCULATE(MAX([n]), [i] > 0, ALL())" }, { formula: "CALCULATE(SUM([i]), ALLEXCEPT([b]))" }, { formula: "CALCULATE(DISTINCTCOUNT([t]), [n] > 0)" },
  { formula: "CALCULATE(COUNTIF([n] > 1), [b])" }, { formula: "CALCULATE([i] + SUM([i]), [b])" }, { formula: "CALCULATE(SUM([i]), [n] > AVG([n]))" }, { formula: 'CALCULATE(SUM([i]), [b] == TRUE, [t] == "Yes")' }, { formula: "CALCULATE(CALCULATE(SUM([i]), [b]), [n] > 0)" },
  { formula: "CALCULATE(CALCULATE(SUM([i]), ALL()), [b])" }, { formula: "CALCULATE(COUNTROWS(), [b]) OVER ([a])" }, { formula: "CALCULATE(RANK([i]), [b])" }, { formula: "CALCULATE(SUM([i]), ALL(), [b])" },
  // the functions of the rows around a row (and in groups of rows)
  { formula: "ROWNUMBER()" }, { formula: "ROWNUMBER() OVER ([b])" }, { formula: "ROWNUMBER() OVER ([u])" }, { formula: "ROWNUMBER() * 2 + 1" },
  { formula: "RANK([n])" }, { formula: "RANK([i], FALSE)" }, { formula: "RANK([t])" }, { formula: "RANK([b])" }, { formula: "RANK([n], TRUE)" }, { formula: 'RANK([i], "no")' }, { formula: "RANK([n]) OVER ([b])" }, { formula: "RANK([i], FALSE) OVER ([a])" },
  { formula: "PERCENTRANK([n])" }, { formula: "PERCENTRANK([i]) OVER ([b])" }, { formula: "PERCENTRANK([t])" },
  { formula: "NTILE([n], 4)" }, { formula: "NTILE([i], 7)" }, { formula: "NTILE([t], 3)" }, { formula: "NTILE([n], 1000)" }, { formula: "NTILE([n], 0)" }, { formula: "NTILE([i], 3) OVER ([a])" }, { formula: "NTILE([n])" },
  { formula: "RUNNINGTOTAL([i])" }, { formula: "RUNNINGTOTAL([n])", tolerance: 1e-12 }, { formula: "RUNNINGTOTAL([t])", tolerance: 1e-12 },{ formula: "RUNNINGTOTAL([i]) OVER ([a])" }, { formula: "RUNNINGTOTAL([b])" },
  { formula: "PERCENTOFTOTAL([i])" }, { formula: "PERCENTOFTOTAL([n])" }, { formula: "PERCENTOFTOTAL([i]) OVER ([b])" },
  { formula: "MOVINGAVERAGE([i], 3)" }, { formula: "MOVINGAVERAGE([i], 5)" },{ formula: "MOVINGAVERAGE([i], 1)" }, { formula: "MOVINGAVERAGE([t], 4)" }, { formula: "MOVINGAVERAGE([i], 400)" }, { formula: "MOVINGAVERAGE([i], 3) OVER ([a])" },
  { formula: "PREVIOUS([n])" }, { formula: "PREVIOUS([t], 2)" }, { formula: "NEXT([b])" }, { formula: "NEXT([i], 0)" }, { formula: "NEXT([u], 3)" }, { formula: "PREVIOUS([i], 1000)" }, { formula: "PREVIOUS([i]) OVER ([b])" }, { formula: "NEXT([t]) OVER ([a])" }, { formula: "[n] - PREVIOUS([n])" }, { formula: "PREVIOUS([i], -1)" },
  { formula: "ZSCORE([i])", tolerance: 1e-9 }, { formula: "ZSCORE([n])", tolerance: 1e-9 }, { formula: "ZSCORE([i]) OVER ([b])", tolerance: 1e-9 },
  { formula: "FIRST([t])" }, { formula: "LAST([n])" }, { formula: "FIRST([b])" }, { formula: "LAST([u])" }, { formula: "FIRST([i]) OVER ([a])" }, { formula: "LAST([t]) OVER ([b])" }, { formula: "IF(ISNULL([n]), FIRST([n]), [n])" },
  { formula: "CORREL([n], [i])", tolerance: 1e-9 }, { formula: "CORREL([t], [u])", tolerance: 1e-9 }, { formula: "CORREL([i], [b])", tolerance: 1e-9 }, { formula: "CORREL([i], [n]) OVER ([b])", tolerance: 1e-9 },
  { formula: "RAND()" }, { formula: "RAND() + RAND()" }, { formula: "RANDBETWEEN(1, 100)" }, { formula: "RANDBETWEEN([i], 50)" }, { formula: "RANDBETWEEN(5, 1)" }, { formula: "RANDBETWEEN([n], [i])" }, { formula: "IF(RAND() < 0.5, \"a\", \"b\")" },
  // more math (the math libraries can differ in the last digit)
  { formula: "EXP([i] / 10)", tolerance: 1e-12 }, { formula: "EXP([n])", tolerance: 1e-12 }, { formula: "LN([n])", tolerance: 1e-12 }, { formula: "LOG10([n])", tolerance: 1e-12 }, { formula: "LOG2([n])", tolerance: 1e-12 }, { formula: "LOG([n], 2)", tolerance: 1e-12 }, { formula: "LOG([n])", tolerance: 1e-12 }, { formula: "LOG([n], [i])", tolerance: 1e-12 },
  { formula: "SIN([n])", tolerance: 1e-12 }, { formula: "COS([n])", tolerance: 1e-12 }, { formula: "TAN([i])", tolerance: 1e-12 }, { formula: "POWER([n], 3)", tolerance: 1e-12 }, { formula: "POWER([i], 0.5)", tolerance: 1e-12 }, { formula: "POWER([n], -1)", tolerance: 1e-12 }, { formula: "POWER([i], [i])", tolerance: 1e-12 },
  { formula: "MROUND([n], 0.5)" }, { formula: "MROUND([i], 5)" }, { formula: "MROUND([n], 0)" }, { formula: "MROUND([n], [i])" }, { formula: "MROUND([n], -0.25)" },
  // more text
  { formula: "PROPER([a])" }, { formula: 'PROPER("hello wORLD o\'neil 3rd-place x_y")' }, { formula: "PROPER([t])" }, { formula: "CLEAN([t])" }, { formula: "CLEAN([u])" },
  { formula: 'REPT([a], 2)' }, { formula: 'REPT("ab", [i])' }, { formula: 'REPT("-", 3.7)' }, { formula: 'REPT([t], -1)' }, { formula: 'REPT("x", 20000)' },
  { formula: 'PADLEFT([a], 8, "*")' }, { formula: "PADRIGHT([i], 6)" }, { formula: 'PADLEFT([t], 4, "")' }, { formula: 'PADLEFT([i], 5, "0")' }, { formula: 'PADRIGHT([a], 12, "ab")' }, { formula: 'PADLEFT([a], 2)' }, { formula: 'PADLEFT([a], "x")' },
  { formula: "EXACT([t], [u])" }, { formula: 'EXACT([a], "Paris")' }, { formula: "EXACT([i], [n])" },
  { formula: 'TEXTJOIN(", ", TRUE, [a], [t], [i])' }, { formula: 'TEXTJOIN("-", FALSE, [a], [t])' }, { formula: 'TEXTJOIN("|", "yes", [t], [u], [b])' }, { formula: 'TEXTJOIN("+", 1, [a])' },
  { formula: 'FIND("a", [a])' }, { formula: 'FIND("o", [a], 3)' }, { formula: 'FIND("", [a], 4)' }, { formula: 'FIND([a], [t])' }, { formula: 'SEARCH("P", [a])' }, { formula: 'SEARCH("", [a], 2)' }, { formula: 'SEARCH("L", [a], 0)' }, { formula: 'FIND(",", [t], 2)' },
  { formula: 'TEXTBEFORE([a], "a")' }, { formula: 'TEXTBEFORE([a], "l", 2)' }, { formula: 'TEXTAFTER([a], "l", 2)' }, { formula: 'TEXTAFTER([a], "l", -1)' }, { formula: 'TEXTBEFORE([t], ",", -2)' }, { formula: 'TEXTAFTER([t], "")' }, { formula: 'TEXTAFTER([t], ",", 0)' }, { formula: 'TEXTBETWEEN([t], "1", "3")' }, { formula: 'TEXTBETWEEN([a], "a", "i")' }, { formula: 'TEXTAFTER([a], [a])' },
  { formula: 'SPLIT([t], ",", 2)' }, { formula: 'SPLIT([a], "", 1)' }, { formula: 'SPLIT([a], "", 2)' }, { formula: 'SPLIT([t], ",")' }, { formula: 'SPLIT([a], "a", 3)' }, { formula: 'SPLIT([a], "a", 0)' },
  { formula: 'SPLIT([t], [a], 1)' }, { formula: 'TEXTJOIN([a], TRUE, [t], [u])' }, { formula: 'TEXTBEFORE([t], [a])' }, { formula: 'PADLEFT([t], 6, [a])' },
  { formula: "VALUE([t])" }, { formula: "VALUE([u])" }, { formula: "VALUE([a])" }, { formula: 'VALUE("12%")' }, { formula: 'VALUE("$1,234.50")' },
];


/** Dates, which the SQL translation leaves to the engine, and the formats and patterns only the pandas side has twins for. */
const DATE_FORMULAS: { formula: string; tolerance?: number }[] = [
  ...["YEAR", "QUARTER", "MONTH", "MONTHNAME", "DAY", "HOUR", "MINUTE", "SECOND", "WEEKNUM", "DAYNAME", "DATEVALUE"].flatMap((fn) => [{ formula: `${fn}([d])` }, { formula: `${fn}([t])` }]),
  { formula: "WEEKDAY([d])" }, { formula: "WEEKDAY([d], 2)" }, { formula: "WEEKDAY([e], 1)" }, { formula: "DATE(2021, [i], 1)" }, { formula: "DATE(2020, 14, 0)" }, { formula: "DATE(99, 1, 1)" }, { formula: "DATE([n], 1, 1)" },
  ...["day", "week", "month", "quarter", "year", "hour", "minute", "second", "", "d", "m", "years", "fortnight", "calendar month", "calendar-quarter", "calendar_years"].flatMap((unit) => [{ formula: `DATEDIFF([d], [e], "${unit}")` }, { formula: `DATEDIFF([e], [d], "${unit}")` }, { formula: `DATEADD([d], [i], "${unit}")` }, { formula: `DATEADD([e], 1, "${unit}")` }, { formula: `DATETRUNC([d], "${unit}")` }]),
  { formula: "DATEDIFF([d], [e])" }, { formula: "DATEADD([d], 1)" }, { formula: "DATEADD([d], -1.5, \"day\")" }, { formula: "DATEADD([d], 2, \"month\")" }, { formula: "DATETRUNC([d])" },
  { formula: "EOMONTH([d])" }, { formula: "EOMONTH([d], 1)" }, { formula: "EOMONTH([d], -1)" }, { formula: "EOMONTH([e], [i])" },
  { formula: 'IF(DATEDIFF([d], [e], "day") > 30, "late", "ok")' }, { formula: "YEAR([d]) * 100 + MONTH([d])" }, { formula: 'DATEDIFF([d], TODAY(), "year") >= 0' }, { formula: "LEN(TODAY())" }, { formula: "LEN(NOW())" },
];

const TEXT_FORMULAS: { formula: string; tolerance?: number }[] = [
  // number formats
  ...["0.00", "#,##0.00", "000000", "0.0%", "$#,##0", "0.##", "#,##0", "0", "#.#", "0.000000000", '0.00" units"', "#,###", "0%", "-0.0", "(#,##0)", "0.0e", "00.00", ",0", "0,0.0"].flatMap((pattern) => [{ formula: `TEXT([n], "${pattern.replace(/"/g, '\\"')}")` }, { formula: `TEXT([i], "${pattern.replace(/"/g, '\\"')}")` }]),
  { formula: 'TEXT([t], "0.00")' }, { formula: 'TEXT([u], "#,##0")' }, { formula: 'TEXT([b], "0")' }, { formula: 'TEXT([a], "0.0")' }, { formula: "TEXT([n])" }, { formula: 'TEXT([n], "")' }, { formula: 'TEXT(1234567.891, "#,##0.00")' }, { formula: 'TEXT(0.125, "0.00")' }, { formula: 'TEXT(2.5, "0")' }, { formula: 'TEXT(-0.001, "0.00")' }, { formula: 'TEXT(1e21, "0")' }, { formula: 'TEXT(123456789012345680000, "#,##0")' },
  // date formats
  ...["yyyy-mm-dd", "dd/mm/yyyy hh:mm:ss", "mmmm d, yyyy", "ddd", "dddd", "yy-m-d h:mm", "mmm yyyy", "h:mm:ss", "m/d/yy", "hh:mm", "d mmm"].flatMap((pattern) => [{ formula: `TEXT([d], "${pattern}")` }, { formula: `TEXT([e], "${pattern}")` }]),
  { formula: 'TEXT("2021-03-05 10:11:12", "yyyy.mm.dd")' }, { formula: 'TEXT([d], "yyyy-mm-dd") + "!"' },
  // BIN
  { formula: "BIN([n], 10)" }, { formula: "BIN([i], 5)" }, { formula: "BIN([n], 0.5, 0)" }, { formula: 'BIN([i], 5, -10, "to")' }, { formula: 'BIN([i], 5, 0, "start")' }, { formula: 'BIN([i], 5, 0, "range")' }, { formula: 'BIN([n], 100, 0, "auto", 1e16)' }, { formula: "BIN([t], 3)" }, { formula: "BIN([n], [i])" },
  { formula: "BIN([i], 0)" }, { formula: "BIN([i], 2.5, 1)" }, { formula: 'BIN([n], 0.1, 0, "to")' }, { formula: "BIN([i], 5, [n])" }, { formula: 'BIN([n], 7, 1, "nonsense")' }, { formula: "BIN([i], 3, 100, \"auto\", 2147483647)" }, { formula: "BIN([n], 1e-7)" },
  // regular expressions
  { formula: 'REGEXMATCH([t], "^[0-9]+$")' }, { formula: 'REGEXMATCH([a], "a|e")' }, { formula: 'REGEXMATCH([t], "\\\\d{2}")' }, { formula: 'REGEXMATCH([a], "^.+$")' }, { formula: 'REGEXMATCH([u], "^.$")' }, { formula: 'REGEXMATCH([t], "^.{3}$")' }, { formula: 'REGEXMATCH([t], "[^a-z]{2}")' },
  { formula: 'REGEXMATCH([t], "\\\\bYes\\\\b")' }, { formula: 'REGEXMATCH([t], "^\\\\s*$")' }, { formula: 'REGEXMATCH([t], "\\\\S\\\\s+\\\\S")' }, { formula: 'REGEXMATCH([a], "(unclosed")' }, { formula: 'REGEXMATCH([a], "(?i)yes")' }, { formula: 'REGEXMATCH([a], "a{2,}")' }, { formula: 'REGEXMATCH([a], "{")' }, { formula: 'REGEXMATCH([a], "a{,2}")' },
  { formula: 'REGEXMATCH([u], "\\\\u00e9|\\\\xc0")' }, { formula: 'REGEXMATCH([t], "(?<=a)b")' }, { formula: 'REGEXMATCH([t], "[\\\\w-.]+")' }, { formula: 'REGEXMATCH([t], "(\\\\d)\\\\1")' }, { formula: 'REGEXMATCH([t], "\\\\1(\\\\d)")' }, { formula: 'REGEXMATCH([a], "\\\\a")' }, { formula: 'REGEXMATCH([a], "[]")' }, { formula: 'REGEXMATCH([a], "[^]")' },
  { formula: 'REGEXEXTRACT([t], "[0-9]+")' }, { formula: 'REGEXEXTRACT([a], "(\\\\w)(\\\\d)")' }, { formula: 'REGEXEXTRACT([t], "(\\\\d)+")' }, { formula: 'REGEXEXTRACT([u], ".*")' }, { formula: 'REGEXEXTRACT([t], "(?:\\\\d+,)+\\\\d+")' }, { formula: 'REGEXEXTRACT([a], "(x)?a")' }, { formula: 'REGEXEXTRACT([u], ".")' },
  { formula: 'REGEXEXTRACT([t], "(?<first>\\\\d)")' }, { formula: 'REGEXEXTRACT([a], "(a)|(b)")' }, { formula: 'REGEXEXTRACT([u], "[^x]{2}")' },
  { formula: 'REGEXREPLACE([t], "\\\\s+", "_")' }, { formula: 'REGEXREPLACE([a], "(a)(b)?", "[$1|$2]")' }, { formula: 'REGEXREPLACE([a], "o", "$&$&")' }, { formula: 'REGEXREPLACE([t], "(?<d>\\\\d)", "<$<d>>")' }, { formula: 'REGEXREPLACE([a], "^", ">")' }, { formula: 'REGEXREPLACE([a], "$", "<")' },
  { formula: 'REGEXREPLACE([t], "x*", "-")' }, { formula: 'REGEXREPLACE([a], "[aeiou]", "")' }, { formula: 'REGEXREPLACE([a], "[^a-z]", "$$")' }, { formula: 'REGEXREPLACE([u], ".", "*")' }, { formula: 'REGEXREPLACE([t], "(\\\\d)(\\\\d)", "$2$1")' }, { formula: 'REGEXREPLACE([t], "(\\\\d)", "$01-$3-$10")' },
  { formula: "REGEXREPLACE([t], \"a\", [u])" }, { formula: 'REGEXREPLACE([a], "(", "x")' }, { formula: 'REGEXREPLACE([u], "\\\\W", "")' }, { formula: "REGEXMATCH([a], [t])" },
];

/** Everything the pandas side translates on top of FIXED. */
export const EXTRA: { formula: string; tolerance?: number }[] = [
  ...LIBRARY_FORMULAS,
  ...TEXT_FORMULAS,
  ...DATE_FORMULAS,
  { formula: "EXP([i] / 10)", tolerance: 1e-12 }, { formula: "LN([n])", tolerance: 1e-12 }, { formula: "LOG10([n])", tolerance: 1e-12 }, { formula: "LOG([n], 2)", tolerance: 1e-12 }, { formula: "LOG2([n])", tolerance: 1e-12 },
  { formula: "SIN([n])", tolerance: 1e-12 }, { formula: "COS([n])", tolerance: 1e-12 }, { formula: "TAN([i])", tolerance: 1e-12 }, { formula: "POWER([n], 3)", tolerance: 1e-12 }, { formula: "POWER([i], 0.5)", tolerance: 1e-12 }, { formula: "POWER([n], -1)", tolerance: 1e-12 },
  { formula: "MROUND([n], 0.5)" }, { formula: "MROUND([i], 5)" }, { formula: "ROUNDUP([n], 2)" }, { formula: "ROUNDDOWN([n], 1)" }, { formula: "TRUNC([n], 2)" }, { formula: "ROUND([n], [i])" }, { formula: "ROUND([n], 5)" },
  { formula: 'CONCAT([n], "|", [i], "|", [b])' }, { formula: 'CONCAT(1e21, " ", 1e-7, " ", 0.1 + 0.2, " ", 123456789012345680000)' }, { formula: "LEN([n])" }, { formula: 'IFERROR([n] / [i], "n/a")' }, { formula: "[t] + [u]" }, { formula: "[t] + 1" }, { formula: "[n] + [t]" }, { formula: '"abc" + [n]' },
  { formula: 'IF([n] > 1, [n], "none")' }, { formula: "[n] == [t]" }, { formula: "[i] > [t]" }, { formula: "[b] > [t]" }, { formula: "[b] > 0" }, { formula: "UPPER([t])" }, { formula: "LOWER([u])" }, { formula: 'CONTAINS([t], "A")' }, { formula: 'REPLACE([t], "", "-")' }, { formula: "REPLACE([t], [a], [u])" },
  { formula: "LEFT([t], [i])" }, { formula: "RIGHT([t], [n])" }, { formula: "SUBSTRING([t], [i], [i])" }, { formula: "LEFT([t], 2.7)" }, { formula: "RIGHT([t], 0.5)" }, { formula: "SUBSTRING([u], 1.5, 2.5)" },
  { formula: "MODE([i])" }, { formula: "PRODUCT([b])" }, { formula: 'COUNTIF([t] == "Yes")' }, { formula: "SUMIF([n], [i] > 1)", tolerance: 1e-9 }, { formula: "COUNTIF([n] > AVG([n]))" }, { formula: "DIVIDE([n], [i], [t])" },
  { formula: 'IFS([n] > 100, "huge", [n] > 1, "big", TRUE, "small")' }, { formula: 'SWITCH([t], "Yes", 1, "no", 0, -1)' }, { formula: "XOR([t], [u], [b])" }, { formula: "COALESCE([t], [u], [n])" },
  // a result built on the result before it (PREVIOUS_VALUE): a running total, a decay, a text that grows
  { formula: "PREVIOUS_VALUE(0) + [i]" }, { formula: "ROUND(PREVIOUS_VALUE(100) * 0.9 + [i], 6)", tolerance: 1e-9 }, { formula: 'IF([i] > 1, PREVIOUS_VALUE(0) + 1, PREVIOUS_VALUE(0))' },
  // CALCULATE with a condition that itself summarises (SQL leaves it to the engine; a window cannot sit inside another's filter)
  { formula: "CALCULATE(SUM([i]), [n] > AVG([n]))" }, { formula: "CALCULATE(SUM([i]), [b], [t] == \"Yes\", ALL())" },
];


export function generator(seed: number) {
  const rand = mulberry32(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
  const chance = (p: number) => rand() < p;

  const numLeaf = () => pick(["[n]", "[i]", "[n]", "[i]", "[b]", "[t]", "0", "1", "2", "2.5", "-3", "100", "0.1", "10"]);
  const textLeaf = () => pick(["[t]", "[u]", "[a]", '"Yes"', '"x"', '"5"', '""', '" "', '", "', '"abc "', '"paris"', "[t]", "[a]"]);
  const boolLeaf = () => pick(["[b]", "TRUE", "FALSE", "[b]"]);

  function num(d: number): string {
    if (d <= 0 || chance(0.25)) return numLeaf();
    const a = () => num(d - 1);
    switch (Math.floor(rand() * 26)) {
      case 0: return `(${a()} + ${a()})`;
      case 1: return `(${a()} - ${a()})`;
      case 2: return `(${a()} * ${a()})`;
      case 3: return `(${a()} / ${a()})`;
      case 4: return `(${a()} % ${a()})`;
      case 5: return `ROUND(${a()}, ${pick([0, 1, 2, 3, 4, 8])})`;
      case 6: return `${pick(["ABS", "FLOOR", "CEIL", "SQRT", "SIGN", "INT"])}(${a()})`;
      case 7: return `IF(${bool(d - 1)}, ${a()}, ${a()})`;
      case 8: return `IFNULL(${a()}, ${a()})`;
      case 9: return `${pick(["MIN", "MAX"])}(${a()}, ${a()})`;
      case 10: return `MOD(${a()}, ${a()})`;
      case 11: return `LEN(${text(d - 1)})`;
      case 12: return `COALESCE(${a()}, ${a()}, ${a()})`;
      case 13: return `CLAMP(${a()}, ${a()}, ${a()})`;
      case 14: return `(-${a()})`;
      case 15: return `DIVIDE(${a()}, ${a()}, ${pick(["0", "1", "[n]"])})`;
      case 16: return `${pick(["ROWNUMBER()", "RANK(" + column() + ")", "RANK(" + column() + ", FALSE)", "PERCENTRANK(" + column() + ")", "NTILE(" + column() + ", " + pick([2, 3, 7]) + ")"])}${overGroup()}`;
      case 17: {
        // integers and numbers written as text are exact in either order of adding; decimals of wildly different sizes are not (the fixed list tries them with a tolerance)
        const fn = pick(["RUNNINGTOTAL", "PERCENTOFTOTAL", "MOVINGAVERAGE"]);
        return `${fn}(${pick(["[i]", "[i]", "[t]"])}${fn === "MOVINGAVERAGE" ? pick([", 3", ", 2"]) : ""})${overGroup()}`;
      }
      case 18: return `FIND(${pick(['"a"', '"1"', '" "'])}, ${text(d - 1)}${pick(["", ", 2", ", 3"])})`;
      case 19: return `VALUE(${text(d - 1)})`;
      case 20: return `MROUND(${a()}, ${pick(["0.5", "5", "[i]", "0", "-2"])})`;
      case 21: return `ROUND(${pick(["LN(" + pick(["[i]", "[n]", "ABS([i]) + 1"]), "SIN(" + pick(["[i]", "[n]"]), "LOG10(" + pick(["[i]", "[n]"]), "EXP([b]"])}), 6)`;
      case 22: return `${pick(["PREVIOUS", "NEXT"])}(${column()}${pick(["", ", 2"])})`;
      case 23: return `${pick(["SUM([i])", "SUM([b])", "MAX([n])", "MAX([i])", "COUNT([n])", "COUNT([b])"])} OVER (${pick(["[a]", "[b]", "[a], [b]"])})`;
      case 24: return `BIN(${a()}, ${pick(["5", "10", "0.5", "[i]", "3"])}${pick(["", ", 0", ", 1, \"to\"", ", -10, \"start\"", ", 0, \"range\""])})`;
      default: return `QUOTIENT(${a()}, ${a()})`;
    }
  }
  const column = () => pick(["[n]", "[i]", "[t]", "[b]", "[u]", "[a]"]);
  const overGroup = () => (chance(0.3) ? ` OVER (${pick(["[a]", "[b]", "[i]"])})` : "");
  function text(d: number): string {
    if (d <= 0 || chance(0.3)) return textLeaf();
    const a = () => text(d - 1);
    switch (Math.floor(rand() * 21)) {
      case 0: return `CONCAT(${a()}, ${a()})`;
      case 1: return `(${a()} + ${pick(['", "', '"-"', '" "', '"x"', '": "'])} + ${a()})`;
      case 2: return `TRIM(${a()})`;
      case 3: return `LEFT(${a()}, ${pick([0, 1, 2, 5])})`;
      case 4: return `RIGHT(${a()}, ${pick([0, 1, 2, 5])})`;
      case 5: return `SUBSTRING(${a()}, ${pick([1, 2, 3])}, ${pick([1, 2, 4])})`;
      case 6: return `REPLACE(${a()}, ${pick(['"a"', '","', '" "', '"1"'])}, ${pick(['""', '"_"', '"zz"'])})`;
      case 7: return `UPPER(${a()})`;
      case 8: return `LOWER(${a()})`;
      case 9: return `IF(${bool(d - 1)}, ${a()}, ${a()})`;
      case 10: return `${pick(["PROPER", "CLEAN"])}(${a()})`;
      case 11: return `${pick(["PADLEFT", "PADRIGHT"])}(${a()}, ${pick([0, 3, 6, 10])}${pick(["", ", \"*\"", ", \"ab\""])})`;
      case 12: return `REPT(${a()}, ${pick([0, 1, 2, 3])})`;
      case 13: return `${pick(["TEXTBEFORE", "TEXTAFTER"])}(${a()}, ${pick(['","', '" "', '"a"', '"."'])}${pick(["", ", 2", ", -1"])})`;
      case 14: return `SPLIT(${a()}, ${pick(['","', '" "', '""'])}, ${pick([1, 2, 3, 0])})`;
      case 15: return `TEXTJOIN(${pick(['"-"', '", "'])}, ${pick(["TRUE", "FALSE"])}, ${a()}, ${a()}, ${numLeaf()})`;
      case 16: return `TEXTBETWEEN(${a()}, ${pick(['"a"', '"("', '" "'])}, ${pick(['"b"', '")"', '" "'])})`;
      case 17: return `TEXT(${num(d - 1)}, ${pick(['"0.00"', '"#,##0"', '"0.0%"', '"000"', '"$#,##0.00"', '"0.##"'])})`;
      case 18: return `REGEXREPLACE(${a()}, ${pick(['"[aeiou]"', '"\\s+"', '"(\\d)(\\d)"', '"^\\s*"', '"o+"', '"(a)|(b)"', '"."', '"[^a-z]"', '"\\bY"'])}, ${pick(['""', '"_"', '"[$1]"', '"$&$&"', '"$2$1"', '"$$"'])})`;
      case 19: return `REGEXEXTRACT(${a()}, ${pick(['"[0-9]+"', '"(\\w+)\\s"', '".{2}"', '"[^a-z]"', '"(x)?a"'])})`;
      default: return `IFNULL(${a()}, ${a()})`;
    }
  }
  function bool(d: number): string {
    if (d <= 0 || chance(0.2)) return pick([boolLeaf(), `${numLeaf()} > ${pick(["0", "1", "[i]"])}`]);
    const a = () => bool(d - 1);
    switch (Math.floor(rand() * 16)) {
      case 0: return `(${num(d - 1)} ${pick([">", ">=", "<", "<=", "==", "!="])} ${num(d - 1)})`;
      case 1: return `(${text(d - 1)} ${pick(["==", "!=", ">", "<=", ">="])} ${text(d - 1)})`;
      case 2: return `(${text(d - 1)} ${pick(["==", "!=", ">", "<"])} ${num(d - 1)})`;
      case 3: return `(${a()} AND ${a()})`;
      case 4: return `(${a()} OR ${a()})`;
      case 5: return `NOT ${a()}`;
      case 6: return `ISNULL(${pick([num(d - 1), text(d - 1)])})`;
      case 7: return `ISNUMBER(${pick([num(d - 1), text(d - 1)])})`;
      case 8: return `IN(${text(d - 1)}, "Yes", "no", "12", ${text(0)})`;
      case 9: return `BETWEEN(${num(d - 1)}, ${num(0)}, ${num(0)})`;
      case 10: return `(${boolLeaf()} ${pick(["==", "!="])} ${pick([boolLeaf(), '"yes"', "1", "0", text(0)])})`;
      case 11: return `${pick(["CONTAINS", "STARTSWITH", "ENDSWITH"])}(${text(d - 1)}, ${pick(['"a"', '"P"', '"1"', text(0)])})`;
      case 12: return `XOR(${a()}, ${a()})`;
      case 13: return `EXACT(${text(d - 1)}, ${text(d - 1)})`;
      case 14: return `REGEXMATCH(${text(d - 1)}, ${pick(['"^[0-9]+$"', '"a|e"', '"\\d{2}"', '"^.{3}$"', '"[^a-z]{2}"', '"\\bYes\\b"', '"^\\s*$"'])})`;
      default: return `ISTEXT(${text(d - 1)})`;
    }
  }
  return () => {
    switch (Math.floor(rand() * 3)) {
      case 0: return num(3);
      case 1: return text(3);
      default: return bool(3);
    }
  };
}

