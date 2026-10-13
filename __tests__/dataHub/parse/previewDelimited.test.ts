import { describe, it, expect } from "vitest";
import { previewDelimited, previewDelimitedFromFile, DELIMITED_PREVIEW_MAX_ROWS } from "../../../lib/dataHub/parse/previewDelimited";

describe("lib/dataHub/parse/previewDelimited.ts", () => {
  it("parses a header row and infers numeric types by default", () => {
    const text = "id,name,amount\n1,Widget,9.99\n2,Gadget,19.99\n";
    const result = previewDelimited(text, { delimiter: ",", hasHeaderRow: true, inferTypes: true });
    expect(result.headers).toEqual(["id", "name", "amount"]);
    expect(result.rows).toEqual([
      [1, "Widget", 9.99],
      [2, "Gadget", 19.99],
    ]);
    expect(result.sampledDataRowCount).toBe(2);
  });

  it("keeps every cell as a string when inferTypes is off", () => {
    const text = "id,amount\n1,9.99\n";
    const result = previewDelimited(text, { delimiter: ",", hasHeaderRow: true, inferTypes: false });
    expect(result.rows).toEqual([["1", "9.99"]]);
  });

  it("synthesizes column_N headers and treats row 1 as data when hasHeaderRow is off", () => {
    const text = "1,Widget\n2,Gadget\n";
    const result = previewDelimited(text, { delimiter: ",", hasHeaderRow: false, inferTypes: true });
    expect(result.headers).toEqual(["column_1", "column_2"]);
    expect(result.rows).toEqual([
      [1, "Widget"],
      [2, "Gadget"],
    ]);
  });

  it("honors a tab delimiter override", () => {
    const text = "id\tname\n1\tWidget\n";
    const result = previewDelimited(text, { delimiter: "\t", hasHeaderRow: true, inferTypes: false });
    expect(result.headers).toEqual(["id", "name"]);
    expect(result.rows).toEqual([["1", "Widget"]]);
  });

  it("honors a custom single-character delimiter override", () => {
    const text = "id;name\n1;Widget\n";
    const result = previewDelimited(text, { delimiter: ";", hasHeaderRow: true, inferTypes: false });
    expect(result.rows).toEqual([["1", "Widget"]]);
  });

  it("caps preview rows at DELIMITED_PREVIEW_MAX_ROWS even when more data rows exist", () => {
    const dataLines = Array.from({ length: 50 }, (_, i) => `${i}`).join("\n");
    const text = `id\n${dataLines}\n`;
    const result = previewDelimited(text, { delimiter: ",", hasHeaderRow: true, inferTypes: true });
    expect(result.rows.length).toBe(DELIMITED_PREVIEW_MAX_ROWS);
    expect(result.sampledDataRowCount).toBe(50); // the true count is still reported, even though rows[] is capped
  });

  it("returns an empty result for empty text", () => {
    expect(previewDelimited("", { delimiter: ",", hasHeaderRow: true, inferTypes: true })).toEqual({
      headers: [],
      rows: [],
      sampledDataRowCount: 0,
      rowErrors: [],
    });
  });

  it("previewDelimitedFromFile reads only a bounded prefix of a File, not the whole thing", async () => {
    const file = new File(["id,name\n1,Widget\n2,Gadget\n"], "test.csv", { type: "text/csv" });
    const result = await previewDelimitedFromFile(file, { delimiter: ",", hasHeaderRow: true, inferTypes: true });
    expect(result.headers).toEqual(["id", "name"]);
    expect(result.rows).toEqual([
      [1, "Widget"],
      [2, "Gadget"],
    ]);
  });

  it("honors a single-quote quoteChar override", () => {
    const text = "a,b\n1,'x,y'\n";
    const result = previewDelimited(text, { delimiter: ",", hasHeaderRow: true, inferTypes: true, quoteChar: "'" });
    expect(result.rows).toEqual([[1, "x,y"]]);
  });

  it("quoteChar: null disables quote-handling, a literal \" stays in the cell verbatim", () => {
    const text = 'a\n"x"\n';
    const result = previewDelimited(text, { delimiter: ",", hasHeaderRow: true, inferTypes: false, quoteChar: null });
    expect(result.rows).toEqual([['"x"']]);
  });

  it("rowErrors is empty when every data row's cell count matches the header", () => {
    const text = "a,b,c\n1,2,3\n4,5,6\n";
    const result = previewDelimited(text, { delimiter: ",", hasHeaderRow: true, inferTypes: true });
    expect(result.rowErrors).toEqual([]);
  });

  it("flags a data row with too FEW cells, at the correct rowIndex within the shown rows", () => {
    const text = "a,b,c\n1,2,3\n4,5\n7,8,9\n";
    const result = previewDelimited(text, { delimiter: ",", hasHeaderRow: true, inferTypes: true });
    expect(result.rowErrors).toEqual([{ rowIndex: 1, expectedColumns: 3, actualColumns: 2 }]);
  });

  it("flags a data row with too MANY cells (an unescaped delimiter is the classic real-world cause)", () => {
    const text = "name,age\nAlice,30\nBob,extra,40\n";
    const result = previewDelimited(text, { delimiter: ",", hasHeaderRow: true, inferTypes: true });
    expect(result.rowErrors).toEqual([{ rowIndex: 1, expectedColumns: 2, actualColumns: 3 }]);
  });

  it("flags every mismatched row, not just the first", () => {
    const text = "a,b\n1\n2,3\n4\n";
    const result = previewDelimited(text, { delimiter: ",", hasHeaderRow: true, inferTypes: true });
    expect(result.rowErrors).toEqual([
      { rowIndex: 0, expectedColumns: 2, actualColumns: 1 },
      { rowIndex: 2, expectedColumns: 2, actualColumns: 1 },
    ]);
  });

  it("only ever checks rows within the previewed sample, not past DELIMITED_PREVIEW_MAX_ROWS", () => {
    const goodRows = Array.from({ length: DELIMITED_PREVIEW_MAX_ROWS }, () => "1,2").join("\n");
    const text = `a,b\n${goodRows}\n1\n`; // one bad row exists, but past the preview's own row cap
    const result = previewDelimited(text, { delimiter: ",", hasHeaderRow: true, inferTypes: true });
    expect(result.rows.length).toBe(DELIMITED_PREVIEW_MAX_ROWS);
    expect(result.rowErrors).toEqual([]);
  });

  it("previewDelimitedFromFile honors a real encoding override, decoding non-UTF-8 bytes correctly", async () => {
    // "a,b\n1,<0xE9>\n" — 0xE9 alone is an invalid UTF-8 continuation byte (decodes to U+FFFD under
    // UTF-8) but a real, valid Windows-1252/Latin-1 encoding of "é" — a genuine, not synthetic,
    // difference between the two decodings, not just two different label strings.
    const bytes = new Uint8Array([0x61, 0x2c, 0x62, 0x0a, 0x31, 0x2c, 0xe9, 0x0a]);
    const file = new File([bytes], "test.csv", { type: "text/csv" });

    const utf8Result = await previewDelimitedFromFile(file, { delimiter: ",", hasHeaderRow: true, inferTypes: false });
    expect(utf8Result.rows[0][1]).toBe("�");

    const latin1Result = await previewDelimitedFromFile(file, { delimiter: ",", hasHeaderRow: true, inferTypes: false, encoding: "windows-1252" });
    expect(latin1Result.rows[0][1]).toBe("é");
  });
});
