import type { Transform, DataFrame, TransformResult, Column } from "../../types";
import { registerTransform } from "../../registry";

interface Params { columns?: string[]; nComponents: number; whiten: boolean; }
interface State { means: number[]; projectionMatrix: number[][]; columnNames: string[]; eigenvalues: number[]; }

/**
 * Power iteration with deflation to find top-k eigenvectors of a symmetric matrix.
 * Used in place of SVD (which is unavailable in TF.js 4.x linalg).
 */
function powerIteration(C: number[][], k: number, maxIter = 200): { vectors: number[][]; values: number[] } {
  const m = C.length;
  const Cp = C.map(row => [...row]);
  const vectors: number[][] = [];
  const values: number[] = [];

  for (let comp = 0; comp < k; comp++) {
    let v: number[] = Array.from({ length: m }, (_, i) => i === comp % m ? 1 : 0.01);
    let norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
    v = v.map(x => x / norm);

    for (let iter = 0; iter < maxIter; iter++) {
      const newV = Array.from({ length: m }, (_, i) =>
        Cp[i].reduce((s, c, j) => s + c * v[j], 0)
      );
      const newNorm = Math.sqrt(newV.reduce((s, x) => s + x * x, 0));
      if (newNorm < 1e-12) break;
      const vNext = newV.map(x => x / newNorm);
      const diff = vNext.reduce((s, x, i) => s + (x - v[i]) ** 2, 0);
      v = vNext;
      if (diff < 1e-14) break;
    }

    const eigenval = v.reduce((s, vi, i) =>
      s + vi * Cp[i].reduce((ss, c, j) => ss + c * v[j], 0), 0
    );
    vectors.push(v);
    values.push(Math.max(0, eigenval));

    // Deflate
    for (let i = 0; i < m; i++) {
      for (let j = 0; j < m; j++) {
        Cp[i][j] -= eigenval * v[i] * v[j];
      }
    }
  }

  return { vectors, values };
}

const pca: Transform<Params, State> = {
  id: "pca",
  name: "PCA / SVD Dimensionality Reduction",
  category: "scaling",
  priority: 9,
  description: "Project correlated features onto principal axes via power iteration.",
  workerRequired: false,
  trainingOnly: false,
  fitsOnTrainRows: true,
  paramsSchema: {
    properties: {
      columns: { type: "multiselect", label: "Input columns (empty = all numeric)", default: [], columnRole: "input", acceptedColumnTypes: ["float64", "int64"] },
      nComponents: { type: "number", label: "Number of components", minimum: 1, default: 2 },
      whiten: { type: "boolean", label: "Whiten (scale by 1/√eigenvalues)", default: false },
    },
    required: ["nComponents"],
  },

  fit(df: DataFrame, params: Params): State {
    const targets = params.columns?.length
      ? df.columns.filter(c => params.columns!.includes(c.name))
      : df.columns.filter(c => c.type === "float64" || c.type === "int64");

    const n = df.rowCount;
    const m = targets.length;
    const nComp = Math.min(params.nComponents, m);

    // Compute column means
    const means = targets.map(col => {
      const vals = col.values.filter(v => v != null) as number[];
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    });

    // Build centered data matrix [n × m]
    const X: number[][] = Array.from({ length: n }, (_, i) =>
      targets.map((col, j) => (col.values[i] != null ? Number(col.values[i]) : 0) - means[j])
    );

    // Covariance matrix C = X^T X / (n-1)  [m × m]
    const denom = Math.max(1, n - 1);
    const C: number[][] = Array.from({ length: m }, (_, i) =>
      Array.from({ length: m }, (_, j) =>
        X.reduce((s, row) => s + row[i] * row[j], 0) / denom
      )
    );

    const { vectors, values } = powerIteration(C, nComp);

    // projectionMatrix shape: [m × nComp] — column k is eigenvector k
    const projectionMatrix: number[][] = Array.from({ length: m }, (_, i) =>
      Array.from({ length: nComp }, (_, k) => vectors[k][i])
    );

    if (params.whiten) {
      for (let i = 0; i < m; i++) {
        for (let k = 0; k < nComp; k++) {
          projectionMatrix[i][k] *= values[k] > 1e-10 ? 1 / Math.sqrt(values[k]) : 0;
        }
      }
    }

    return { means, projectionMatrix, columnNames: targets.map(c => c.name), eigenvalues: values };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const m = state.columnNames.length;
    const nComp = state.projectionMatrix[0]?.length ?? 0;

    // Project each row: result[i][k] = Σ_j (x[i][j] - mean[j]) * projMatrix[j][k]
    const projRows = Array.from({ length: df.rowCount }, (_, i) => {
      const centered = state.columnNames.map((name, j) => {
        const col = df.columns.find(c => c.name === name);
        return (col ? (col.values[i] != null ? Number(col.values[i]) : 0) : 0) - state.means[j];
      });
      return Array.from({ length: nComp }, (_, k) =>
        centered.reduce((s, x, j) => s + x * state.projectionMatrix[j][k], 0)
      );
    });

    const dropSet = new Set(state.columnNames);
    const newCols: Column[] = df.columns.filter(c => !dropSet.has(c.name));
    for (let k = 0; k < nComp; k++) {
      newCols.push({
        name: `pca_${k}`,
        type: "float64",
        values: Array.from({ length: df.rowCount }, (_, i) => projRows[i][k]),
      });
    }

    const totalVar = state.eigenvalues.reduce((a, b) => a + b, 0);
    const explainedVar = state.eigenvalues.slice(0, nComp).reduce((a, b) => a + b, 0);
    const explainedPct = totalVar > 0 ? (explainedVar / totalVar * 100).toFixed(1) : "?";

    return {
      df: { ...df, columns: newCols },
      diagnostics: [`PCA: ${m} features → ${nComp} components (explained var ≈ ${explainedPct}%)`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },

  describeFit(state: State) {
    return `${state.columnNames.length} → ${state.projectionMatrix[0]?.length ?? 0} components`;
  },
};

registerTransform(pca);
export { pca };
