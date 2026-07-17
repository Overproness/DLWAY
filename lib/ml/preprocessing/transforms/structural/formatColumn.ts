import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";
import type { ColumnFormatKind, ColumnFormatSpec } from "../../columnFormat";

interface Params {
  column: string;
  formatKind: ColumnFormatKind;
  currencySymbol: string;
  decimalPlaces: number;
  thousandsSeparator: boolean;
  percentageAlreadyScaled: boolean;
  dateFormat: string;
  timeFormat: string;
}
type State = object;

// PowerBI/Excel-style column formatting (currency, %, date, time, thousands separators, etc.) —
// display-only, does NOT rewrite the column's values. See columnFormat.ts for why: mutating
// values into formatted strings would silently break every downstream numeric transform
// (aggregate, scale, outlier detection, ...) that expects a real number. The spec is stashed in
// DataFrame.metadata.columnFormats instead, and DataPreview.tsx reads it at render time.
const formatColumn: Transform<Params, State> = {
  id: "format-column",
  name: "Format Column",
  category: "structural",
  priority: 5,
  description: "Apply a display format (currency, percentage, date, time, number) to a column without changing its underlying values.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      column: { type: "columns", label: "Column", required: true, columnRole: "input", minColumns: 1, maxColumns: 1 },
      formatKind: {
        type: "select", label: "Format", default: "number",
        enum: ["number", "currency", "percentage", "date", "time", "datetime", "text"],
      },
      currencySymbol: { type: "string", label: "Currency symbol", default: "$" },
      decimalPlaces: { type: "number", label: "Decimal places", minimum: 0, maximum: 10, default: 2 },
      thousandsSeparator: { type: "boolean", label: "Thousands separator", default: true },
      percentageAlreadyScaled: { type: "boolean", label: "Value is already ×100 (e.g. 42, not 0.42)", default: false },
      // Free text (not a fixed enum) so any custom pattern is usable, not just the presets —
      // built from YYYY/MMM/MM/DD/D (date) and HH/hh/mm/ss/A (time) tokens, see columnFormat.ts.
      dateFormat: { type: "string", label: "Date format", default: "MM/DD/YYYY" },
      timeFormat: { type: "string", label: "Time format", default: "HH:mm" },
    },
    required: ["column", "formatKind"],
  },

  validateParams(params: Params): string | null {
    if (!params.column) return "Pick a column.";
    return null;
  },

  fit(): State {
    return {};
  },

  transform(df: DataFrame, params: Params): TransformResult {
    const spec: ColumnFormatSpec = {
      kind: params.formatKind,
      currencySymbol: params.currencySymbol,
      decimalPlaces: params.decimalPlaces,
      thousandsSeparator: params.thousandsSeparator,
      percentageAlreadyScaled: params.percentageAlreadyScaled,
      dateFormat: params.dateFormat,
      timeFormat: params.timeFormat,
    };
    const prevFormats = (df.metadata?.columnFormats as Record<string, ColumnFormatSpec> | undefined) ?? {};
    return {
      df: { ...df, metadata: { ...df.metadata, columnFormats: { ...prevFormats, [params.column]: spec } } },
      diagnostics: [`Applied "${params.formatKind}" format to "${params.column}" (display only — values unchanged)`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },

  describeFit() {
    return "Display-only — re-applies its format spec every run";
  },
};

registerTransform(formatColumn);
export { formatColumn };
