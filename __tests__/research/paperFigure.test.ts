// "Paper vs. ours" on the Dashboard (M9, §4.3): only comparable numbers are put side by side, the paper once and ours once per run, so the error bar comes from repeated runs.

import { describe, expect, it } from "vitest";
import { paperFigureRows } from "@/lib/research/figures/paperFigure";
import type { PaperRow } from "@/lib/research/paper/compare";
import type { ResearchRun } from "@/lib/research/types";

const run = (id: string, accuracy: number) => ({ id, metrics: [{ metric: { name: "accuracy", split: "test", averaging: "none" }, value: accuracy }] }) as unknown as ResearchRun;
const row = (difference: number | null, runIds: string[]) =>
  ({ entry: { id: "e", metric: "accuracy", split: "test", unit: "fraction", value: 0.9, averaging: "none", variant: null }, comparison: { difference, paper: { name: "accuracy", value: 0.9 } }, runIds }) as unknown as PaperRow;

describe("the paper-against-ours figure", () => {
  it("has the paper's number and one row per run of ours, and nothing where they cannot be compared", () => {
    const runs = [run("run-aaaaaaaa", 0.88), run("run-bbbbbbbb", 0.91)];
    expect(paperFigureRows([row(null, ["run-aaaaaaaa"])], runs)).toEqual([]);
    expect(paperFigureRows([row(-0.005, ["run-aaaaaaaa", "run-bbbbbbbb"])], runs)).toEqual([
      { metric: "accuracy (test)", source: "paper", value: 0.9, run: "paper" },
      { metric: "accuracy (test)", source: "ours", value: 0.88, run: "aaaaaaaa" },
      { metric: "accuracy (test)", source: "ours", value: 0.91, run: "bbbbbbbb" },
    ]);
  });
});
