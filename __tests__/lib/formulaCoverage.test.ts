import { describe, it, expect } from "vitest";
import { ENGINE_ONLY_ACROSS, canonicalFunctionName, engineFunctionNames, parseExpression, type ExprNode } from "../../lib/formula/engine";
import { formulaToSql, type SqlColumn } from "../../lib/formula/sql";
import { formulaToPandas } from "../../lib/formula/pandas";
import { evaluateFormulaColumn } from "../../lib/ml/preprocessing/expressionEngine";
import { EXTRA, FIXED, buildRows, dataFrame } from "../helpers/formulaFuzz";
import { LIBRARY_FORMULAS } from "../helpers/formulaFuzzLibrary";
import { COLUMN_FUNCTIONS } from "../../lib/formula/library/columns";
import { DISTRIBUTION_FUNCTIONS } from "../../lib/formula/library/distributions";
import { FINANCIAL_FUNCTIONS } from "../../lib/formula/library/financial";
import { MATH_FUNCTIONS } from "../../lib/formula/library/math";
import { ENGINEERING_FUNCTIONS } from "../../lib/formula/library/engineering";
import { BOND_FUNCTIONS } from "../../lib/formula/library/bonds";
import { SPATIAL_FUNCTIONS } from "../../lib/formula/library/spatial";
import { MISC_FUNCTIONS } from "../../lib/formula/library/misc";
import { TEXT_EXTRA_FUNCTIONS } from "../../lib/formula/library/text";
import { EXTRA_DATE_FUNCTIONS } from "../../lib/formula/textDate";

// Every function the formula engine runs has a formula in the shared lists the live parity tests use (FIXED and EXTRA in __tests__/helpers/formulaFuzz.ts), and for each one
// this says whether the SQL and the pandas translations have a twin of it. A function with no SQL twin is listed here with the reason, so a gap is a decision someone wrote
// down and a new function cannot be added without choosing. The cell-by-cell proof that a twin gives the engine's answer is in __tests__/live/formula*Parity.live.test.ts.

const COLUMNS: Record<string, SqlColumn> = {
  id: { kind: "integer" },
  n: { kind: "number", floating: true },
  i: { kind: "integer" },
  b: { kind: "boolean" },
  t: { kind: "text" },
  a: { kind: "text" },
  u: { kind: "text" },
  d: { kind: "text" },
  e: { kind: "text" },
};

const DATES = "dates are text in layouts of their own (year first or month first, with a time and a zone or without), which the database does not read the way the engine does";
const DATE_FUNCTIONS = ["TODAY", "NOW", "DATE", "DATEVALUE", "YEAR", "QUARTER", "MONTH", "MONTHNAME", "DAY", "HOUR", "MINUTE", "SECOND", "WEEKNUM", "WEEKDAY", "DAYNAME", "DATEADD", "DATEDIFF", "EOMONTH", "DATETRUNC"];

/** The functions the SQL translation leaves to the engine on purpose, with why. The reason (a pattern) is what the translation says when it declines. */
const NO_SQL_TWIN: Record<string, { why: string; says: RegExp }> = {
  ...Object.fromEntries(DATE_FUNCTIONS.map((name) => [name, { why: DATES, says: new RegExp(`function ${name}`) }])),
  MODE: { why: "the smaller value wins a tie, and no database function breaks a tie that way", says: /MODE/ },
  PREVIOUS_VALUE: { why: "a result that builds on the result before it is a recurrence, which a database works out with a recursive query rather than a function of a column", says: /PREVIOUS_VALUE/ },
  TEXT: { why: "JavaScript rounds an exact tie of a number format up and the database to even; dates in it are read by the engine's own rules", says: /TEXT/ },
  BIN: { why: "its labels are written with JavaScript's number formatting (the Bin tool in Transform has its own SQL)", says: /BIN/ },
  REGEXMATCH: { why: "the database reads a regular expression with RE2, JavaScript with its own rules (lookahead, backreferences, what . and \\s match)", says: /regular expression/ },
  REGEXEXTRACT: { why: "the same as REGEXMATCH", says: /regular expression/ },
  REGEXREPLACE: { why: "the same as REGEXMATCH", says: /regular expression/ },
};

/** The functions of the Excel-parity library (lib/formula/library/ and the extra date functions). The SQL translation and the Python code view have no twin of these yet: the engine runs them,
 *  and the translations decline them with a reason instead of guessing. Each can come off this list as a twin is written; a function of it that already has one is fine. */
const LIBRARY = new Set<string>([
  ...Object.keys(MATH_FUNCTIONS),
  ...Object.keys(ENGINEERING_FUNCTIONS),
  ...Object.keys(BOND_FUNCTIONS),
  ...Object.keys(SPATIAL_FUNCTIONS),
  ...ENGINE_ONLY_ACROSS,
  ...Object.keys(MISC_FUNCTIONS),
  ...Object.keys(TEXT_EXTRA_FUNCTIONS),
  ...Object.keys(EXTRA_DATE_FUNCTIONS),
  ...Object.keys(FINANCIAL_FUNCTIONS),
  ...Object.keys(DISTRIBUTION_FUNCTIONS),
  ...Object.keys(COLUMN_FUNCTIONS),
  "SUMX", "AVERAGEX", "MINX", "MAXX", "COUNTX", "COUNTAX", "PRODUCTX", "MEDIANX", "CONCATENATEX", "ISERROR",
]);

const walk = (node: ExprNode, found: Set<string>): void => {
  switch (node.t) {
    case "call":
      found.add(canonicalFunctionName(node.name));
      node.args.forEach((arg) => walk(arg, found));
      break;
    case "over":
      walk(node.call, found);
      break;
    case "unary":
      walk(node.a, found);
      break;
    case "bin":
      walk(node.a, found);
      walk(node.b, found);
      break;
    case "if":
      node.branches.forEach((branch) => {
        walk(branch.cond, found);
        walk(branch.then, found);
      });
      if (node.else) walk(node.else, found);
      break;
    default:
  }
};

/** The formulas of the shared lists that parse, with the functions each one calls. */
const probes = [...FIXED, ...EXTRA]
  .map((entry) => entry.formula)
  .filter(Boolean)
  .flatMap((formula) => {
    try {
      const found = new Set<string>();
      walk(parseExpression(formula), found);
      return [{ formula, functions: found }];
    } catch {
      return [];
    }
  });

const probesOf = (name: string) => probes.filter((probe) => probe.functions.has(name)).map((probe) => probe.formula);
const names = engineFunctionNames().filter((name) => name !== "ALL" && name !== "ALLEXCEPT");

describe("every function of the formula engine", () => {
  it("has a formula in the shared lists, so the live parity tests try it", () => {
    const unprobed = names.filter((name) => probesOf(name).length === 0);
    expect(unprobed, "add a formula for each of these to FIXED or EXTRA in __tests__/helpers/formulaFuzz.ts").toEqual([]);
  });

  it("is worked out by the engine without an error, except the formulas that are wrong on purpose (to see the translations decline them)", () => {
    const df = dataFrame(buildRows());
    const failed = probes.filter((probe) => evaluateFormulaColumn(df, probe.formula).error !== null).map((probe) => probe.formula);
    expect(failed.sort()).toEqual(["CALCULATE(COUNTROWS(), [b]) OVER ([a])", "NTILE([n])"]);
  });

  it("has a pandas twin (the Transform window's code view runs every formula the engine does)", () => {
    const missing = names.filter((name) => !LIBRARY.has(name) && !probesOf(name).some((formula) => formulaToPandas(formula).ok));
    expect(missing).toEqual([]);
  });

  it("has a SQL twin, or is listed with the reason it has none", () => {
    const withoutTwin = names.filter((name) => !LIBRARY.has(name) && !probesOf(name).some((formula) => formulaToSql(formula, COLUMNS, { rowOrder: "_rn" }).ok));
    expect(withoutTwin.filter((name) => !(name in NO_SQL_TWIN))).toEqual([]);
  });

  it("is declined by the translations, with a reason, when it is a function of the library they do not know (never a guess)", () => {
    for (const { formula } of LIBRARY_FORMULAS) {
      const sql = formulaToSql(formula, COLUMNS, { rowOrder: "_rn" });
      const pandas = formulaToPandas(formula);
      if (!sql.ok) expect(sql.reason.length, formula).toBeGreaterThan(5);
      if (!pandas.ok) expect(pandas.reason.length, formula).toBeGreaterThan(5);
    }
  });

  it("is only listed as having no SQL twin while that is true, and with the reason the translation gives", () => {
    for (const [name, { why, says }] of Object.entries(NO_SQL_TWIN)) {
      expect(why.length, name).toBeGreaterThan(20);
      const outcomes = probesOf(name).map((formula) => formulaToSql(formula, COLUMNS, { rowOrder: "_rn" }));
      expect(outcomes.length, `${name} has a formula`).toBeGreaterThan(0);
      expect(outcomes.filter((outcome) => outcome.ok).map(() => name), `${name} is translated now: take it off the list`).toEqual([]);
      expect(outcomes.some((outcome) => !outcome.ok && says.test(outcome.reason)), `${name}: ${outcomes.map((o) => (o.ok ? "ok" : o.reason)).join(" | ")}`).toBe(true);
    }
  });
});
