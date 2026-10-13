// Small helpers for comparing a table with the golden tables of 90-golden-test-cases.md.
import { expect } from "vitest";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";
import { frameRows, type Cell } from "./engine";

/** A column of a table as an array. */
export function values(df: DataFrame, name: string): Cell[] {
  const column = df.columns.find((c) => c.name === name);
  if (!column) throw new Error(`No column "${name}" in [${df.columns.map((c) => c.name).join(", ")}]`);
  return column.values as Cell[];
}

export function names(df: DataFrame): string[] {
  return df.columns.map((c) => c.name);
}

/** Round numbers to 4 decimals so a golden comparison is not about floating-point noise. */
export function tidy(value: unknown): unknown {
  if (typeof value === "number") return Math.round(value * 1e4) / 1e4;
  if (typeof value === "bigint") return Number(value);
  return value;
}

/** The table's rows, as arrays of the named columns, numbers tidied. */
export function table(df: DataFrame, columns: string[]): unknown[][] {
  return frameRows(df).map((row) => columns.map((c) => tidy(row[c])));
}

/** The same rows in any order (a database may give a group-by in any order). */
export function sorted(rows: unknown[][]): unknown[][] {
  return [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

export function expectTable(df: DataFrame, columns: string[], expected: unknown[][], options: { anyOrder?: boolean } = {}): void {
  const actual = table(df, columns);
  if (options.anyOrder) expect(sorted(actual)).toEqual(sorted(expected));
  else expect(actual).toEqual(expected);
}
