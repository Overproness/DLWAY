// "Why is this cell empty?" — follow one row through the steps of a recipe. Each row of the starting table gets a hidden number; the steps run one at a time and the row
// carrying the number is found after each, so the answer can say which step made the value empty (and what the step said about it), and which row of the source it started from.
// A step that combines rows (Group by, Pivot, Unpivot) hides the numbers: the answer then names that step and stops there.

import "../../ml/preprocessing/transforms";
import { PipelineRunner } from "../../ml/preprocessing/pipeline";
import { stepTitle } from "./stepNames";
import type { CellValue, DataFrame, PipelineStep, PreprocessingPipeline } from "../../ml/preprocessing/types";

const RID = "__row_origin";

export interface ExplainedStep {
  index: number;
  stepId: string;
  title: string;
  /** The cell before this step (undefined: the column did not exist yet). */
  before: CellValue | undefined;
  after: CellValue | undefined;
  /** What the step said about what it did, such as "3 values failed cast to float64 (→ null)". */
  notes: string[];
}

export interface CellExplanation {
  column: string;
  /** The row in the table the recipe makes (0-based). */
  row: number;
  value: CellValue;
  empty: boolean;
  /** The row of the table the recipe started from (0-based), or null when a step that combines rows hides it. */
  sourceRow: number | null;
  /** The cell as it was in the source row, undefined when the source has no such column. */
  sourceValue: CellValue | undefined;
  /** Every step, with the cell before and after it, as far as the row could be followed. */
  steps: ExplainedStep[];
  /** For an empty cell: the first step that left it empty (null when it was empty at the source). */
  cause: ExplainedStep | null;
  /** The step after which the row could no longer be followed, if any. */
  lostAt: ExplainedStep | null;
  summary: string;
}

const isEmpty = (v: CellValue | undefined): boolean => v === null || v === undefined || (typeof v === "string" && v.trim() === "") || (typeof v === "number" && Number.isNaN(v));
const pipelineOf = (steps: PipelineStep[]): PreprocessingPipeline => ({ id: "explain", name: "explain", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 });
const show = (v: CellValue | undefined): string => (isEmpty(v) ? "empty" : `“${String(v)}”`);

export async function explainCell(base: DataFrame, steps: readonly PipelineStep[], target: { row: number; column: string }, options: { secondaryInputs?: Record<string, DataFrame[]> } = {}): Promise<CellExplanation> {
  const tagged: DataFrame = { ...base, columns: [...base.columns.filter((c) => c.name !== RID), { name: RID, type: "int64", values: Array.from({ length: base.rowCount }, (_, i) => i) }] };
  // A step that keeps only some columns would drop the hidden one: ask it to keep that too.
  const keepTag = (step: PipelineStep): PipelineStep => {
    const p = step.params as { action?: string; columns?: unknown; by?: string };
    if (step.transformId === "column-select" && p.action === "keep" && (p.by ?? "names") === "names" && Array.isArray(p.columns) && !p.columns.includes(RID)) return { ...step, params: { ...step.params, columns: [...p.columns, RID] } };
    return step;
  };
  const outputs: DataFrame[] = [tagged];
  const notes: string[][] = [];
  let current = tagged;
  const active = steps.filter((s) => s.enabled);
  for (const step of active) {
    const run = await PipelineRunner.fitTransform(pipelineOf([keepTag(step)]), current, { strict: false, secondaryInputs: options.secondaryInputs });
    notes.push(run.stepNotes?.[step.id]?.messages ?? run.log);
    current = run.df;
    outputs.push(current);
  }
  const final = outputs[outputs.length - 1];
  const finalColumn = final.columns.find((c) => c.name === target.column);
  const value = finalColumn?.values[target.row] ?? null;
  const rid = final.columns.find((c) => c.name === RID)?.values[target.row];
  const traceable = typeof rid === "number";
  const explained: ExplainedStep[] = [];
  let lostAt: ExplainedStep | null = null;
  let previous: CellValue | undefined = traceable ? base.columns.find((c) => c.name === target.column)?.values[rid as number] : undefined;
  const sourceValue = previous;
  if (traceable) {
    for (let k = 0; k < active.length; k++) {
      const out = outputs[k + 1];
      const ridColumn = out.columns.find((c) => c.name === RID);
      const at = ridColumn ? ridColumn.values.indexOf(rid as number) : -1;
      const column = out.columns.find((c) => c.name === target.column);
      const after = at >= 0 ? column?.values[at] : undefined;
      const entry: ExplainedStep = { index: k, stepId: active[k].id, title: stepTitle(active[k]), before: previous, after: column && at >= 0 ? (after ?? null) : undefined, notes: notes[k] };
      explained.push(entry);
      previous = entry.after;
    }
  } else {
    // Which step took the row numbers away: the first output without them.
    const lost = outputs.findIndex((o, i) => i > 0 && !o.columns.some((c) => c.name === RID));
    if (lost > 0) lostAt = { index: lost - 1, stepId: active[lost - 1].id, title: stepTitle(active[lost - 1]), before: undefined, after: undefined, notes: notes[lost - 1] };
  }
  const empty = isEmpty(value);
  let cause: ExplainedStep | null = null;
  if (traceable && empty) {
    if (sourceValue === undefined) cause = explained.find((s) => s.before === undefined && s.after !== undefined && isEmpty(s.after)) ?? null;
    else if (!isEmpty(sourceValue)) cause = explained.find((s) => isEmpty(s.after) && !isEmpty(s.before)) ?? null;
  }
  let summary: string;
  const sourceLine = traceable ? `row ${(rid as number) + 1} of the starting table` : "";
  if (!finalColumn) summary = `There is no column “${target.column}” in the result.`;
  else if (!traceable) summary = `${target.column} is ${show(value)}${lostAt ? `. I can follow the row only as far as “${lostAt.title}” (step ${lostAt.index + 1}), which combines rows` : ""}.`;
  else if (!empty) {
    const changedBy = explained.filter((s) => (s.before ?? null) !== (s.after ?? null) && s.after !== undefined);
    summary = `${target.column} is ${show(value)}. It comes from ${sourceLine}${sourceValue === undefined ? " (the column is made by a step)" : changedBy.length ? `, where it was ${show(sourceValue)}, and was changed by ${changedBy.map((s) => `“${s.title}” (step ${s.index + 1})`).join(", ")}` : ", and no step changed it"}.`;
  } else if (cause) {
    const said = cause.notes.find((n) => /fail|could not|cannot|empty|not a number|divisor/i.test(n));
    summary = `${target.column} is empty because of “${cause.title}” (step ${cause.index + 1}): ${cause.before === undefined ? "the step made the column and left this cell empty" : `it was ${show(cause.before)} before`}${said ? `. The step said: ${said}` : ""}. The row is ${sourceLine}.`;
  } else summary = `${target.column} is empty in ${sourceLine} already, and no step filled it in.`;
  return { column: target.column, row: target.row, value, empty, sourceRow: traceable ? (rid as number) : null, sourceValue, steps: explained, cause, lostAt, summary };
}
