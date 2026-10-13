import { describe, it, expect } from "vitest";
import { fieldFormatToSpec, specToFieldFormat, FIELD_FORMAT_KINDS } from "../../lib/dataHub/erd/fieldFormat";
import { arraySource } from "../../components/studio/grid/adapters/arraySource";
import { formatCellValue } from "../../lib/ml/preprocessing/columnFormat";
import { withColumnFormats } from "../../lib/dataHub/transform/columnFormats";
import { dataFrameSource } from "../../components/studio/grid/adapters/dataFrameSource";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

describe("the data model's field formats are column formats", () => {
  it("every kind the data model has becomes the format a column keeps, and comes back as itself", () => {
    for (const kind of FIELD_FORMAT_KINDS) {
      const spec = fieldFormatToSpec(kind);
      expect(specToFieldFormat(spec ?? undefined)).toBe(kind);
    }
    expect(fieldFormatToSpec("none")).toBeNull();
  });

  it("a currency is dollars with two decimals and a separator; a percent is already a percentage", () => {
    expect(formatCellValue(1234.5, fieldFormatToSpec("currency")!)).toBe("$1,234.50");
    expect(formatCellValue(12.34, fieldFormatToSpec("percent")!)).toBe("12.3%");
    expect(formatCellValue(1234.567, fieldFormatToSpec("number")!)).toBe("1,234.57");
  });

  it("reads a kind the data model has no name for as none, so picking nothing leaves such a format alone", () => {
    expect(specToFieldFormat({ kind: "scientific" })).toBe("none");
    expect(specToFieldFormat({ kind: "boolean" })).toBe("none");
    expect(specToFieldFormat({ kind: "datetime" })).toBe("date");
  });
});

describe("a preview shows the formats saved with the dataset version", () => {
  it("a file preview draws them from the column names", () => {
    const source = arraySource("t", ["price", "share", "name"], [[1234.5, 0.42, "a"], [10, 0.1, "b"]], { price: { kind: "currency", currencySymbol: "$", decimalPlaces: 2, thousandsSeparator: true }, share: { kind: "percentage", percentageStored: "auto" } });
    expect(source.columns[0].format).toMatchObject({ kind: "currency" });
    // "decide from the data": 0.42 and 0.1 are fractions, so the column is a fraction.
    expect(source.columns[1].format).toMatchObject({ kind: "percentage", percentageAlreadyScaled: false });
    expect(source.columns[2].format).toBeUndefined();
    expect(arraySource("t", ["a"], [[1]]).columns[0].format).toBeUndefined();
  });

  it("a table in memory gets them from the version too", () => {
    const df = withColumnFormats(dfFromRecords([{ price: 5, other: 1 }]), { price: { kind: "currency", currencySymbol: "€", decimalPlaces: 2 }, gone: { kind: "number" } });
    const source = dataFrameSource("p", df);
    expect(source.columns.find((c) => c.key === "price")?.format).toMatchObject({ kind: "currency", currencySymbol: "€" });
    expect(source.columns.find((c) => c.key === "other")?.format).toBeUndefined();
  });
});
