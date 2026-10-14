// A model card: one page that says what a model is, what it was trained on, how well it does and where it should not be trusted — as Markdown, from a saved classical model and the numbers measured on rows it did not train on.

import type { ClassicalModelFile } from "./classical/types";
import type { FairnessReport } from "./evaluation";

export interface ModelCardInput {
  file: ClassicalModelFile;
  /** What the model is for, in a sentence the author writes. */
  intendedUse?: string;
  /** Where the training rows came from. */
  dataset?: { name: string; rows?: number; description?: string };
  /** Numbers measured on rows the model did not train on, by name: { "ROC AUC": 0.85, "Recall (churn)": 0.31 }. */
  metrics: Record<string, number | null>;
  /** The rows those numbers were measured on. */
  evaluatedOn?: string;
  fairness?: { column: string; report: FairnessReport };
  limitations?: string[];
  trainedAt?: string;
}

const num = (v: number | null): string => (v === null ? "–" : Math.abs(v) >= 1000 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(4));

export function buildModelCard(input: ModelCardInput): string {
  const { file } = input;
  const out: string[] = [];
  out.push(`# Model card: ${file.name}`, "");
  out.push(`- **Algorithm:** ${file.algorithm.replace(/_/g, " ")}`);
  out.push(`- **Task:** ${file.task}${file.classes ? ` (${file.classes.join(" / ")})` : ""}`);
  out.push(`- **Target:** ${file.targetColumn}`);
  out.push(`- **Trained on:** ${input.dataset ? `${input.dataset.name}${input.dataset.rows !== undefined ? `, ${input.dataset.rows.toLocaleString()} rows` : `, ${file.trainRows.toLocaleString()} train rows`}` : `${file.trainRows.toLocaleString()} train rows`}`);
  out.push(`- **Seed:** ${file.seed}`);
  if (input.trainedAt) out.push(`- **Trained:** ${input.trainedAt}`);
  out.push("");
  out.push("## Intended use", "", input.intendedUse ?? "Not stated.", "");
  out.push("## Inputs", "", `The model reads ${file.encoding.headers.length} columns: ${file.encoding.headers.join(", ")}.`, "");
  const importance = [...(file.featureImportance ?? [])].sort((a, b) => b.importance - a.importance);
  if (importance.length > 0) {
    out.push("### What it relies on", "", "| Feature | Importance |", "|---|---|");
    for (const f of importance.slice(0, 10)) out.push(`| ${f.feature} | ${num(f.importance)} |`);
    out.push("");
  }
  out.push("## How well it does", "");
  if (input.evaluatedOn) out.push(`Measured on ${input.evaluatedOn}.`, "");
  out.push("| Measure | Value |", "|---|---|");
  for (const [name, value] of Object.entries(input.metrics)) out.push(`| ${name} | ${num(value)} |`);
  out.push("");
  if (input.fairness) {
    const { report } = input.fairness;
    out.push(`## Fairness across ${input.fairness.column}`, "", "| Group | Rows | Called positive | Recall | False alarms |", "|---|---|---|---|---|");
    for (const g of report.groups) out.push(`| ${g.group} | ${g.rows.toLocaleString()} | ${num(g.selectionRate)} | ${num(g.truePositiveRate)} | ${num(g.falsePositiveRate)} |`);
    out.push("", `Largest gap in the share called positive: ${num(report.demographicParityDifference)}; lowest-to-highest ratio ${num(report.disparateImpactRatio)}${report.disparateImpactRatio !== null && report.disparateImpactRatio < 0.8 ? " (below the four-fifths rule of thumb)" : ""}.`, "");
  }
  out.push("## Limitations", "");
  for (const l of input.limitations?.length ? input.limitations : ["Not stated."]) out.push(`- ${l}`);
  out.push("");
  return out.join("\n");
}
