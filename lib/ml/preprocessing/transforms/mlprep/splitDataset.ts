import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";
import { makeLcg } from "../imbalance/smote";

interface Params { trainFraction: number; valFraction: number; testFraction: number; stratify: boolean; randomSeed: number; }
interface State { trainIndices: number[]; valIndices: number[]; testIndices: number[]; }

const splitDataset: Transform<Params, State> = {
  id: "split-dataset",
  name: "Dataset Split (Train / Val / Test)",
  category: "mlprep",
  priority: 9,
  description: "Assign each row to a train, validation, or test split; optionally stratified by target column.",
  workerRequired: false,
  trainingOnly: true,
  paramsSchema: {
    properties: {
      trainFraction: { type: "number", label: "Train fraction", minimum: 0.01, maximum: 0.99, default: 0.7 },
      valFraction: { type: "number", label: "Validation fraction", minimum: 0, maximum: 0.99, default: 0.15 },
      testFraction: { type: "number", label: "Test fraction", minimum: 0, maximum: 0.99, default: 0.15 },
      stratify: { type: "boolean", label: "Stratify by target column", default: false },
      randomSeed: { type: "number", label: "Random seed", default: 42 },
    },
    required: ["trainFraction"],
  },

  fit(df: DataFrame, params: Params): State {
    const rng = makeLcg(params.randomSeed ?? 42);
    const train = params.trainFraction ?? 0.7;
    const val = params.valFraction ?? 0.15;
    const n = df.rowCount;

    const shuffle = (arr: number[]) => {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    };

    let indices: number[];
    if (params.stratify) {
      const targetColName = (params as unknown as Record<string, unknown>)["_targetColumn"] as string | undefined;
      const targetCol = targetColName ? df.columns.find(c => c.name === targetColName) : null;
      if (targetCol) {
        // Group by class, shuffle each group, then split proportionally
        const groups = new Map<unknown, number[]>();
        for (let i = 0; i < n; i++) {
          const cls = targetCol.values[i];
          if (!groups.has(cls)) groups.set(cls, []);
          groups.get(cls)!.push(i);
        }
        const trainIdx: number[] = [], valIdx: number[] = [], testIdx: number[] = [];
        for (const grp of groups.values()) {
          shuffle(grp);
          const t = Math.round(grp.length * train);
          const v = Math.round(grp.length * val);
          trainIdx.push(...grp.slice(0, t));
          valIdx.push(...grp.slice(t, t + v));
          testIdx.push(...grp.slice(t + v));
        }
        return { trainIndices: trainIdx, valIndices: valIdx, testIndices: testIdx };
      }
    }

    indices = shuffle(Array.from({ length: n }, (_, i) => i));
    const t = Math.round(n * train);
    const v = Math.round(n * val);
    return { trainIndices: indices.slice(0, t), valIndices: indices.slice(t, t + v), testIndices: indices.slice(t + v) };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    if (!state.trainIndices.length) return { df, diagnostics: ["split-dataset: no-op at inference"] };

    const splitCol = new Array<string | null>(df.rowCount).fill(null);
    for (const i of state.trainIndices) splitCol[i] = "train";
    for (const i of state.valIndices) splitCol[i] = "val";
    for (const i of state.testIndices) splitCol[i] = "test";

    return {
      df: { ...df, columns: [...df.columns, { name: "split", type: "string", values: splitCol }] },
      diagnostics: [`Split: train=${state.trainIndices.length}, val=${state.valIndices.length}, test=${state.testIndices.length}`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(splitDataset);
export { splitDataset };
