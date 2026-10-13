import { describe, it, expect, beforeAll } from "vitest";
import * as tf from "@tensorflow/tfjs";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

interface PCAState {
  projectionMatrix: number[][];
}

// PCA reads TF.js via globalThis["tf"] (worker-entry pattern)
beforeAll(() => {
  (globalThis as Record<string, unknown>)["tf"] = tf;
});

describe("pca", () => {
  const t = requireTransform("pca");

  it("reduces 2 correlated features to 1 component", () => {
    // Points along y ≈ 2x — the first PC should capture most variance
    const records = Array.from({ length: 50 }, (_, i) => {
      const x = i - 25;
      return { x, y: 2 * x + (Math.random() - 0.5) * 0.01 };
    });
    const df = dfFromRecords(records);
    const { result, state } = t.fitTransform(df, { nComponents: 1, whiten: false }) as {
      result: ReturnType<typeof t.fitTransform>["result"];
      state: PCAState;
    };

    expect(result.df.columns.find(c => c.name === "pca_0")).toBeDefined();
    expect(result.df.columns.find(c => c.name === "x")).toBeUndefined();
    expect(result.df.columns.find(c => c.name === "y")).toBeUndefined();
    expect(state.projectionMatrix).toHaveLength(2);
    expect(state.projectionMatrix[0]).toHaveLength(1);
  });

  it("projection matrix columns are unit-norm", () => {
    const records = Array.from({ length: 30 }, (_, i) => ({ a: i, b: i * 0.5, c: i * 2 }));
    const df = dfFromRecords(records);
    const { state } = t.fitTransform(df, { nComponents: 2, whiten: false }) as {
      state: PCAState;
    };

    // Each column of projectionMatrix should have unit L2 norm
    const m = state.projectionMatrix.length;
    const nComp = state.projectionMatrix[0].length;
    for (let j = 0; j < nComp; j++) {
      let norm = 0;
      for (let i = 0; i < m; i++) norm += state.projectionMatrix[i][j] ** 2;
      expect(Math.sqrt(norm)).toBeCloseTo(1, 4);
    }
  });

  it("transform-only uses stored state, produces same output as fitTransform", () => {
    const records = Array.from({ length: 20 }, (_, i) => ({ p: i, q: i * 3 }));
    const df = dfFromRecords(records);
    const { result: r1, state } = t.fitTransform(df, { nComponents: 1, whiten: false });
    const r2 = t.transform(df, { nComponents: 1, whiten: false }, state);

    const v1 = r1.df.columns.find(c => c.name === "pca_0")!.values as number[];
    const v2 = r2.df.columns.find(c => c.name === "pca_0")!.values as number[];
    for (let i = 0; i < v1.length; i++) expect(v1[i]).toBeCloseTo(v2[i], 8);
  });

  it("nComponents capped to number of input columns", () => {
    const records = Array.from({ length: 10 }, (_, i) => ({ x: i, y: i + 1 }));
    const df = dfFromRecords(records);
    // Request 5 components but only 2 input columns
    const { result } = t.fitTransform(df, { nComponents: 5, whiten: false });
    const pcaCols = result.df.columns.filter(c => c.name.startsWith("pca_"));
    expect(pcaCols.length).toBeLessThanOrEqual(2);
  });
});
