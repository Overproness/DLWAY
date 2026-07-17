import type { Transform, DataFrame, TransformResult, CellValue, FilterCondition } from "../../types";
import { dfFilterRows } from "../../types";
import { registerTransform } from "../../registry";

interface Params {
  conditions: FilterCondition[];
  logic: "AND" | "OR";
}
type State = object;

function isNumericValue(v: CellValue | undefined): boolean {
  return typeof v === "number" || (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v)));
}

function matchesCondition(value: CellValue, cond: FilterCondition): boolean {
  const raw = cond.value;
  switch (cond.operator) {
    case "eq":
      return isNumericValue(value) && isNumericValue(raw) ? Number(value) === Number(raw) : String(value ?? "") === (raw ?? "");
    case "neq":
      return isNumericValue(value) && isNumericValue(raw) ? Number(value) !== Number(raw) : String(value ?? "") !== (raw ?? "");
    case "gt":
      return Number(value) > Number(raw);
    case "lt":
      return Number(value) < Number(raw);
    case "gte":
      return Number(value) >= Number(raw);
    case "lte":
      return Number(value) <= Number(raw);
    case "contains":
      return String(value ?? "").toLowerCase().includes(String(raw ?? "").toLowerCase());
    case "starts_with":
      return String(value ?? "").toLowerCase().startsWith(String(raw ?? "").toLowerCase());
    case "ends_with":
      return String(value ?? "").toLowerCase().endsWith(String(raw ?? "").toLowerCase());
    case "is_null":
      return value == null || value === "";
    case "is_not_null":
      return value != null && value !== "";
    case "in_list": {
      const list = (raw ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
      return list.includes(String(value ?? "").toLowerCase());
    }
    case "between": {
      const n = Number(value);
      return n >= Number(raw) && n <= Number(cond.valueTo);
    }
    default:
      return true;
  }
}

const filterRows: Transform<Params, State> = {
  id: "filter-rows",
  name: "Filter Rows",
  category: "row",
  priority: 9,
  description: "Keep or remove rows matching one or more conditions.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      conditions: { type: "conditions", label: "Conditions", default: [], required: true },
      logic: { type: "select", label: "Combine with", enum: ["AND", "OR"], default: "AND" },
    },
    required: ["conditions"],
  },

  validateParams(params: Params): string | null {
    if (!params.conditions?.length) return "Add at least one condition.";
    if (params.conditions.some((c) => !c.column)) return "Every condition needs a column.";
    return null;
  },

  fit(): State {
    return {};
  },

  transform(df: DataFrame, params: Params): TransformResult {
    const conditions = params.conditions ?? [];
    if (conditions.length === 0) return { df, diagnostics: ["No conditions — no rows filtered"] };
    const colByName = new Map(df.columns.map((c) => [c.name, c]));
    const mask: boolean[] = [];
    for (let i = 0; i < df.rowCount; i++) {
      const results = conditions.map((cond) => matchesCondition(colByName.get(cond.column)?.values[i] ?? null, cond));
      mask.push(params.logic === "OR" ? results.some(Boolean) : results.every(Boolean));
    }
    const out = dfFilterRows(df, mask);
    return { df: out, diagnostics: [`Kept ${out.rowCount} of ${df.rowCount} rows`] };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(filterRows);
export { filterRows };
