import { describe, it, expect, vi } from "vitest";
import "../../../lib/ml/preprocessing/transforms"; // populates the transform registry
import { deriveColumnFormats, resolveAutoPercentages, withColumnFormats } from "../../../lib/dataHub/transform/columnFormats";
import { formatColumn, formatSpecFromParams } from "../../../lib/ml/preprocessing/transforms/structural/formatColumn";
import { foldStep } from "../../../lib/dataHub/transform/compileSql";
import { dataFrameSource } from "../../../components/studio/grid/adapters/dataFrameSource";
import { formatCellValue, type ColumnFormatSpec } from "../../../lib/ml/preprocessing/columnFormat";
import type { DataFrame, PipelineStep } from "../../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";

const step = (transformId: string, params: Record<string, unknown>, enabled = true): PipelineStep => ({ id: `${transformId}-${Math.random()}`, transformId, params, enabled });

describe("formatSpecFromParams", () => {
  it("builds only the settings that belong to the chosen kind", () => {
    expect(formatSpecFromParams({ formatKind: "currency", currencySymbol: "€", decimalPlaces: 0, thousandsSeparator: false, dateFormat: "YYYY", prefix: "~" })).toEqual({
      kind: "currency",
      currencySymbol: "€",
      decimalPlaces: 0,
      thousandsSeparator: false,
      prefix: "~",
    });
    expect(formatSpecFromParams({ formatKind: "date", dateFormat: "YYYY-MM-DD", currencySymbol: "$" })).toEqual({ kind: "date", dateFormat: "YYYY-MM-DD" });
  });

  it("'Plain' is no format at all", () => {
    expect(formatSpecFromParams({ formatKind: "text" })).toBeNull();
  });

  it("reads a recipe saved before 'stored as' existed: an explicit already-×100 is kept, anything else is decided from the data", () => {
    expect(formatSpecFromParams({ formatKind: "percentage", percentageAlreadyScaled: true })).toMatchObject({ percentageStored: "percent", percentageAlreadyScaled: true });
    expect(formatSpecFromParams({ formatKind: "percentage", percentageAlreadyScaled: false })).toMatchObject({ percentageStored: "auto" });
    expect(formatSpecFromParams({ formatKind: "percentage" })).toMatchObject({ percentageStored: "auto" });
  });

  it("makes true/false labels in the order true, false", () => {
    expect(formatSpecFromParams({ formatKind: "boolean", trueLabel: "Churned", falseLabel: "Stayed" })).toEqual({ kind: "boolean", booleanLabels: ["Churned", "Stayed"] });
  });
});

describe("the Format transform", () => {
  const df = (values: (number | null)[]): DataFrame => ({ rowCount: values.length, columns: [{ name: "rate", type: "float64", values }] });

  it("decides a percentage from the column, so a column of 26.5 shows 26.5%, not 2650%", () => {
    const { result } = formatColumn.fitTransform(df([26.5, 3, null]), { column: "rate", formatKind: "percentage" } as never);
    const spec = (result.df.metadata?.columnFormats as Record<string, ColumnFormatSpec>).rate;
    expect(formatCellValue(26.5, spec)).toBe("26.5%");
    expect(result.diagnostics.join(" ")).toContain("read as percentages, like 26.5");
  });

  it("reads a column of fractions as fractions", () => {
    const { result } = formatColumn.fitTransform(df([0.265, 0.03]), { column: "rate", formatKind: "percentage" } as never);
    const spec = (result.df.metadata?.columnFormats as Record<string, ColumnFormatSpec>).rate;
    expect(formatCellValue(0.265, spec)).toBe("26.5%");
  });

  it("never changes a value", () => {
    const input = df([26.5, 3]);
    const { result } = formatColumn.fitTransform(input, { column: "rate", formatKind: "percentage" } as never);
    expect(result.df.columns[0].values).toEqual([26.5, 3]);
  });

  it("removes a format when set back to Plain, and says so when the column is missing", () => {
    const withFormat = formatColumn.fitTransform(df([1]), { column: "rate", formatKind: "currency" } as never).result.df;
    const plain = formatColumn.fitTransform(withFormat, { column: "rate", formatKind: "text" } as never).result.df;
    expect(plain.metadata?.columnFormats).toEqual({});
    const missing = formatColumn.fitTransform(df([1]), { column: "nope", formatKind: "currency" } as never).result;
    expect(missing.diagnostics[0]).toContain('"nope" not found');
  });

  it("shows the currency settings only for currency, and percentage settings only for percentage", () => {
    const props = formatColumn.paramsSchema.properties;
    expect(props.currencySymbol.visibleWhen).toEqual({ field: "formatKind", in: ["currency"] });
    expect(props.percentageStored.visibleWhen).toEqual({ field: "formatKind", in: ["percentage"] });
    expect(props.dateFormat.visibleWhen?.in).toEqual(["date", "datetime"]);
    expect(props.currencySymbol.suggestions?.map((s) => s.value)).toEqual(expect.arrayContaining(["$", "€", "£", "₹", "₨"]));
  });
});

describe("folding Format into SQL", () => {
  it("passes every row through untouched, so a format no longer forces the slow path", () => {
    const folded = foldStep("SELECT * FROM t", step("format-column", { column: "a", formatKind: "currency" }));
    expect(folded).toEqual({ sql: "SELECT * FROM (SELECT * FROM t)" });
  });
});

describe("deriveColumnFormats", () => {
  const cols = ["price", "rate", "name"];

  it("collects the formats of the Format steps, in order, the last one on a column winning", () => {
    const out = deriveColumnFormats([step("format-column", { column: "price", formatKind: "currency" }), step("format-column", { column: "price", formatKind: "number", decimalPlaces: 1 })], cols);
    expect(out.price).toMatchObject({ kind: "number", decimalPlaces: 1 });
  });

  it("starts from the formats the base version already had", () => {
    const base = { price: { kind: "currency" as const, currencySymbol: "€" } };
    const out = deriveColumnFormats([step("format-column", { column: "rate", formatKind: "percentage" })], cols, base);
    expect(out.price).toEqual(base.price);
    expect(out.rate.kind).toBe("percentage");
  });

  it("follows a column through a rename and drops it with its column", () => {
    const base = { price: { kind: "currency" as const }, rate: { kind: "percentage" as const } };
    const renamed = deriveColumnFormats([step("rename-column", { renames: [{ oldName: "price", newName: "cost" }] })], ["cost", "rate"], base);
    expect(Object.keys(renamed).sort()).toEqual(["cost", "rate"]);
    const removed = deriveColumnFormats([step("column-select", { action: "remove", columns: ["rate"] })], ["price"], base);
    expect(Object.keys(removed)).toEqual(["price"]);
    const kept = deriveColumnFormats([step("column-select", { action: "keep", columns: ["rate"] })], ["rate"], base);
    expect(Object.keys(kept)).toEqual(["rate"]);
  });

  it("ignores disabled steps, and a format on a column that isn't in the result", () => {
    const out = deriveColumnFormats([step("format-column", { column: "price", formatKind: "currency" }, false), step("format-column", { column: "gone", formatKind: "currency" })], cols);
    expect(out).toEqual({});
  });

  it("removes a format when a step sets the column back to Plain", () => {
    const out = deriveColumnFormats([step("format-column", { column: "price", formatKind: "currency" }), step("format-column", { column: "price", formatKind: "text" })], cols);
    expect(out).toEqual({});
  });
});

describe("withColumnFormats", () => {
  const df: DataFrame = { rowCount: 1, columns: [{ name: "a", type: "float64", values: [1] }] };

  it("returns the same table when there is nothing to add, so memoized callers keep their identity", () => {
    expect(withColumnFormats(df, undefined)).toBe(df);
    expect(withColumnFormats(df, {})).toBe(df);
    expect(withColumnFormats(df, { other: { kind: "currency" } })).toBe(df);
  });

  it("adds formats for columns that exist, and lets a Format step that already ran win", () => {
    const out = withColumnFormats({ ...df, metadata: { columnFormats: { a: { kind: "percentage" } } } }, { a: { kind: "currency" } });
    expect((out.metadata?.columnFormats as Record<string, ColumnFormatSpec>).a.kind).toBe("percentage");
    expect((withColumnFormats(df, { a: { kind: "currency" } }).metadata?.columnFormats as Record<string, ColumnFormatSpec>).a.kind).toBe("currency");
  });
});

describe("resolveAutoPercentages", () => {
  const engineReturning = (largest: number | null): EngineHandle =>
    ({ query: vi.fn(async () => ({ columns: [], rowCount: 1, rows: [[largest]] })) }) as unknown as EngineHandle;

  it("asks the finished file for each open percentage and decides from its largest value", async () => {
    const out = await resolveAutoPercentages(engineReturning(74), "read_parquet('x')", { rate: { kind: "percentage", percentageStored: "auto" }, price: { kind: "currency" } });
    expect(out.rate).toMatchObject({ percentageAlreadyScaled: true });
    expect(out.price).toEqual({ kind: "currency" });
    const fractions = await resolveAutoPercentages(engineReturning(0.9), "read_parquet('x')", { rate: { kind: "percentage", percentageStored: "auto" } });
    expect(fractions.rate).toMatchObject({ percentageAlreadyScaled: false });
  });

  it("asks nothing when no percentage is open, and leaves 'auto' in place when the question fails", async () => {
    const quiet = engineReturning(1);
    await resolveAutoPercentages(quiet, "t", { rate: { kind: "percentage", percentageStored: "percent" } });
    expect(quiet.query).not.toHaveBeenCalled();
    const failing = { query: vi.fn(async () => { throw new Error("boom"); }) } as unknown as EngineHandle;
    const out = await resolveAutoPercentages(failing, "t", { rate: { kind: "percentage", percentageStored: "auto" } });
    expect(out.rate.percentageStored).toBe("auto");
  });
});

describe("the grid source", () => {
  it("gives each formatted column its format, decided on that column's rows", () => {
    const df: DataFrame = {
      rowCount: 2,
      columns: [
        { name: "rate", type: "float64", values: [26.5, 3] },
        { name: "id", type: "int64", values: [1, 2] },
      ],
      metadata: { columnFormats: { rate: { kind: "percentage", percentageStored: "auto" } } },
    };
    const source = dataFrameSource("t", df);
    const rate = source.columns.find((c) => c.key === "rate")!;
    expect(rate.format).toBeDefined();
    expect(formatCellValue(26.5, rate.format!)).toBe("26.5%");
    expect(source.columns.find((c) => c.key === "id")!.format).toBeUndefined();
  });
});
