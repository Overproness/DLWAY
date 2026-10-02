import { describe, it, expect } from "vitest";
import { sniffFormat, sniffTextContent } from "../../lib/dataHub/formats/sniff";
import { allFormats, getFormat } from "../../lib/dataHub/formats/registry";
import type { FormatDescriptor } from "../../lib/dataHub/formats/types";

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe("sniffTextContent", () => {
  it("detects JSON from a leading brace", () => {
    expect(sniffTextContent(bytes('  {"a": 1}'))).toBe("json");
  });

  it("detects JSON from a leading bracket", () => {
    expect(sniffTextContent(bytes("[1,2,3]"))).toBe("json");
  });

  it("detects CSV from consistent comma counts across lines", () => {
    expect(sniffTextContent(bytes("a,b,c\n1,2,3\n4,5,6\n7,8,9\n"))).toBe("csv");
  });

  it("detects TSV from consistent tab counts across lines", () => {
    expect(sniffTextContent(bytes("a\tb\n1\t2\n3\t4\n"))).toBe("tsv");
  });

  it("returns null for plain prose", () => {
    expect(sniffTextContent(bytes("Just a normal sentence.\nAnother line here.\n"))).toBeNull();
  });
});

describe("sniffFormat", () => {
  it("registers the Phase 1 formats", () => {
    const ids = allFormats().map((f) => f.id);
    expect(ids).toEqual(
      expect.arrayContaining(["csv", "tsv", "json", "txt", "binary"]),
    );
  });

  it("matches by extension when content is ambiguous", () => {
    const result = sniffFormat({
      name: "data.csv",
      size: 20,
      head: bytes("a,b,c\n1,2,3\n"),
    });
    expect(result.formatId).toBe("csv");
    expect(result.matchedBy).toBe("extension");
  });

  it("detects a .csv file renamed to .txt via content sniffing, with a mismatch warning", () => {
    const result = sniffFormat({
      name: "renamed.txt",
      size: 30,
      head: bytes("a,b,c\n1,2,3\n4,5,6\n7,8,9\n"),
    });
    expect(result.formatId).toBe("csv");
    expect(result.matchedBy).toBe("content");
    expect(result.mismatchWarning).toMatch(/\.txt/);
    expect(result.mismatchWarning).toMatch(/CSV/);
  });

  it("does not override a confident extension match with a weaker content guess", () => {
    // A .json file whose content happens to look tabular should still resolve as json,
    // because json is not a weakMatch format.
    const result = sniffFormat({
      name: "data.json",
      size: 10,
      head: bytes('{"a":1}'),
    });
    expect(result.formatId).toBe("json");
    expect(result.matchedBy).toBe("extension");
  });

  it("falls back to binary for a totally unknown extension with non-text content", () => {
    const result = sniffFormat({
      name: "mystery.xyz123",
      size: 4,
      head: new Uint8Array([0x00, 0x01, 0x02, 0x03]),
    });
    expect(result.formatId).toBe("binary");
    expect(result.matchedBy).toBe("default");
  });

  it("prefers a magic-byte match over extension, with a mismatch warning", () => {
    const fakeMagicFormat: FormatDescriptor = {
      id: "fake-magic",
      label: "Fake Magic Format",
      category: "unsupported",
      datasetKind: "tabular",
      extensions: [".fm"],
      mimeTypes: [],
      magic: [{ offset: 0, bytes: [0xde, 0xad, 0xbe, 0xef] }],
      sizeStrategy: "inline",
      parserLocation: "worker",
      capabilities: { preview: false, fullParse: false, streaming: false },
    };
    const csvDescriptor = getFormat("csv")!;
    const result = sniffFormat(
      {
        name: "data.csv",
        size: 4,
        head: new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
      },
      [fakeMagicFormat, csvDescriptor],
    );
    expect(result.formatId).toBe("fake-magic");
    expect(result.matchedBy).toBe("magic");
    expect(result.mismatchWarning).toMatch(/\.csv/);
  });

  it("matches a footer (negative-offset) magic matcher using tail bytes", () => {
    const footerFormat: FormatDescriptor = {
      id: "fake-footer",
      label: "Fake Footer Format",
      category: "unsupported",
      datasetKind: "tabular",
      extensions: [],
      mimeTypes: [],
      magic: [{ offset: -4, bytes: [0x50, 0x41, 0x52, 0x31] }], // "PAR1"
      sizeStrategy: "block-cursor",
      parserLocation: "worker",
      capabilities: { preview: false, fullParse: false, streaming: false },
    };
    const result = sniffFormat(
      {
        name: "data.bin",
        size: 100,
        head: bytes("PAR1-somecontent"),
        tail: bytes("...trailerPAR1"),
      },
      [footerFormat],
    );
    expect(result.formatId).toBe("fake-footer");
    expect(result.matchedBy).toBe("magic");
  });
});
