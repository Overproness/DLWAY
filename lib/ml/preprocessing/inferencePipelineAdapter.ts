// Import transforms barrel to ensure all transforms are registered at inference time
import "./transforms/index";

import type { PrepFlowArtifact } from "./serialization";
import type { DataFrame } from "./types";
import { PipelineRunner } from "./pipeline";
import { dfFromRecords, dfToRecords } from "./types";

export function applyPrepFlow(
  artifact: PrepFlowArtifact,
  values: Record<string, unknown>,
): Record<string, unknown> {
  const df: DataFrame = dfFromRecords([values]);
  const { df: out } = PipelineRunner.transform(artifact.pipeline, df);
  return dfToRecords(out)[0] ?? {};
}

export function applyPrepFlowBatch(
  artifact: PrepFlowArtifact,
  rows: Record<string, unknown>[],
): Record<string, unknown>[] {
  if (rows.length === 0) return [];
  const df: DataFrame = dfFromRecords(rows);
  const { df: out } = PipelineRunner.transform(artifact.pipeline, df);
  return dfToRecords(out);
}
