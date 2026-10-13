// The score a search improves: which metrics are on offer for a task, which way is better, and how to compute one for a model on validation rows.

import { classificationMetrics, regressionMetrics } from "../metrics";
import { scoreSummary } from "../scoreMetrics";
import { scoreClassicalRecords } from "../classical/score";
import type { ClassicalModelFile } from "../classical/types";
import type { Direction } from "./types";

export type TuneMetric = "accuracy" | "f1_macro" | "roc_auc" | "log_loss" | "rmse" | "mae" | "r2" | "val_loss" | "val_accuracy";

export interface MetricInfo {
  id: TuneMetric;
  label: string;
  direction: Direction;
  task: "classification" | "regression" | "any";
  /** What computes it: a classical model's score on validation rows, or a network's own validation numbers after its last epoch. */
  engine: "classical" | "neural";
  /** One line on when to prefer it. */
  note: string;
}

export const TUNE_METRICS: MetricInfo[] = [
  { id: "roc_auc", label: "ROC-AUC", direction: "maximize", task: "classification", engine: "classical", note: "How well it ranks the classes, whatever the cut-off. A good choice when one class is rare." },
  { id: "f1_macro", label: "F1 (macro)", direction: "maximize", task: "classification", engine: "classical", note: "Balances precision and recall, each class counting equally." },
  { id: "accuracy", label: "Accuracy", direction: "maximize", task: "classification", engine: "classical", note: "The share of rows right. Misleading when one class is much bigger." },
  { id: "log_loss", label: "Log loss", direction: "minimize", task: "classification", engine: "classical", note: "Punishes confident wrong answers; rewards honest probabilities." },
  { id: "rmse", label: "RMSE", direction: "minimize", task: "regression", engine: "classical", note: "Typical size of the error, in the units of the target; large errors count most." },
  { id: "mae", label: "MAE", direction: "minimize", task: "regression", engine: "classical", note: "Average size of the error, in the units of the target." },
  { id: "r2", label: "R²", direction: "maximize", task: "regression", engine: "classical", note: "The share of the target's spread the model explains." },
  { id: "val_loss", label: "Validation loss", direction: "minimize", task: "any", engine: "neural", note: "The loss on the validation rows after the last epoch. Works for every kind of target." },
  { id: "val_accuracy", label: "Validation accuracy", direction: "maximize", task: "classification", engine: "neural", note: "The share of validation rows right after the last epoch." },
];

export const metricInfo = (id: TuneMetric): MetricInfo => TUNE_METRICS.find((m) => m.id === id) as MetricInfo;

export const metricsFor = (task: "classification" | "regression", engine: "classical" | "neural" = "classical"): MetricInfo[] => TUNE_METRICS.filter((m) => m.engine === engine && (m.task === task || m.task === "any"));

export function defaultMetric(task: "classification" | "regression", classCount: number, engine: "classical" | "neural" = "classical"): TuneMetric {
  if (engine === "neural") return "val_loss";
  if (task === "regression") return "rmse";
  return classCount === 2 ? "roc_auc" : "f1_macro";
}

type Row = Record<string, unknown>;

/** A classical model's score on validation rows, or null when it cannot be computed (no rows with a known target, an undefined R²). */
export function scoreModelOn(file: ClassicalModelFile, rows: readonly Row[], metric: TuneMetric): number | null {
  const target = file.targetColumn;
  if (file.task === "regression") {
    const usable = rows.filter((r) => r[target] !== null && r[target] !== undefined && String(r[target]).trim() !== "" && !Number.isNaN(Number(r[target])));
    if (usable.length === 0) return null;
    const result = scoreClassicalRecords(file, usable);
    if (result.task !== "regression") return null;
    const m = regressionMetrics(usable.map((r) => Number(r[target])), result.values);
    return metric === "mae" ? m.mae : metric === "r2" ? m.r2 : m.rmse;
  }
  const classes = file.classes ?? [];
  const usable = rows.filter((r) => classes.includes(String(r[target])));
  if (usable.length === 0) return null;
  const result = scoreClassicalRecords(file, usable);
  if (result.task !== "classification") return null;
  const actual = usable.map((r) => classes.indexOf(String(r[target])));
  if (metric === "accuracy") return classificationMetrics(actual, result.predicted, classes).accuracy;
  if (metric === "f1_macro") return classificationMetrics(actual, result.predicted, classes).macro.f1;
  const scores = scoreSummary(result.probabilities, actual, classes);
  if (metric === "log_loss") return scores.logLoss;
  return classes.length === 2 ? scores.rocAuc.value : scores.rocAuc.macro;
}
