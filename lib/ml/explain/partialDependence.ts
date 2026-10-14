// Partial dependence and ICE: how a model's prediction moves as one feature changes while the rest stay as they are. For each value on a grid, every row has the feature set to that value and is scored: one such curve per row is
// its ICE line (individual conditional expectation), and their mean is the partial dependence curve. The result is on the scale of whatever `predict` returns (a probability, a log-odds, a price).

import type { EncodedCell } from "../classical/types";

export interface PartialDependence {
  feature: string;
  /** The values the feature was set to, in order. */
  grid: (number | string)[];
  /** The mean prediction at each grid value. */
  average: number[];
  /** One line per row: `ice[row][g]` is the row's prediction with the feature at `grid[g]`. Present when asked for. */
  ice?: number[][];
}

export interface PartialDependenceInput {
  features: readonly string[];
  /** The rows (as the model reads them) the curves are drawn over. */
  rows: readonly (readonly EncodedCell[])[];
  /** Scores a batch of rows: one number per row (the probability of the class of interest, or the predicted value). */
  predict: (rows: EncodedCell[][]) => number[] | Promise<number[]>;
  feature: string;
  /** The values to set the feature to. Left out: for a number, `points` values between its 5th and 95th percentile; for a category, each category. */
  grid?: (number | string)[];
  points?: number;
  /** Keep every row's own line. */
  ice?: boolean;
}

export async function partialDependence(input: PartialDependenceInput): Promise<PartialDependence> {
  const at = input.features.indexOf(input.feature);
  if (at < 0) throw new Error(`There is no feature "${input.feature}".`);
  const column = input.rows.map((r) => r[at]);
  const numeric = column.every((v) => v === null || v === undefined || typeof v === "number");
  let grid = input.grid;
  if (!grid) {
    if (numeric) {
      const sorted = column.filter((v): v is number => typeof v === "number").sort((a, b) => a - b);
      const lo = sorted[Math.floor(0.05 * (sorted.length - 1))];
      const hi = sorted[Math.ceil(0.95 * (sorted.length - 1))];
      const points = Math.max(2, input.points ?? 20);
      grid = [...new Set(Array.from({ length: points }, (_, i) => lo + ((hi - lo) * i) / (points - 1)))];
    } else grid = [...new Set(column.filter((v): v is string => typeof v === "string"))].sort();
  }
  const ice: number[][] = input.rows.map(() => new Array<number>(grid!.length));
  const average: number[] = [];
  for (let g = 0; g < grid.length; g++) {
    const batch = input.rows.map((r) => r.map((v, j) => (j === at ? grid![g] : v)) as EncodedCell[]);
    const scores = await input.predict(batch);
    scores.forEach((s, i) => (ice[i][g] = s));
    average.push(scores.reduce((s, v) => s + v, 0) / (scores.length || 1));
  }
  return { feature: input.feature, grid, average, ...(input.ice ? { ice } : {}) };
}
