import type { Transform, DataFrame, TransformResult, Column } from "../../types";
import { registerTransform } from "../../registry";

interface Params { columns?: string[]; nComponents: number; whiten: boolean; /** Keep as many components as it takes to hold this share (0 to 1) of the variance; replaces nComponents. */ varianceToKeep?: number; /** Standardize the columns first, so the components come from the correlations. */ scale?: boolean; }
interface State {
  means: number[];
  projectionMatrix: number[][];
  columnNames: string[];
  /** The eigenvalues of the components kept. */
  eigenvalues: number[];
  /** The total variance of the columns (the sum of all the eigenvalues), so a share can be told. States saved before this was kept do not have it. */
  totalVariance?: number;
  /** The share of the total variance each component kept holds. */
  explainedRatio?: number[];
  /** The standard deviation each column was divided by (present when the columns were standardized). */
  scales?: number[];
}

/**
 * The eigenvalues and eigenvectors of a symmetric matrix by cyclic Jacobi rotations: exact for the few columns a PCA has, unlike power iteration, which is slow where two eigenvalues are close. Sorted from the largest value down.
 */
function jacobiEigen(matrix: number[][]): { vectors: number[][]; values: number[] } {
  const m = matrix.length;
  const a = matrix.map((row) => [...row]);
  const v: number[][] = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) off += a[i][j] ** 2;
    if (off < 1e-24) break;
    for (let p = 0; p < m - 1; p++) {
      for (let q = p + 1; q < m; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < m; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < m; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < m; k++) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const order = Array.from({ length: m }, (_, i) => i).sort((x, y) => a[y][y] - a[x][x]);
  return { values: order.map((i) => Math.max(0, a[i][i])), vectors: order.map((i) => v.map((row) => row[i])) };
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
      varianceToKeep: { type: "number", label: "Or keep the components that hold this share of the variance (0.95 = 95%; 0 = use the number above)", minimum: 0, maximum: 1, default: 0 },
      scale: { type: "boolean", label: "Standardize the columns first (components of the correlations)", default: false },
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
    const present = (col: Column, i: number): number | null => {
      const v = col.values[i];
      return v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v);
    };

    // Column means over the cells that hold a number; a missing cell counts as the mean (it adds nothing once centered).
    const means = targets.map(col => {
      let sum = 0;
      let count = 0;
      for (let i = 0; i < n; i++) {
        const v = present(col, i);
        if (v !== null) { sum += v; count++; }
      }
      return count ? sum / count : 0;
    });
    const scales = params.scale
      ? targets.map((col, j) => {
          let ss = 0;
          let count = 0;
          for (let i = 0; i < n; i++) {
            const v = present(col, i);
            if (v !== null) { ss += (v - means[j]) ** 2; count++; }
          }
          const sd = count > 1 ? Math.sqrt(ss / (count - 1)) : 0;
          return sd > 0 ? sd : 1;
        })
      : undefined;

    // Centered (and, if asked, scaled) data matrix [n × m]
    const X: number[][] = Array.from({ length: n }, (_, i) =>
      targets.map((col, j) => {
        const v = present(col, i);
        return v === null ? 0 : (v - means[j]) / (scales ? scales[j] : 1);
      })
    );

    // Covariance matrix C = X^T X / (n-1)  [m × m]
    const denom = Math.max(1, n - 1);
    const C: number[][] = Array.from({ length: m }, (_, i) =>
      Array.from({ length: m }, (_, j) =>
        X.reduce((s, row) => s + row[i] * row[j], 0) / denom
      )
    );

    const { vectors, values } = jacobiEigen(C);
    const totalVariance = values.reduce((a, b) => a + b, 0);
    let nComp = Math.min(Math.max(1, Math.trunc(params.nComponents) || 1), m);
    const share = typeof params.varianceToKeep === "number" ? params.varianceToKeep : 0;
    if (share > 0 && totalVariance > 0) {
      let acc = 0;
      nComp = m;
      for (let k = 0; k < m; k++) {
        acc += values[k];
        if (acc / totalVariance >= share - 1e-12) { nComp = k + 1; break; }
      }
    }
    // The sign of an eigenvector is arbitrary; as scikit-learn does, the sign is chosen so the largest weight of each component is positive.
    for (let k = 0; k < nComp; k++) {
      let big = 0;
      for (let i = 0; i < m; i++) if (Math.abs(vectors[k][i]) > Math.abs(vectors[k][big])) big = i;
      if (vectors[k][big] < 0) vectors[k] = vectors[k].map(x => -x);
    }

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

    return {
      means,
      projectionMatrix,
      columnNames: targets.map(c => c.name),
      eigenvalues: values.slice(0, nComp),
      totalVariance,
      explainedRatio: values.slice(0, nComp).map(v => (totalVariance > 0 ? v / totalVariance : 0)),
      ...(scales ? { scales } : {}),
    };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const m = state.columnNames.length;
    const nComp = state.projectionMatrix[0]?.length ?? 0;

    // Project each row: result[i][k] = Σ_j (x[i][j] - mean[j]) * projMatrix[j][k]
    const projRows = Array.from({ length: df.rowCount }, (_, i) => {
      const centered = state.columnNames.map((name, j) => {
        const col = df.columns.find(c => c.name === name);
        const raw = col ? col.values[i] : null;
        // A missing cell is read as the mean, so it adds nothing to a component.
        const value = raw === null || raw === undefined || raw === "" || Number.isNaN(Number(raw)) ? state.means[j] : Number(raw);
        return (value - state.means[j]) / (state.scales ? state.scales[j] : 1);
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

    const ratios = state.explainedRatio;
    const explainedPct = ratios ? (ratios.reduce((a, b) => a + b, 0) * 100).toFixed(1) : "?";
    const diagnostics = [`PCA: ${m} features → ${nComp} components (explained variance ${explainedPct}%)`];
    if (ratios) diagnostics.push(ratios.map((r, k) => `pca_${k} ${(r * 100).toFixed(1)}%`).join(", "));
    return { df: { ...df, columns: newCols }, diagnostics };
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
