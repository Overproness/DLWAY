import type { PrepFlowArtifact } from "../serialization";
import { applyPrepFlow } from "../inferencePipelineAdapter";

// Circular import is intentional: this file re-exports adapter utilities with extra validation

export function buildServeTimePreprocessor(
  artifact: { prepFlow?: PrepFlowArtifact; featureNames?: string[] },
): ((rawInput: Record<string, unknown>) => Promise<Record<string, number>>) | null {
  if (!artifact.prepFlow) return null;
  const prepFlow = artifact.prepFlow;
  return async (rawInput: Record<string, unknown>): Promise<Record<string, number>> => {
    const processed = await applyPrepFlow(prepFlow, rawInput);
    // Coerce all values to numbers for the tabular preprocessor
    const result: Record<string, number> = {};
    for (const [k, v] of Object.entries(processed)) {
      result[k] = v != null ? Number(v) : 0;
    }
    return result;
  };
}

export function validatePrepFlowModelCompatibility(
  prepFlow: PrepFlowArtifact,
  artifact: { featureNames?: string[] },
): string[] {
  if (!artifact.featureNames?.length) return [];
  const outputCols = new Set(prepFlow.outputSchema.columns.map(c => c.name));
  const mismatches: string[] = [];
  for (const name of artifact.featureNames) {
    if (!outputCols.has(name)) {
      mismatches.push(`Feature "${name}" expected by model but not in PrepFlow output schema`);
    }
  }
  return mismatches;
}
