import type { Transform, DataFrame, TransformResult, ColumnType } from "../../types";
import { inferColumnType } from "../../../../database/rows";
import { registerTransform } from "../../registry";

interface Params { overrideTypes?: Record<string, ColumnType>; }
interface State { discoveredSchema: Record<string, ColumnType>; }

const schemaDiscovery: Transform<Params, State> = {
  id: "schema-discovery",
  name: "Automated Schema Discovery",
  category: "structural",
  priority: 8,
  description: "Auto-infer column types from data values.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      overrideTypes: { type: "string", label: "Type overrides (JSON)", description: "e.g. {\"age\": \"int64\"}", default: "{}" },
    },
  },

  fit(df: DataFrame, params: Params): State {
    const discoveredSchema: Record<string, ColumnType> = {};
    for (const col of df.columns) {
      const inferred = inferColumnType(col.values) as ColumnType;
      discoveredSchema[col.name] = params.overrideTypes?.[col.name] ?? inferred;
    }
    return { discoveredSchema };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const columns = df.columns.map(col => ({
      ...col,
      type: state.discoveredSchema[col.name] ?? col.type,
    }));
    const changes = df.columns.filter(c => c.type !== state.discoveredSchema[c.name]).length;
    return {
      df: { ...df, columns },
      diagnostics: [`Updated types for ${changes} column${changes !== 1 ? "s" : ""}`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },

  describeFit(state: State) {
    return Object.entries(state.discoveredSchema).map(([k, v]) => `${k}:${v}`).join(", ");
  },
};

registerTransform(schemaDiscovery);
export { schemaDiscovery };
