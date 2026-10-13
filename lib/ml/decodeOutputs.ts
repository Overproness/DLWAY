// Turning a model's output rows into something to show, for the Deployment playground. Pure functions with no
// TF.js in them, built on lib/ml/predictions.ts, which Evaluate and Batch-predict already read model outputs
// with, so the playground and those steps can never disagree about what a row means.
//
// The exported page (lib/ml/standaloneExport.ts) carries its own copy of this logic as page script, because a
// downloaded file cannot import it. __tests__/lib/ml/standaloneExport.test.ts runs the page's copy against
// these functions on the same rows.

import type { ModelHeadInfo } from "./modelArtifact";
import { decodeClassification, rowMatchesClasses } from "./predictions";

export interface ClassificationResult {
  label: string;
  score: number;
}

/** What one output of a model with several outputs predicted. */
export interface HeadResult {
  name: string;
  targetColumn: string;
  taskType: ModelHeadInfo["taskType"];
  /** Every class with its probability, most likely first. A classification or binary output. */
  classification?: ClassificationResult[];
  /** A regression output's value. */
  regression?: number;
  raw: number[];
}

/**
 * Every class with its probability, most likely first.
 *
 * A single sigmoid unit is a binary model: its value is the probability of the second class, so the first gets
 * the rest. Without the class names (or with the wrong number of them) the classes are called class_0, class_1…
 */
export function classificationScores(row: number[], classNames?: string[]): ClassificationResult[] {
  const known = classNames && classNames.length >= 2 && rowMatchesClasses(row, classNames) ? classNames : null;
  const labels = known ?? (row.length === 1 ? ["class_0", "class_1"] : row.map((_, i) => `class_${i}`));
  const probabilities = row.length === 1 ? decodeClassification(row, labels).probabilities : row;
  return labels.map((label, i) => ({ label, score: probabilities[i] })).sort((a, b) => b.score - a.score);
}

/** One output of a multi-output model, read the way its head says to. */
export function formatHeadResult(head: ModelHeadInfo, row: number[]): HeadResult {
  const base = { name: head.name, targetColumn: head.targetColumn, taskType: head.taskType, raw: row };
  return head.taskType === "regression"
    ? { ...base, regression: row[0] ?? 0 }
    : { ...base, classification: classificationScores(row, head.classNames) };
}
