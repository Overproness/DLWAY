import type { ColumnMeta } from "../../database/types";
import type { PreprocessingPipeline } from "./types";
import { getTransform } from "./registry";

export const PREP_FLOW_FORMAT_VERSION = 1 as const;

export interface PrepFlowArtifact {
  formatVersion: typeof PREP_FLOW_FORMAT_VERSION;
  pipeline: PreprocessingPipeline;
  /** Column schema at the pipeline entry point (before any steps). */
  inputSchema: ColumnMeta[];
  /** Column schema after all steps have been applied. */
  outputSchema: ColumnMeta[];
  sampleRowCount: number;
  fittedAt: string;   // ISO 8601
  /** Set when this artifact is bundled into a ModelArtifactFile. */
  boundModelArtifactId?: string;
}

export function serializePrepFlow(
  pipeline: PreprocessingPipeline,
  inputSchema: ColumnMeta[],
  outputSchema: ColumnMeta[],
  sampleRowCount: number,
): PrepFlowArtifact {
  return {
    formatVersion: PREP_FLOW_FORMAT_VERSION,
    pipeline,
    inputSchema,
    outputSchema,
    sampleRowCount,
    fittedAt: new Date().toISOString(),
  };
}

export function deserializePrepFlow(raw: unknown): PrepFlowArtifact | null {
  if (!isValidPrepFlowArtifact(raw)) return null;
  return raw;
}

export function isValidPrepFlowArtifact(value: unknown): value is PrepFlowArtifact {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    v.formatVersion === PREP_FLOW_FORMAT_VERSION &&
    typeof v.fittedAt === "string" &&
    v.pipeline !== null &&
    typeof v.pipeline === "object" &&
    Array.isArray((v.pipeline as Record<string, unknown>).steps)
  );
}

/**
 * Checks that every step's transformId still exists in the registry.
 * Guards against version drift when transforms are renamed or removed.
 */
export function validatePrepFlowCompatibility(
  artifact: PrepFlowArtifact,
): { ok: boolean; missingTransforms: string[] } {
  const missing: string[] = [];
  for (const step of artifact.pipeline.steps) {
    if (!getTransform(step.transformId)) {
      missing.push(step.transformId);
    }
  }
  return { ok: missing.length === 0, missingTransforms: missing };
}
