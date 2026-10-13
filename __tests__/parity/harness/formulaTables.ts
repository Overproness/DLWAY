// The small tables the formula cases run on besides the enriched order lines: the six monthly totals (GOLD-08, GOLD-35), the two ship-mode groups of GOLD-32, and a single row.
import type { DataFrame } from "../../../lib/ml/preprocessing/types";

export const monthlyFrame = (): DataFrame => ({
  rowCount: 6,
  columns: [
    { name: "n", type: "int64", values: [1, 2, 3, 4, 5, 6] },
    { name: "sales", type: "float64", values: [1740, 250, 2480, 250, 1225, 370] },
  ],
});

export const groupsFrame = (): DataFrame => ({
  rowCount: 7,
  columns: [
    { name: "express", type: "float64", values: [540, 50, 100, 75, 270, null, null] },
    { name: "standard", type: "float64", values: [1200, 200, 2280, 200, 150, 1150, 100] },
  ],
});

export const oneRow = (): DataFrame => ({ rowCount: 1, columns: [{ name: "x", type: "int64", values: [1] }] });
