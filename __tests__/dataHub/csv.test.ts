import { describe, it, expect } from "vitest";
import { tokenizeDelimited, parseCSV, parseTSV, parseDelimited, parseDelimitedRows } from "../../lib/dataHub/parse/csv";

describe("tokenizeDelimited", () => {
  it("splits plain comma-separated rows", () => {
    expect(tokenizeDelimited("a,b,c\n1,2,3", ",")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
  });

  it("handles quoted fields containing the delimiter", () => {
    expect(tokenizeDelimited('a,"b,c",d', ",")).toEqual([["a", "b,c", "d"]]);
  });

  it('handles "" as an escaped quote inside a quoted field', () => {
    expect(tokenizeDelimited('a,"say ""hi""",c', ",")).toEqual([
      ["a", 'say "hi"', "c"],
    ]);
  });

  it("handles quoted fields containing embedded newlines", () => {
    const text = 'id,note\n1,"line one\nline two"\n2,plain';
    expect(tokenizeDelimited(text, ",")).toEqual([
      ["id", "note"],
      ["1", "line one\nline two"],
      ["2", "plain"],
    ]);
  });

  it("normalizes CRLF line endings", () => {
    expect(tokenizeDelimited("a,b\r\n1,2\r\n", ",")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("drops a trailing blank line", () => {
    expect(tokenizeDelimited("a,b\n1,2\n", ",")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});

describe("parseCSV", () => {
  it("coerces numeric cells but keeps empty cells as empty strings", () => {
    const { headers, rows } = parseCSV("a,b,c\n1,,3.5\n");
    expect(headers).toEqual(["a", "b", "c"]);
    expect(rows).toEqual([[1, "", 3.5]]);
  });

  it("keeps codes that only look like numbers as the text they were written as", () => {
    const { rows } = parseCSV("zip,phone,hex,id\n00123,+923001234567,0x1F,007\n01234,+14155550123,0b101,0\n");
    expect(rows).toEqual([
      ["00123", "+923001234567", "0x1F", "007"],
      ["01234", "+14155550123", "0b101", 0],
    ]);
  });

  it("still reads ordinary numbers: signs, decimals, exponents, a lone zero", () => {
    const { rows } = parseCSV("a,b,c,d,e,f\n-5,0.5,.25,1e3,-2.5E-2,0\n");
    expect(rows).toEqual([[-5, 0.5, 0.25, 1000, -0.025, 0]]);
  });

  it("leaves a number too long to hold exactly, and words Number() would accept, as text", () => {
    const { rows } = parseCSV("a,b,c,d\n12345678901234567890,Infinity,1_000,1e999\n");
    expect(rows).toEqual([["12345678901234567890", "Infinity", "1_000", "1e999"]]);
  });

  it("keeps non-numeric strings as strings", () => {
    const { rows } = parseCSV("name,age\nAlice,30\nBob,twenty\n");
    expect(rows).toEqual([
      ["Alice", 30],
      ["Bob", "twenty"],
    ]);
  });

  it("preserves a quoted field with an embedded newline as one row", () => {
    const { headers, rows } = parseCSV('id,note\n1,"multi\nline"\n2,ok\n');
    expect(headers).toEqual(["id", "note"]);
    expect(rows).toEqual([
      [1, "multi\nline"],
      [2, "ok"],
    ]);
  });
});

describe("parseTSV", () => {
  it("splits on tabs and coerces numerics", () => {
    const { headers, rows } = parseTSV("a\tb\n1\t2.5\n");
    expect(headers).toEqual(["a", "b"]);
    expect(rows).toEqual([[1, 2.5]]);
  });
});

describe("tokenizeDelimited quoteChar override", () => {
  it("a single-quote quoteChar treats ' as the quote character instead of \"", () => {
    expect(tokenizeDelimited("a,'b,c',d", ",", "'")).toEqual([["a", "b,c", "d"]]);
  });

  it("with a single-quote quoteChar, a literal \" is just plain content", () => {
    expect(tokenizeDelimited('a,"b",c', ",", "'")).toEqual([["a", '"b"', "c"]]);
  });

  it("quoteChar: null disables quote-handling entirely, a literal \" is plain content", () => {
    expect(tokenizeDelimited('a,"b,c",d', ",", null)).toEqual([["a", '"b', 'c"', "d"]]);
  });

  it("omitting quoteChar preserves the exact original default (\")", () => {
    expect(tokenizeDelimited('a,"b,c",d', ",")).toEqual(tokenizeDelimited('a,"b,c",d', ",", '"'));
  });
});

describe("parseDelimited real overrides (the Add Data wizard's parse-options -> real ingest wiring)", () => {
  it("hasHeaderRow: false treats every row as data, with synthesized column_N headers", () => {
    const { headers, rows } = parseDelimited("1,2\n3,4\n", ",", { hasHeaderRow: false });
    expect(headers).toEqual(["column_1", "column_2"]);
    expect(rows).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it("inferTypes: false keeps every cell as its raw trimmed string, never coerced to a number", () => {
    const { rows } = parseDelimited("a,b\n1,2.5\n", ",", { inferTypes: false });
    expect(rows).toEqual([["1", "2.5"]]);
  });

  it("hasHeaderRow and inferTypes both false compose correctly together", () => {
    const { headers, rows } = parseDelimited("1,2\n3,4\n", ",", { hasHeaderRow: false, inferTypes: false });
    expect(headers).toEqual(["column_1", "column_2"]);
    expect(rows).toEqual([
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("omitting options entirely preserves the exact original default behavior", () => {
    expect(parseDelimited("a,b\n1,2\n")).toEqual(parseDelimited("a,b\n1,2\n", ",", { hasHeaderRow: true, inferTypes: true }));
  });

  it("parseCSV/parseTSV forward their own optional overrides identically to parseDelimited", () => {
    expect(parseCSV("1,2\n", { hasHeaderRow: false }).headers).toEqual(["column_1", "column_2"]);
    expect(parseTSV("1\t2\n", { hasHeaderRow: false }).headers).toEqual(["column_1", "column_2"]);
  });

  it("a real quoteChar override reaches parseDelimited, not just tokenizeDelimited directly", () => {
    const { rows } = parseDelimited("a,b\n1,'x,y'\n", ",", { quoteChar: "'" });
    expect(rows).toEqual([[1, "x,y"]]);
  });

  it("quoteChar: null reaches parseDelimited too, a literal \" stays in the cell", () => {
    const { rows } = parseDelimited('a\n"x"\n', ",", { quoteChar: null });
    expect(rows).toEqual([['"x"']]);
  });
});

describe("parseDelimitedRows", () => {
  it("treats every row as data (no header extraction) for cursor row-windows", () => {
    expect(parseDelimitedRows("1,2\n3,4\n", ",")).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });
});
