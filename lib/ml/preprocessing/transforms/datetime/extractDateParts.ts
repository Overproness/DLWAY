import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

type DateComponent = "year" | "month" | "day" | "hour" | "minute" | "second" | "weekday" | "quarter" | "unix_ms" | "is_weekend";

interface Params {
  columns?: string[];
  components: DateComponent[];
  removeOriginal: boolean;
}
interface State { columns: string[]; components: DateComponent[]; removeOriginal: boolean; }

function extractComponent(date: Date, comp: DateComponent): number {
  switch (comp) {
    case "year": return date.getUTCFullYear();
    case "month": return date.getUTCMonth() + 1;
    case "day": return date.getUTCDate();
    case "hour": return date.getUTCHours();
    case "minute": return date.getUTCMinutes();
    case "second": return date.getUTCSeconds();
    case "weekday": return date.getUTCDay();
    case "quarter": return Math.ceil((date.getUTCMonth() + 1) / 3);
    case "unix_ms": return date.getTime();
    case "is_weekend": return date.getUTCDay() === 0 || date.getUTCDay() === 6 ? 1 : 0;
  }
}

const extractDateParts: Transform<Params, State> = {
  id: "extract-date-parts",
  name: "Date/Time Component Extraction",
  category: "datetime",
  priority: 10,
  description: "Extract year, month, day, hour, weekday, quarter, etc. from datetime columns.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      columns: { type: "multiselect", label: "Columns (empty = all datetime)", default: [], columnRole: "input", acceptedColumnTypes: ["datetime", "string"] },
      components: { type: "multiselect", label: "Components to extract", enum: ["year","month","day","hour","minute","second","weekday","quarter","unix_ms","is_weekend"], default: ["year","month","day"] },
      removeOriginal: { type: "boolean", label: "Remove source columns", default: false },
    },
    required: ["components"],
  },

  fit(df: DataFrame, params: Params): State {
    const targets = params.columns?.length
      ? params.columns
      : df.columns.filter(c => c.type === "datetime").map(c => c.name);
    return { columns: targets, components: params.components ?? ["year", "month", "day"], removeOriginal: params.removeOriginal ?? false };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const diagnostics: string[] = [];
    const newCols = [...df.columns];
    let nullCount = 0;
    const dropSet = new Set(state.removeOriginal ? state.columns : []);

    for (const colName of state.columns) {
      const col = df.columns.find(c => c.name === colName);
      if (!col) { diagnostics.push(`Column "${colName}" not found`); continue; }

      for (const comp of state.components) {
        const values = col.values.map(v => {
          if (v == null) { nullCount++; return null; }
          const d = new Date(String(v));
          if (isNaN(d.getTime())) { nullCount++; return null; }
          return extractComponent(d, comp);
        });
        newCols.push({ name: `${colName}_${comp}`, type: "int64", values });
      }
    }

    const filteredCols = newCols.filter(c => !dropSet.has(c.name));
    if (nullCount > 0) diagnostics.push(`${nullCount} unparseable datetime values → null`);
    diagnostics.push(`Extracted ${state.components.join(", ")} from ${state.columns.length} column(s)`);
    return { df: { ...df, columns: filteredCols }, diagnostics };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(extractDateParts);
export { extractDateParts };
