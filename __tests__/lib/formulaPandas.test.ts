import { describe, it, expect } from "vitest";
import { formulaToPandas } from "../../lib/formula/pandas";
import { INVALID_PYTHON_PATTERN, jsRegexToPython } from "../../lib/formula/regexPython";

// The proof that the Python gives the same cells as the engine is __tests__/live/formulaPandasParity.live.test.ts (needs a Python with pandas). These check which formulas
// are translated, what each needs from the runtime, and the regular-expression translation, none of which needs Python.

const ok = (formula: string) => {
  const result = formulaToPandas(formula);
  if (!result.ok) throw new Error(`${formula}: ${result.reason}`);
  return result;
};
const reason = (formula: string) => {
  const result = formulaToPandas(formula);
  if (result.ok) throw new Error(`${formula} was translated`);
  return result.reason;
};

describe("what the runtime has to bring", () => {
  it("says which optional parts a formula calls", () => {
    expect(ok("[x] * 2")).toMatchObject({ dates: false, text: false, rows: false });
    expect(ok("YEAR([when])")).toMatchObject({ dates: true, text: false, rows: false });
    expect(ok("PROPER([name])")).toMatchObject({ dates: false, text: true, rows: false });
    expect(ok('TEXT([when], "yyyy")')).toMatchObject({ dates: true, text: true });
    expect(ok("RUNNINGTOTAL([x])")).toMatchObject({ rows: true, text: false });
    expect(ok("AVG([x]) OVER ([g])")).toMatchObject({ rows: true });
    expect(ok("CALCULATE(SUM([x]), [y] > 1)")).toMatchObject({ rows: true });
    expect(ok("BIN([x], 5)")).toMatchObject({ rows: true });
    expect(ok("RAND()")).toMatchObject({ rows: true });
    expect(ok('REGEXMATCH([name], "a+")')).toMatchObject({ text: true });
  });
});

describe("the functions of the rows around a row", () => {
  it("passes the default of a missing value, as the engine reads it", () => {
    expect(ok("RANK([x])").expression).toBe('_f_across("RANK", df, "x", True)');
    expect(ok("RANK([x], FALSE)").expression).toBe('_f_across("RANK", df, "x", False)');
    expect(ok("PREVIOUS([x])").expression).toBe('_f_across("PREVIOUS", df, "x", 1)');
    expect(ok("NTILE([x], 4)").expression).toBe('_f_across("NTILE", df, "x", 4)');
    expect(ok("ROWNUMBER()").expression).toBe('_f_across("ROWNUMBER", df)');
    expect(reason("RANK()")).toMatch(/RANK with 0 values/);
    expect(reason("RANK([x] + 1)")).toMatch(/something other than one column/);
  });

  it("gives each RAND() of a formula its own number", () => {
    expect(ok("RAND() + RAND()").expression).toBe('_f_plus(_f_rand(df, 0), _f_rand(df, 1))');
    expect(ok("RANDBETWEEN(1, 6)").expression).toBe("_f_randbetween(df, 0, 1, 6)");
  });
});

describe("OVER and CALCULATE", () => {
  it("works the call out on the table of each group", () => {
    expect(ok("AVG([x]) OVER ([g])").expression).toBe('_f_over(df, ["g"], lambda df: _f_agg("AVG", df, "x"))');
    expect(ok("RANK([x]) OVER ([g], [h])").expression).toBe('_f_over(df, ["g", "h"], lambda df: _f_across("RANK", df, "x", True))');
    expect(reason("ABS([x]) OVER ([g])")).toMatch(/OVER after/);
  });

  it("works a measure out on the rows that meet the filters; ALL() goes back to the rows in view", () => {
    expect(ok("CALCULATE(SUM([x]), [y] > 1)").expression).toBe('_f_calc(df, None, [_f_order(">", _f_col(df, "y"), 1)], lambda rows1, keep1: _f_agg("SUM", rows1, "x"))');
    expect(ok("CALCULATE(COUNTROWS(), ALL())").expression).toBe('_f_calc(df, None, [None], lambda rows1, keep1: _f_agg("COUNTROWS", rows1, ""))');
    // a condition inside the measure is cut down to the rows kept
    expect(ok("CALCULATE(COUNTIF([x] > 1), [y])").expression).toContain("_f_sub(_f_truthy(");
    // nested: the inner one starts from the rows of the outer one
    expect(ok("CALCULATE(CALCULATE(SUM([x]), [a]), [b])").expression).toContain("_f_calc(df, keep1, [");
  });

  it("refuses what would have to rank among the rows CALCULATE kept", () => {
    expect(reason("CALCULATE(RANK([x]), [y])")).toMatch(/inside CALCULATE/);
    expect(reason("CALCULATE(RAND(), [y])")).toMatch(/inside CALCULATE/);
    expect(reason("ALL()")).toMatch(/the function ALL/);
  });
});

describe("regular expressions", () => {
  it("need a pattern written in the formula, which is turned into Python's dialect while the code is made", () => {
    expect(reason("REGEXMATCH([name], [other])")).toMatch(/not written in the formula/);
    expect(ok('REGEXMATCH([name], "^a.b$")').expression).toBe('_f_regexmatch(_f_col(df, "name"), "^a[^\\\\n\\\\r\\\\u2028\\\\u2029]b\\\\Z")');
    expect(ok('REGEXREPLACE([name], "(a)", "[$1]")').expression).toContain("_f_regexreplace(");
    expect(reason('REGEXMATCH([name], "(?<=a)b")')).toMatch(/Python reads differently/);
  });
});

describe("jsRegexToPython", () => {
  it("passes what both dialects read alike", () => {
    for (const pattern of ["abc", "a|b", "^[0-9]+$".replace("$", "").replace("^", "^"), "[a-z]{2,3}", "(?:ab)+?c*", "\\d+\\.\\d*", "\\w\\W\\b\\B", "x(?=y)", "x(?!y)"]) {
      expect(jsRegexToPython(pattern), pattern).toBe(pattern);
    }
  });

  it("writes the dot, the end of text and the spaces the way JavaScript reads them", () => {
    expect(jsRegexToPython("a.b")).toBe("a[^\\n\\r\\u2028\\u2029]b");
    expect(jsRegexToPython("end$")).toBe("end\\Z");
    expect(jsRegexToPython("\\s")).toContain("\\xa0");
    expect(jsRegexToPython("[\\s,]")).toMatch(/^\[\\t\\n.*,\]$/);
    expect(jsRegexToPython("\\S")).toMatch(/^\[\^/);
    expect(jsRegexToPython("[.$]")).toBe("[.$]");
  });

  it("renames groups, escapes the braces that are not quantifiers, and keeps references to closed groups", () => {
    expect(jsRegexToPython("(?<year>\\d{4})-\\k<year>")).toBe("(?P<year>\\d{4})-(?P=year)");
    expect(jsRegexToPython("a{")).toBe("a\\{");
    expect(jsRegexToPython("a{,2}")).toBe("a\\{,2\\}");
    expect(jsRegexToPython("a}")).toBe("a\\}");
    expect(jsRegexToPython("(\\d)\\1")).toBe("(\\d)\\1");
  });

  it("gives Python a pattern it cannot read when JavaScript cannot read it either", () => {
    expect(jsRegexToPython("(unclosed")).toBe(INVALID_PYTHON_PATTERN);
    expect(jsRegexToPython("a**")).toBe(INVALID_PYTHON_PATTERN);
    expect(jsRegexToPython("(?i)x")).toBe(INVALID_PYTHON_PATTERN);
  });

  it("refuses what it cannot be sure of", () => {
    expect(jsRegexToPython("(?<=a)b")).toBeNull();
    expect(jsRegexToPython("(?<!a)b")).toBeNull();
    expect(jsRegexToPython("\\a")).toBeNull(); // a bell in Python, the letter in JavaScript
    expect(jsRegexToPython("\\p{L}")).toBeNull();
    expect(jsRegexToPython("\\0")).toBeNull();
    expect(jsRegexToPython("\\1(\\d)")).toBeNull(); // a reference to a group not closed yet
    expect(jsRegexToPython("(a)|b\\1")).toBeNull(); // an alternative may skip the group
    expect(jsRegexToPython("(a)?\\1")).toBeNull();
    expect(jsRegexToPython("[]")).toBeNull();
    expect(jsRegexToPython("[^]")).toBeNull();
    expect(jsRegexToPython("[\\w-.]")).toBeNull();
    expect(jsRegexToPython("[\\S]")).toBeNull();
    expect(jsRegexToPython("[\\b]")).toBeNull();
    expect(jsRegexToPython("(?<n$>a)")).toBeNull();
  });
});
