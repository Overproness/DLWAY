// The audit of the Transform tools that had little or no test: each defect found is pinned here, and the behaviour that was fine is kept.
import { describe, it, expect } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords, type DataFrame, type Column } from "../../lib/ml/preprocessing/types";
import { groupCount } from "../../lib/ml/preprocessing/transforms/text/regexExtract";
import { sanitizeName, wordsOf } from "../../lib/ml/preprocessing/transforms/structural/sanitizeColumnNames";

const run = (id: string, df: DataFrame, params: Record<string, unknown>) => getTransform(id)!.fitTransform(df, params as never).result.df;
const check = (id: string, params: Record<string, unknown>) => getTransform(id)!.validateParams?.(params as never) ?? null;
const col = (df: DataFrame, name: string) => df.columns.find((c) => c.name === name)!;
const values = (df: DataFrame, name: string) => col(df, name).values;
const names = (df: DataFrame) => df.columns.map((c) => c.name);
const frame = (...columns: Column[]): DataFrame => ({ columns, rowCount: columns[0]?.values.length ?? 0 });

describe("Clean names", () => {
  it("keeps an acronym together: customerID is customer_id, not customer_i_d", () => {
    expect(sanitizeName("customerID", "snake_case")).toBe("customer_id");
    expect(sanitizeName("HTTPServer", "snake_case")).toBe("http_server");
    expect(sanitizeName("ID", "snake_case")).toBe("id");
    expect(sanitizeName("TotalCharges", "snake_case")).toBe("total_charges");
    expect(sanitizeName("Total Charges ($)", "snake_case")).toBe("total_charges");
    expect(sanitizeName("tenure2Months", "snake_case")).toBe("tenure2_months");
  });

  it("camelCase starts with a small letter and joins the rest with capitals", () => {
    expect(sanitizeName("Total Charges", "camelCase")).toBe("totalCharges");
    expect(sanitizeName("customer_id", "camelCase")).toBe("customerId");
    expect(sanitizeName("customerID", "camelCase")).toBe("customerId");
    expect(sanitizeName("MONTHLY CHARGES", "camelCase")).toBe("monthlyCharges");
  });

  it("lowercase only lowercases and joins words with underscores, leaving the case boundaries alone", () => {
    expect(sanitizeName("Total Charges", "lowercase")).toBe("total_charges");
    expect(sanitizeName("TotalCharges", "lowercase")).toBe("totalcharges");
  });

  it("keeps letters of any language: an accent is not a separator", () => {
    expect(sanitizeName("Größe (cm)", "snake_case")).toBe("größe_cm");
    expect(sanitizeName("Prénom du client", "camelCase")).toBe("prénomDuClient");
    expect(wordsOf("日本語 名前", false)).toEqual(["日本語", "名前"]);
  });

  it("numbers names that would clean to the same thing, and never onto a name already given", () => {
    const df = dfFromRecords([{ "Total Charges": 1, total_charges: 2, "a_2": 3, "a b": 4, "a-b": 5 }]);
    const out = run("sanitize-column-names", df, { style: "snake_case" });
    expect(names(out)).toEqual(["total_charges", "total_charges_2", "a_2", "a_b", "a_b_2"]);
  });

  it("gives a name made only of symbols something to be", () => {
    const out = run("sanitize-column-names", dfFromRecords([{ "###": 1, "%%": 2 }]), { style: "snake_case" });
    expect(names(out)).toEqual(["col", "col_2"]);
  });
});

describe("Promote header", () => {
  const messy = () => frame({ name: "c1", type: "string", values: ["Report 2024", "note", "id", "1", "2"] }, { name: "c2", type: "string", values: [null, null, "score", "3.5", "4.5"] });

  it("uses the row as the header and removes it and the rows above it", () => {
    const result = getTransform("promote-header")!.fitTransform(messy(), { rowIndex: 2 } as never).result;
    expect(names(result.df)).toEqual(["id", "score"]);
    expect(result.df.rowCount).toBe(2);
    expect(values(result.df, "id")).toEqual([1, 2]);
    expect(result.diagnostics[0]).toContain("2 rows above it removed");
  });

  it("works out the kind of each column again from the rows left, and turns text numbers into numbers to match", () => {
    const out = run("promote-header", messy(), { rowIndex: 2 });
    expect(col(out, "score").type).toBe("float64");
    expect(values(out, "score")).toEqual([3.5, 4.5]);
    expect(values(out, "id")).toEqual([1, 2]);
    expect(col(out, "id").type).toBe("float64");
  });

  it("leaves a column of words as words, and empty cells of a number column empty", () => {
    const out = run("promote-header", frame({ name: "a", type: "string", values: ["name", "x", "y"] }, { name: "b", type: "string", values: ["n", "1", ""] }), { rowIndex: 0 });
    expect(values(out, "name")).toEqual(["x", "y"]);
    expect(values(out, "n")).toEqual([1, null]);
  });

  it("with row 0, removes just that row", () => {
    const out = run("promote-header", frame({ name: "a", type: "string", values: ["h", "x"] }), { rowIndex: 0 });
    expect(names(out)).toEqual(["h"]);
    expect(values(out, "h")).toEqual(["x"]);
  });

  it("leaves the table alone, and says so, when the row is not there (it used to report a row fewer than it held)", () => {
    const df = messy();
    const result = getTransform("promote-header")!.fitTransform(df, { rowIndex: 9 } as never).result;
    expect(result.df).toBe(df);
    expect(result.df.rowCount).toBe(5);
    expect(result.diagnostics[0]).toMatch(/There is no row 9: the table has 5 rows, numbered 0 to 4/);
  });

  it("names empty and repeated header cells", () => {
    const out = run("promote-header", frame({ name: "a", type: "string", values: ["", "x"] }, { name: "b", type: "string", values: ["", "y"] }, { name: "c", type: "string", values: ["k", "z"] }), { rowIndex: 0 });
    expect(names(out)).toEqual(["col", "col_2", "k"]);
  });

  it("refuses a row number that is not a whole number or is negative", () => {
    expect(check("promote-header", { rowIndex: -1 })).toMatch(/whole row number/);
    expect(check("promote-header", { rowIndex: 1.5 })).toMatch(/whole row number/);
    expect(check("promote-header", { rowIndex: 0 })).toBeNull();
  });
});

describe("Extract text (regex)", () => {
  const df = () => dfFromRecords([{ s: "order A-12 shipped", n: 5551234 }, { s: "no code here", n: 42 }, { s: null, n: null }, { s: "B-7 and C-9", n: 7 }]);

  it("takes a capture group from the first match in each cell, and leaves empty cells empty", () => {
    const out = run("regex-extract", df(), { column: "s", pattern: "([A-Z])-(\\d+)", flags: "", groupIndex: 2, newColumnName: "num" });
    expect(values(out, "num")).toEqual(["12", null, null, "7"]);
  });

  it("group 0 is the whole match", () => {
    const out = run("regex-extract", df(), { column: "s", pattern: "[A-Z]-\\d+", flags: "", groupIndex: 0, newColumnName: "code" });
    expect(values(out, "code")).toEqual(["A-12", null, null, "B-7"]);
  });

  it("the g flag does not turn the group number into a pick among matches", () => {
    // With g, a match is the list ["B-7", "C-9"], and group 1 would have been "C-9".
    const out = run("regex-extract", df(), { column: "s", pattern: "([A-Z])-\\d+", flags: "g", groupIndex: 1, newColumnName: "letter" });
    expect(values(out, "letter")).toEqual(["A", null, null, "B"]);
  });

  it("searches numbers as the text they show", () => {
    const out = run("regex-extract", df(), { column: "n", pattern: "^(\\d{3})", flags: "", groupIndex: 1, newColumnName: "prefix" });
    // 5551234 has three leading digits to take; 42 and 7 do not, and an empty cell has nothing to search.
    expect(values(out, "prefix")).toEqual(["555", null, null, null]);
  });

  it("an optional group that took no part is empty, not the text undefined", () => {
    const out = run("regex-extract", dfFromRecords([{ s: "ab" }, { s: "abc" }]), { column: "s", pattern: "ab(c)?", flags: "", groupIndex: 1, newColumnName: "c" });
    expect(values(out, "c")).toEqual([null, "c"]);
  });

  it("replaces a column of the new name where it stands, instead of making two of that name", () => {
    const out = run("regex-extract", df(), { column: "s", pattern: "([A-Z])-\\d+", flags: "", groupIndex: 1, newColumnName: "s" });
    expect(names(out)).toEqual(["s", "n"]);
    expect(values(out, "s")).toEqual(["A", null, null, "B"]);
  });

  it("counts the cells it looked at", () => {
    const result = getTransform("regex-extract")!.fitTransform(df(), { column: "s", pattern: "([A-Z])-\\d+", flags: "", groupIndex: 1, newColumnName: "x" } as never).result;
    expect(result.diagnostics[0]).toBe("Found a match in 2 of 3 filled cells");
  });

  it("says when the group asked for is not in the pattern", () => {
    expect(check("regex-extract", { pattern: "(a)(b)", groupIndex: 3 })).toBe("The pattern has 2 groups, so there is no group 3.");
    expect(check("regex-extract", { pattern: "abc", groupIndex: 1 })).toMatch(/no parentheses to take group 1 from/);
    expect(check("regex-extract", { pattern: "(a)", groupIndex: 1 })).toBeNull();
    expect(check("regex-extract", { pattern: "abc", groupIndex: 0 })).toBeNull();
    expect(check("regex-extract", { pattern: "(", groupIndex: 1 })).toMatch(/Invalid regex/);
    expect(check("regex-extract", { pattern: "", groupIndex: 1 })).toBe("Enter a pattern.");
  });

  it("counts groups, not escaped or non-capturing parentheses", () => {
    expect(groupCount("(a)(b)")).toBe(2);
    expect(groupCount("\\(a\\)")).toBe(0);
    expect(groupCount("(?:a)(b)")).toBe(1);
    expect(groupCount("(?<year>\\d{4})-(\\d{2})")).toBe(2);
  });
});

describe("Date parts", () => {
  const dates = (type: Column["type"], values: Column["values"]) => frame({ name: "d", type, values });

  it("reads a date as it is written, so the hour and the day do not move with the time zone", () => {
    const out = run("extract-date-parts", dates("string", ["2024-03-05 23:30:15", "2024-12-31", "03/05/2024"]), { columns: ["d"], components: ["year", "month", "day", "hour", "minute", "second"] });
    expect(values(out, "d_year")).toEqual([2024, 2024, 2024]);
    expect(values(out, "d_month")).toEqual([3, 12, 3]);
    expect(values(out, "d_day")).toEqual([5, 31, 5]);
    expect(values(out, "d_hour")).toEqual([23, 0, 0]);
    expect(values(out, "d_minute")).toEqual([30, 0, 0]);
    expect(values(out, "d_second")).toEqual([15, 0, 0]);
  });

  it("takes the weekday (0 = Sunday), quarter, weekend and the count of milliseconds", () => {
    const out = run("extract-date-parts", dates("string", ["2024-03-03", "2024-03-09", "2024-11-20"]), { columns: ["d"], components: ["weekday", "quarter", "is_weekend", "unix_ms"] });
    expect(values(out, "d_weekday")).toEqual([0, 6, 3]);
    expect(values(out, "d_quarter")).toEqual([1, 1, 4]);
    expect(values(out, "d_is_weekend")).toEqual([1, 1, 0]);
    expect(values(out, "d_unix_ms")[0]).toBe(Date.UTC(2024, 2, 3));
  });

  it("reads the milliseconds a date column from the data engine holds, as UTC", () => {
    const out = run("extract-date-parts", dates("datetime", [Date.UTC(2024, 2, 5), Date.UTC(2024, 2, 5, 18, 45), null]), { columns: ["d"], components: ["day", "hour"] });
    expect(values(out, "d_day")).toEqual([5, 5, null]);
    expect(values(out, "d_hour")).toEqual([0, 18, null]);
  });

  it("does not take a plain number in a text or number column for a date", () => {
    const out = run("extract-date-parts", dates("int64", [2024, 5]), { columns: ["d"], components: ["year"] });
    expect(values(out, "d_year")).toEqual([null, null]);
  });

  it("counts what it could not read once per column, not once per part, and not the empty cells", () => {
    const result = getTransform("extract-date-parts")!.fitTransform(dates("string", ["2024-01-02", "not a date", "", null]), { columns: ["d"], components: ["year", "month", "day"] } as never).result;
    expect(result.diagnostics[0]).toBe('Could not read 1 in "d" as dates: left empty.');
    expect(values(result.df, "d_year")).toEqual([2024, null, null, null]);
  });

  it("reads other forms a browser understands, with their own zone when they name one", () => {
    const out = run("extract-date-parts", dates("string", ["March 5, 2024", "Tue, 05 Mar 2024 23:30:00 GMT"]), { columns: ["d"], components: ["day", "hour"] });
    expect(values(out, "d_day")).toEqual([5, 5]);
    expect(values(out, "d_hour")).toEqual([0, 23]);
  });

  it("with no date columns, says so instead of quietly doing nothing", () => {
    const df = dates("string", ["2024-01-01"]);
    const result = getTransform("extract-date-parts")!.fitTransform(df, { components: ["year"] } as never).result;
    expect(result.df).toBe(df);
    expect(result.diagnostics[0]).toMatch(/No date columns to read/);
  });

  it("can remove the source column, replaces parts made by an earlier run, and needs a part to take", () => {
    const first = run("extract-date-parts", dates("string", ["2024-01-02"]), { columns: ["d"], components: ["year"], removeOriginal: false });
    const again = run("extract-date-parts", first, { columns: ["d"], components: ["year", "month"], removeOriginal: true });
    expect(names(again)).toEqual(["d_year", "d_month"]);
    expect(check("extract-date-parts", { components: [] })).toMatch(/at least one part/);
  });
});

describe("Merge columns", () => {
  const people = () => dfFromRecords([{ first: "Ann", middle: null, last: "Smith" }, { first: "Bo", middle: "J", last: "Lee" }, { first: null, middle: null, last: "Cy" }]);
  const params = { columns: ["first", "middle", "last"], separator: " ", resultColumnName: "full" };

  it("leaves empty cells out when asked, so a missing middle name does not leave two spaces", () => {
    expect(values(run("merge-columns", people(), { ...params, skipEmpty: true }), "full")).toEqual(["Ann Smith", "Bo J Lee", "Cy"]);
  });

  it("a step saved before that setting existed keeps what it always did", () => {
    expect(values(run("merge-columns", people(), params), "full")).toEqual(["Ann  Smith", "Bo J Lee", "  Cy"]);
  });

  it("can take the merged columns out, and keeps the others", () => {
    const out = run("merge-columns", dfFromRecords([{ a: "x", b: "y", keep: 1 }]), { columns: ["a", "b"], separator: "-", resultColumnName: "ab", removeOriginal: true });
    expect(names(out)).toEqual(["keep", "ab"]);
    expect(values(out, "ab")).toEqual(["x-y"]);
  });

  it("replaces a column of the result's name in place, even one that was merged and removed", () => {
    const out = run("merge-columns", dfFromRecords([{ a: "x", b: "y" }]), { columns: ["a", "b"], separator: "-", resultColumnName: "a", removeOriginal: true });
    expect(names(out)).toEqual(["a"]);
    expect(values(out, "a")).toEqual(["x-y"]);
  });

  it("says which columns it could not find", () => {
    const result = getTransform("merge-columns")!.fitTransform(people(), { ...params, columns: ["first", "nope", "last"] } as never).result;
    expect(result.diagnostics).toEqual(['Merged 2 columns into "full"', "Not found, left out: nope"]);
  });

  it("writes numbers as they are and needs two columns and a name", () => {
    expect(values(run("merge-columns", dfFromRecords([{ a: 1.5, b: 2 }]), { columns: ["a", "b"], separator: "/", resultColumnName: "x" }), "x")).toEqual(["1.5/2"]);
    expect(check("merge-columns", { columns: ["a"], resultColumnName: "x" })).toMatch(/at least two/);
    expect(check("merge-columns", { columns: ["a", "b"], resultColumnName: "  " })).toMatch(/Name the result/);
  });
});

describe("Unpivot", () => {
  const wide = () => dfFromRecords([{ id: "a", q1: 10, q2: 20 }, { id: "b", q1: 30, q2: null }]);

  it("makes one row per original row and column, keeping each row's rows together", () => {
    const every = run("melt", wide(), { idColumns: ["id"], valueColumns: [], varName: "quarter", valueName: "sales" });
    expect(every.columns.map((c) => c.name)).toEqual(["id", "quarter", "sales"]);
    expect(every.rowCount).toBe(wide().rowCount * (wide().columns.length - 1));
    expect(getTransform("melt")!.validateParams!({ idColumns: [], valueColumns: [] } as never)).toMatch(/Pick the columns/);
    expect(getTransform("melt")!.validateParams!({ idColumns: ["id"], valueColumns: [] } as never)).toBeNull();
    const out = run("melt", wide(), { idColumns: ["id"], valueColumns: ["q1", "q2"], varName: "quarter", valueName: "sales" });
    expect(names(out)).toEqual(["id", "quarter", "sales"]);
    expect(values(out, "id")).toEqual(["a", "a", "b", "b"]);
    expect(values(out, "quarter")).toEqual(["q1", "q2", "q1", "q2"]);
    expect(values(out, "sales")).toEqual([10, 20, 30, null]);
  });

  it("types the value column by what it holds: numbers stay numbers, text is text, a mix becomes text", () => {
    expect(col(run("melt", dfFromRecords([{ a: 1, b: 2 }]), { idColumns: [], valueColumns: ["a", "b"] }), "value").type).toBe("float64");
    expect(col(run("melt", dfFromRecords([{ a: "x", b: "y" }]), { idColumns: [], valueColumns: ["a", "b"] }), "value").type).toBe("string");
    expect(col(run("melt", dfFromRecords([{ a: 1, b: "y" }]), { idColumns: [], valueColumns: ["a", "b"] }), "value").type).toBe("string");
    expect(col(run("melt", frame({ name: "a", type: "boolean", values: [true] }, { name: "b", type: "boolean", values: [false] }), { idColumns: [], valueColumns: ["a", "b"] }), "value").type).toBe("boolean");
  });

  it("does not let a new column take the name of one that is kept", () => {
    const out = run("melt", dfFromRecords([{ value: 1, q1: 5, q2: 6 }]), { idColumns: ["value"], valueColumns: ["q1", "q2"], varName: "variable", valueName: "value" });
    expect(names(out)).toEqual(["value", "variable", "value 2"]);
  });

  it("a column in both lists is melted, not kept", () => {
    const result = getTransform("melt")!.fitTransform(wide(), { idColumns: ["id", "q1"], valueColumns: ["q1", "q2"], varName: "v", valueName: "n" } as never).result;
    expect(names(result.df)).toEqual(["id", "v", "n"]);
    expect(result.diagnostics.join(" ")).toContain("In both lists");
  });

  it("asks for what it needs", () => {
    expect(check("melt", { valueColumns: [] })).toBe("Pick the columns to turn into rows.");
    expect(check("melt", { valueColumns: ["a"], varName: "x", valueName: "x" })).toMatch(/different names/);
    expect(check("melt", { valueColumns: ["a"], varName: " ", valueName: "x" })).toMatch(/Name both/);
    expect(check("melt", { valueColumns: ["a"], varName: "k", valueName: "v" })).toBeNull();
  });
});

describe("Remove empty rows and columns", () => {
  const sparse = () => dfFromRecords([{ a: 1, b: null, c: "", d: 4 }, { a: null, b: null, c: null, d: null }, { a: 3, b: null, c: "", d: null }]);

  it("drops the columns and rows that are completely empty, and names the columns", () => {
    const result = getTransform("drop-empty-records")!.fitTransform(sparse(), { direction: "both", threshold: 1 } as never).result;
    expect(names(result.df)).toEqual(["a", "d"]);
    expect(result.df.rowCount).toBe(2);
    expect(result.diagnostics).toEqual(["Dropped 2 empty columns: b, c", "Dropped 1 empty row"]);
  });

  it("a lower threshold drops those that are mostly empty", () => {
    const out = run("drop-empty-records", sparse(), { direction: "columns", threshold: 0.6 });
    // d is 2 of 3 empty (0.67), a is 1 of 3.
    expect(names(out)).toEqual(["a"]);
  });

  it("rows only, and columns only", () => {
    expect(run("drop-empty-records", sparse(), { direction: "rows", threshold: 1 }).rowCount).toBe(2);
    expect(names(run("drop-empty-records", sparse(), { direction: "columns", threshold: 1 }))).toEqual(["a", "d"]);
  });

  it("refuses a threshold of 0 (which would drop everything) or above 1", () => {
    expect(check("drop-empty-records", { direction: "both", threshold: 0 })).toMatch(/above 0 and up to 1/);
    expect(check("drop-empty-records", { direction: "both", threshold: 1.5 })).toMatch(/above 0 and up to 1/);
    expect(check("drop-empty-records", { direction: "both", threshold: 0.5 })).toBeNull();
    expect(check("drop-empty-records", { direction: "both" })).toBeNull();
  });

  it("says when there was nothing to drop", () => {
    const result = getTransform("drop-empty-records")!.fitTransform(dfFromRecords([{ a: 1 }]), { direction: "both", threshold: 1 } as never).result;
    expect(result.diagnostics).toEqual(["No empty records found"]);
  });
});

describe("Fill forward and backward", () => {
  const gappy = () => dfFromRecords([{ a: null, b: "x" }, { a: 1, b: null }, { a: null, b: null }, { a: null, b: "y" }, { a: 5, b: null }]);

  it("forward carries the last value down, and leaves the ones before the first value empty", () => {
    expect(values(run("fill-forward-backward", gappy(), { direction: "forward" }), "a")).toEqual([null, 1, 1, 1, 5]);
  });

  it("backward carries the next value up, and leaves the ones after the last value empty", () => {
    expect(values(run("fill-forward-backward", gappy(), { direction: "backward" }), "b")).toEqual(["x", "y", "y", "y", null]);
  });

  it("both fills everything that has a value somewhere", () => {
    expect(values(run("fill-forward-backward", gappy(), { direction: "both" }), "a")).toEqual([1, 1, 1, 1, 5]);
    expect(values(run("fill-forward-backward", gappy(), { direction: "both" }), "b")).toEqual(["x", "x", "x", "y", "y"]);
  });

  it("limits how many empty cells in a row one value fills", () => {
    expect(values(run("fill-forward-backward", gappy(), { direction: "forward", limit: 1 }), "a")).toEqual([null, 1, 1, null, 5]);
    expect(values(run("fill-forward-backward", gappy(), { direction: "forward", limit: 0 }), "a")).toEqual([null, 1, 1, 1, 5]);
  });

  it("touches only the chosen columns, and counts what it filled", () => {
    const result = getTransform("fill-forward-backward")!.fitTransform(gappy(), { direction: "forward", columns: ["a"] } as never).result;
    expect(values(result.df, "b")).toEqual(["x", null, null, "y", null]);
    expect(result.diagnostics[0]).toBe("Filled 2 values via forward fill");
  });
});
