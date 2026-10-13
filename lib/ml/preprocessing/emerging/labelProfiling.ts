import type { PreprocessingPipeline, DataFrame } from "../types";
import { PipelineRunner } from "../pipeline";

export interface LabelIssue {
  rowIndex: number;
  trueLabel: string;
  suggestedLabel: string;
  qualityScore: number;
}

export interface LabelIssueSummary {
  issueCount: number;
  affectedClasses: string[];
  topIssues: LabelIssue[];
}

export async function extractLabelIssueSummary(
  pipeline: PreprocessingPipeline,
  df: DataFrame,
  topK = 20,
): Promise<LabelIssueSummary> {
  // Find the label noise diagnostics step in the pipeline
  const noiseStep = pipeline.steps.find(s => s.transformId === "label-noise-diagnostics" && s.enabled);
  if (!noiseStep) {
    return { issueCount: 0, affectedClasses: [], topIssues: [] };
  }

  // Run transform-only to get the output with quality scores
  const { df: out } = await PipelineRunner.transform(pipeline, df);

  const qualityCol = out.columns.find(c => c.name === "label_quality_score");
  const issueCol = out.columns.find(c => c.name === "is_label_issue");
  const labelColName = noiseStep.params["labelColumn"] as string | undefined;
  const labelCol = labelColName ? out.columns.find(c => c.name === labelColName) : null;

  if (!qualityCol || !issueCol) {
    return { issueCount: 0, affectedClasses: [], topIssues: [] };
  }

  const issues: LabelIssue[] = [];
  const affectedClassSet = new Set<string>();

  for (let i = 0; i < out.rowCount; i++) {
    if (issueCol.values[i] !== true) continue;
    const trueLabel = labelCol ? String(labelCol.values[i] ?? "?") : "?";
    affectedClassSet.add(trueLabel);
    issues.push({
      rowIndex: i,
      trueLabel,
      suggestedLabel: "?",  // Confident learning doesn't always give a suggested label
      qualityScore: typeof qualityCol.values[i] === "number" ? qualityCol.values[i] as number : 0,
    });
  }

  issues.sort((a, b) => a.qualityScore - b.qualityScore);

  return {
    issueCount: issues.length,
    affectedClasses: Array.from(affectedClassSet),
    topIssues: issues.slice(0, topK),
  };
}
