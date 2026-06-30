import type { DataFrame, PipelineStep, SerializedDataFrame } from "../types";
import { serializeDataFrame } from "../types";

type AggFn = "count" | "sum" | "mean" | "min" | "max" | "nunique";

export interface FeatureCandidate {
  step: PipelineStep;
  estimatedVariance: number;
  description: string;
}

function columnVariance(col: (number | string | boolean | null)[]): number {
  const nums = col.filter((v): v is number => typeof v === "number" && !isNaN(v));
  if (nums.length < 2) return 0;
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  return nums.reduce((a, b) => a + (b - mean) ** 2, 0) / (nums.length - 1);
}

function aggregate(values: (number | string | boolean | null)[], fn: AggFn): number {
  const nums = values.filter((v): v is number => typeof v === "number" && !isNaN(v));
  if (fn === "count") return values.filter(v => v != null).length;
  if (fn === "nunique") return new Set(values.filter(v => v != null)).size;
  if (nums.length === 0) return 0;
  if (fn === "sum") return nums.reduce((a, b) => a + b, 0);
  if (fn === "mean") return nums.reduce((a, b) => a + b, 0) / nums.length;
  if (fn === "min") return Math.min(...nums);
  if (fn === "max") return Math.max(...nums);
  return 0;
}

export function discoverRelationalFeatures(
  primaryDf: DataFrame,
  secondaryDatasets: { name: string; df: DataFrame }[],
  topN: number = 20,
): FeatureCandidate[] {
  const candidates: FeatureCandidate[] = [];
  const aggFns: AggFn[] = ["count", "sum", "mean", "min", "max", "nunique"];

  for (const { name: dsName, df: secDf } of secondaryDatasets) {
    // Find common columns (join key candidates)
    const primaryColNames = new Set(primaryDf.columns.map(c => c.name));
    const commonCols = secDf.columns.filter(c => primaryColNames.has(c.name));

    for (const joinCol of commonCols) {
      // Find numeric columns in secondary dataset to aggregate
      const numericCols = secDf.columns.filter(
        c => c.name !== joinCol.name && (c.type === "float64" || c.type === "int64")
      );

      for (const valueCol of numericCols) {
        for (const fn of aggFns) {
          // Compute aggregated values for variance estimation
          const groups = new Map<string, (number | string | boolean | null)[]>();
          for (let i = 0; i < secDf.rowCount; i++) {
            const key = String(joinCol.values[i] ?? "");
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key)!.push(valueCol.values[i]);
          }
          const aggValues = primaryDf.columns.find(c => c.name === joinCol.name)?.values.map(k => {
            const grp = groups.get(String(k ?? ""));
            return grp ? aggregate(grp, fn) : null;
          }) ?? [];
          const variance = columnVariance(aggValues);
          const colName = `${dsName}_${valueCol.name}_${fn}`;

          const snapshot: SerializedDataFrame = serializeDataFrame(secDf);
          const step: PipelineStep = {
            id: `candidate-${colName}`,
            transformId: "relational-features",
            params: {
              joinKey: joinCol.name,
              aggregations: [{
                sourceDatasetSnapshot: snapshot,
                sourceJoinKey: joinCol.name,
                sourceColumn: valueCol.name,
                aggFn: fn,
                newColumnName: colName,
              }],
            },
            enabled: true,
            label: `${dsName}: ${fn}(${valueCol.name}) by ${joinCol.name}`,
          };

          candidates.push({
            step,
            estimatedVariance: variance,
            description: `${fn.toUpperCase()} of ${dsName}.${valueCol.name} joined on ${joinCol.name}`,
          });
        }
      }
    }
  }

  return candidates
    .sort((a, b) => b.estimatedVariance - a.estimatedVariance)
    .slice(0, topN);
}
