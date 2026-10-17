import { describe, it, expect } from "vitest";
import { evaluateCalculatedField } from "../../components/studio/dashboard/calculatedFields";
import { toMs, msToText } from "../../lib/formula/textDate";
import { validateFormula } from "../../lib/formula/validate";
import { searchFormulaFunctions, getFormulaFunction } from "../../lib/formula/catalog";

const run = (formula: string, row: Record<string, unknown> = {}): unknown => evaluateCalculatedField(formula, row);

describe("reading dates", () => {
  it("reads year-first text as written, with or without a time, and month-first US dates", () => {
    expect(msToText(toMs("2021-03-05")!)).toBe("2021-03-05");
    expect(msToText(toMs("2021-03-05 10:11:12")!)).toBe("2021-03-05 10:11:12");
    expect(msToText(toMs("2021-03-05T10:11:12Z")!)).toBe("2021-03-05 10:11:12");
    expect(msToText(toMs("3/5/2021")!)).toBe("2021-03-05");
    expect(msToText(toMs(new Date(2021, 2, 5))!)).toBe("2021-03-05");
  });
  it("refuses what is not a date, including a day that does not exist", () => {
    expect(toMs("2021-02-30")).toBeNull();
    expect(toMs("not a date")).toBeNull();
    expect(toMs("")).toBeNull();
    expect(toMs(null)).toBeNull();
    expect(toMs(20210305)).toBeNull();
    expect(toMs("2021-13-01")).toBeNull();
  });
});

describe("taking a date apart", () => {
  const row = { d: "2021-03-05 14:30:15" };
  it("gives the parts", () => {
    expect(run("YEAR([d])", row)).toBe(2021);
    expect(run("QUARTER([d])", row)).toBe(1);
    expect(run("MONTH([d])", row)).toBe(3);
    expect(run("MONTHNAME([d])", row)).toBe("March");
    expect(run("DAY([d])", row)).toBe(5);
    expect(run("HOUR([d])", row)).toBe(14);
    expect(run("MINUTE([d])", row)).toBe(30);
    expect(run("SECOND([d])", row)).toBe(15);
    expect(run("DAYNAME([d])", row)).toBe("Friday");
  });
  it("counts weekdays from Sunday, or from Monday with 2", () => {
    expect(run("WEEKDAY([d])", row)).toBe(6);
    expect(run("WEEKDAY([d], 2)", row)).toBe(5);
    expect(run("WEEKDAY(\"2021-03-07\")")).toBe(1);
    expect(run("WEEKDAY(\"2021-03-07\", 2)")).toBe(7);
  });
  it("numbers the weeks the ISO way", () => {
    expect(run("WEEKNUM(\"2021-03-05\")")).toBe(9);
    expect(run("WEEKNUM(\"2021-01-01\")")).toBe(53);
    expect(run("WEEKNUM(\"2024-12-30\")")).toBe(1);
    expect(run("WEEKNUM(\"2020-12-31\")")).toBe(53);
  });
  it("gives an empty cell for an empty or unreadable date", () => {
    expect(run("YEAR([d])", { d: "" })).toBeNull();
    expect(run("MONTH([d])", { d: "soon" })).toBeNull();
    expect(run("DAY([d])", {})).toBeNull();
  });
});

describe("making and moving dates", () => {
  it("makes a date, rolling over like Excel", () => {
    expect(run("DATE(2024, 2, 29)")).toBe("2024-02-29");
    expect(run("DATE(2024, 14, 1)")).toBe("2025-02-01");
    expect(run("DATE(2024, 3, 0)")).toBe("2024-02-29");
    expect(run("DATE([y], 1, 1)", { y: "x" })).toBeNull();
  });
  it("reads a date from text", () => {
    expect(run("DATEVALUE(\"3/5/2021\")")).toBe("2021-03-05");
    expect(run("DATEVALUE(\"2021-03-05 10:00:00\")")).toBe("2021-03-05");
    expect(run("DATEVALUE(\"nope\")")).toBeNull();
  });
  it("adds units, stopping at the end of a short month", () => {
    expect(run("DATEADD(\"2021-01-31\", 1, \"month\")")).toBe("2021-02-28");
    expect(run("DATEADD(\"2024-01-31\", 1, \"month\")")).toBe("2024-02-29");
    expect(run("DATEADD(\"2021-03-05\", 30)")).toBe("2021-04-04");
    expect(run("DATEADD(\"2021-03-05\", -5, \"day\")")).toBe("2021-02-28");
    expect(run("DATEADD(\"2021-03-05\", 1, \"year\")")).toBe("2022-03-05");
    expect(run("DATEADD(\"2021-03-05\", 2, \"quarter\")")).toBe("2021-09-05");
    expect(run("DATEADD(\"2021-03-05\", 1, \"week\")")).toBe("2021-03-12");
    expect(run("DATEADD(\"2021-03-05 10:00:00\", 90, \"minute\")")).toBe("2021-03-05 11:30:00");
    expect(run("DATEADD(\"2020-02-29\", 1, \"year\")")).toBe("2021-02-28");
  });
  it("finds the end of a month and cuts a date back to the start of a period", () => {
    expect(run("EOMONTH(\"2024-02-10\")")).toBe("2024-02-29");
    expect(run("EOMONTH(\"2024-02-10\", 1)")).toBe("2024-03-31");
    expect(run("EOMONTH(\"2024-02-10\", -2)")).toBe("2023-12-31");
    expect(run("DATETRUNC(\"2021-03-17\", \"month\")")).toBe("2021-03-01");
    expect(run("DATETRUNC(\"2021-03-17\", \"year\")")).toBe("2021-01-01");
    expect(run("DATETRUNC(\"2021-03-17\", \"quarter\")")).toBe("2021-01-01");
    expect(run("DATETRUNC(\"2021-03-17\", \"week\")")).toBe("2021-03-15");
    expect(run("DATETRUNC(\"2021-03-17 10:45:30\", \"hour\")")).toBe("2021-03-17 10:00:00");
    expect(run("DATETRUNC(\"2021-03-17\", \"fortnight\")")).toBeNull();
  });
});

describe("the time between two dates", () => {
  it("counts whole units, in either direction", () => {
    expect(run("DATEDIFF(\"2021-03-05\", \"2021-03-15\")")).toBe(10);
    expect(run("DATEDIFF(\"2021-03-15\", \"2021-03-05\")")).toBe(-10);
    expect(run("DATEDIFF(\"2021-03-05\", \"2021-03-20\", \"week\")")).toBe(2);
    expect(run("DATEDIFF(\"2021-03-05 10:00:00\", \"2021-03-05 12:30:00\", \"hour\")")).toBe(2);
    expect(run("DATEDIFF(\"2021-03-05 10:00:00\", \"2021-03-05 10:00:45\", \"second\")")).toBe(45);
  });
  it("counts a month only once it is complete", () => {
    expect(run("DATEDIFF(\"2021-01-15\", \"2021-03-14\", \"month\")")).toBe(1);
    expect(run("DATEDIFF(\"2021-01-15\", \"2021-03-15\", \"month\")")).toBe(2);
    expect(run("DATEDIFF(\"2021-03-14\", \"2021-01-15\", \"month\")")).toBe(-1);
    expect(run("DATEDIFF(\"2020-03-01\", \"2021-02-28\", \"year\")")).toBe(0);
    expect(run("DATEDIFF(\"2020-03-01\", \"2021-03-01\", \"year\")")).toBe(1);
    expect(run("DATEDIFF(\"2021-01-01\", \"2021-09-30\", \"quarter\")")).toBe(2);
    // "month" counts the whole months that have passed; the calendar units count the boundaries crossed (the DAX, SQL and Tableau way)
    expect(run("DATEDIFF(\"2021-01-31\", \"2021-02-01\", \"month\")")).toBe(0);
    expect(run("DATEDIFF(\"2021-01-31\", \"2021-02-01\", \"calendar month\")")).toBe(1);
    expect(run("DATEDIFF(\"2021-02-01\", \"2021-01-31\", \"calendar-month\")")).toBe(-1);
    expect(run("DATEDIFF(\"2021-01-15\", \"2021-03-14\", \"calendar_months\")")).toBe(2);
    expect(run("DATEDIFF(\"2021-03-31\", \"2021-04-01\", \"calendar quarter\")")).toBe(1);
    expect(run("DATEDIFF(\"2021-01-01\", \"2021-03-31\", \"calendar quarter\")")).toBe(0);
    expect(run("DATEDIFF(\"2020-12-31\", \"2021-01-01\", \"calendar year\")")).toBe(1);
    expect(run("DATEDIFF(\"2020-12-31\", \"2021-01-01\", \"year\")")).toBe(0);
  });
  it("is empty when a date is, or the unit is unknown, and DATEDIF is the same function", () => {
    expect(run("DATEDIFF([a], \"2021-03-05\")", { a: "" })).toBeNull();
    expect(run("DATEDIFF(\"2021-03-05\", \"2021-03-06\", \"decade\")")).toBeNull();
    expect(run("DATEDIF(\"2021-03-05\", \"2021-03-06\")")).toBe(1);
  });
  it("works on a table: the age in days of each row", () => {
    const rows = [{ s: "2021-01-01", e: "2021-01-31" }, { s: "2021-02-01", e: "" }];
    expect(rows.map((r) => run("DATEDIFF([s], [e])", r))).toEqual([30, null]);
  });
  it("today and now are the date and the time of the clock", () => {
    expect(String(run("TODAY()"))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(String(run("NOW()"))).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(run("DATEDIFF(TODAY(), TODAY())")).toBe(0);
  });
});

describe("text", () => {
  it("capitalises words, cleans hidden characters", () => {
    expect(run("PROPER(\"mARY smith-JONES\")")).toBe("Mary Smith-Jones");
    // An apostrophe does not start a new word, so "don't" stays "Don't".
    expect(run("PROPER(\"don't STOP\")")).toBe("Don't Stop");
    expect(run("PROPER([x])", { x: null })).toBe("");
    expect(run("CLEAN([x])", { x: "a\u0000b​c\td" })).toBe("abcd");
  });
  it("finds text: FIND tells capitals apart, SEARCH does not, both count from 1 and give empty when absent", () => {
    expect(run("FIND(\"@\", \"a@b.com\")")).toBe(2);
    expect(run("FIND(\"B\", \"abc\")")).toBeNull();
    expect(run("SEARCH(\"B\", \"abc\")")).toBe(2);
    expect(run("FIND(\"a\", \"banana\", 3)")).toBe(4);
  });
  it("takes text before, after and between delimiters", () => {
    expect(run("TEXTBEFORE(\"a@b.com\", \"@\")")).toBe("a");
    expect(run("TEXTAFTER(\"a@b.com\", \"@\")")).toBe("b.com");
    expect(run("TEXTBEFORE(\"a-b-c\", \"-\", 2)")).toBe("a-b");
    expect(run("TEXTAFTER(\"a-b-c\", \"-\", -1)")).toBe("c");
    expect(run("TEXTBEFORE(\"abc\", \"-\")")).toBeNull();
    expect(run("TEXTBETWEEN(\"id (42) x\", \"(\", \")\")")).toBe("42");
    expect(run("TEXTBETWEEN(\"no brackets\", \"(\", \")\")")).toBeNull();
  });
  it("splits and joins", () => {
    expect(run("SPLIT(\"Ada Lovelace\", \" \", 2)")).toBe("Lovelace");
    expect(run("SPLIT(\"a,b\", \",\", 3)")).toBeNull();
    expect(run("TEXTJOIN(\", \", TRUE, [a], [b], [c])", { a: "x", b: "", c: "z" })).toBe("x, z");
    expect(run("TEXTJOIN(\"-\", FALSE, [a], [b], [c])", { a: "x", b: "", c: "z" })).toBe("x--z");
  });
  it("repeats and pads", () => {
    expect(run("REPT(\"ab\", 3)")).toBe("ababab");
    expect(run("REPT(\"ab\", -1)")).toBeNull();
    expect(run("PADLEFT(\"42\", 5, \"0\")")).toBe("00042");
    expect(run("PADLEFT(\"42\", 5)")).toBe("   42");
    expect(run("PADRIGHT(\"42\", 5, \"-\")")).toBe("42---");
    expect(run("PADLEFT(\"12345\", 3)")).toBe("12345");
    expect(run("EXACT(\"Yes\", \"yes\")")).toBe(false);
    expect(run("EXACT(\"Yes\", \"Yes\")")).toBe(true);
  });
  it("reads numbers from text", () => {
    expect(run("VALUE(\"$1,200\")")).toBe(1200);
    expect(run("VALUE(\"12%\")")).toBeCloseTo(0.12);
    expect(run("VALUE(\" 3.5 \")")).toBe(3.5);
    expect(run("VALUE(\"abc\")")).toBeNull();
    expect(run("VALUE(\"\")")).toBeNull();
  });
  it("works with regular expressions, and a bad pattern gives an empty cell", () => {
    expect(run("REGEXMATCH(\"+92 300\", \"^\\\\+92\")")).toBe(true);
    expect(run("REGEXMATCH(\"0300\", \"^\\\\+92\")")).toBe(false);
    expect(run("REGEXEXTRACT(\"A-1042\", \"(\\\\d+)\")")).toBe("1042");
    expect(run("REGEXEXTRACT(\"A-1042\", \"[A-Z]\")")).toBe("A");
    expect(run("REGEXEXTRACT(\"abc\", \"\\\\d\")")).toBeNull();
    expect(run("REGEXREPLACE(\"(042) 12\", \"[^0-9]\", \"\")")).toBe("04212");
    expect(run("REGEXMATCH(\"x\", \"(\")")).toBeNull();
    expect(run("REGEXREPLACE(\"x\", \"[\", \"\")")).toBeNull();
  });
  it("accepts the other names people type", () => {
    expect(run("SUBSTITUTE(\"a-b\", \"-\", \"+\")")).toBe("a+b");
    expect(run("UPPERCASE(\"a\")")).toBe("A");
  });
});

describe("TEXT", () => {
  it("formats numbers", () => {
    expect(run("TEXT(1234.5, \"#,##0.00\")")).toBe("1,234.50");
    expect(run("TEXT(1234.5, \"0\")")).toBe("1235");
    expect(run("TEXT(0.256, \"0%\")")).toBe("26%");
    expect(run("TEXT(0.256, \"0.0%\")")).toBe("25.6%");
    expect(run("TEXT(5, \"000\")")).toBe("005");
    expect(run("TEXT(-1234.5, \"#,##0\")")).toBe("-1,235");
    expect(run("TEXT(3.1, \"0.##\")")).toBe("3.1");
    expect(run("TEXT(3, \"0.##\")")).toBe("3");
    expect(run("TEXT(1234.5, \"$#,##0.00\")")).toBe("$1,234.50");
  });
  it("formats dates", () => {
    expect(run("TEXT(\"2021-03-05\", \"yyyy-mm-dd\")")).toBe("2021-03-05");
    expect(run("TEXT(\"2021-03-05\", \"mmm yyyy\")")).toBe("Mar 2021");
    expect(run("TEXT(\"2021-03-05\", \"dddd, d mmmm yyyy\")")).toBe("Friday, 5 March 2021");
    expect(run("TEXT(\"2021-03-05\", \"dd/mm/yy\")")).toBe("05/03/21");
    expect(run("TEXT(\"2021-03-05 14:07:09\", \"hh:mm:ss\")")).toBe("14:07:09");
    expect(run("TEXT(\"2021-03-05 14:07:09\", \"yyyy-mm-dd hh:mm\")")).toBe("2021-03-05 14:07");
  });
  it("leaves text alone when it has no format to apply", () => {
    expect(run("TEXT(\"hello\", \"0.00\")")).toBe("hello");
    expect(run("TEXT(5, \"\")")).toBe("5");
  });
});

describe("the catalogue and the formula check", () => {
  it("lists every new function by category, with the date group", () => {
    expect(getFormulaFunction("DATEDIFF")?.category).toBe("date");
    expect(getFormulaFunction("TEXTBEFORE")?.category).toBe("text");
    expect(searchFormulaFunctions("", "date").map((f) => f.name)).toEqual(expect.arrayContaining(["YEAR", "DATEADD", "EOMONTH", "TODAY"]));
    expect(searchFormulaFunctions("month").map((f) => f.name)).toContain("MONTHNAME");
  });
  it("checks the number of arguments of the new functions and suggests the right one for a typo", () => {
    expect(validateFormula("DATEDIFF([a])", ["a"])[0].message).toMatch(/DATEDIFF needs 2 to 3 values, but has 1/);
    expect(validateFormula("DATEDIF([a], [b])", ["a", "b"])).toEqual([]);
    expect(validateFormula("MONTNAME([a])", ["a"])[0].message).toMatch(/Did you mean MONTHNAME/);
    expect(validateFormula("TEXTJOIN(\",\", TRUE, [a], [b])", ["a", "b"])).toEqual([]);
  });
});
