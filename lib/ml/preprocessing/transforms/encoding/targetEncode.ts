import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params { columns?: string[]; smoothingK: number; }
interface State { globalMean: number; encodings: Record<string, Record<string, number>>; }

const targetEncode: Transform<Params, State> = {
  id: "target-encode",
  name: "Target / Mean Encoding",
  category: "encoding",
  priority: 9,
  description: "Replace categories with smoothed target mean. Requires pipeline.targetColumn.",
  workerRequired: false,
  trainingOnly: false,
  fitsOnTrainRows: true,
  paramsSchema: {
    properties: {
      columns: { type: "multiselect", label: "Columns to encode (empty = all text and true/false columns)", default: [], columnRole: "input", acceptedColumnTypes: ["string", "boolean"] },
      smoothingK: { type: "number", label: "Smoothing strength (k)", minimum: 0, default: 10 },
    },
  },

  fit(df: DataFrame, params: Params): State {
    // pipeline.targetColumn is resolved by the pipeline runner injecting it as a param override
    const targetColName = (params as unknown as Record<string, unknown>)["_targetColumn"] as string | undefined;
    const targetCol = targetColName ? df.columns.find(c => c.name === targetColName) : null;
    if (!targetCol) {
      return { globalMean: 0, encodings: {} };
    }
    const targetNums = targetCol.values.filter((v): v is number => v != null && typeof v === "number");
    const globalMean = targetNums.length > 0 ? targetNums.reduce((a, b) => a + b, 0) / targetNums.length : 0;
    const targets = params.columns?.length
      ? df.columns.filter(c => params.columns!.includes(c.name))
      : df.columns.filter(c => (c.type === "string" || c.type === "boolean") && c.name !== targetColName);
    const encodings: Record<string, Record<string, number>> = {};
    const k = params.smoothingK ?? 10;
    for (const col of targets) {
      const groups = new Map<string, { sum: number; count: number }>();
      for (let i = 0; i < df.rowCount; i++) {
        const cat = col.values[i] == null ? "__null__" : String(col.values[i]);
        const t = Number(targetCol.values[i]);
        if (isNaN(t)) continue;
        if (!groups.has(cat)) groups.set(cat, { sum: 0, count: 0 });
        const g = groups.get(cat)!;
        g.sum += t; g.count++;
      }
      const enc: Record<string, number> = {};
      for (const [cat, { sum, count }] of groups) {
        const catMean = sum / count;
        enc[cat] = (count * catMean + k * globalMean) / (count + k);
      }
      encodings[col.name] = enc;
    }
    return { globalMean, encodings };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const columns = df.columns.map(col => {
      const enc = state.encodings[col.name];
      if (!enc) return col;
      const values = col.values.map(v => {
        if (v == null) return enc["__null__"] ?? state.globalMean;
        const s = String(v);
        return enc[s] ?? state.globalMean;
      });
      return { ...col, type: "float64" as const, values };
    });
    return {
      df: { ...df, columns },
      diagnostics: [`Target encoded ${Object.keys(state.encodings).length} columns (global mean: ${state.globalMean.toFixed(4)})`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(targetEncode);
export { targetEncode };
