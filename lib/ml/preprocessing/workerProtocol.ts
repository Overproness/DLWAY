import type { DatasetSchema } from "./columnSchema";
import type { PreprocessingPipeline, PipelineStep, SerializedDataFrame, FittedStepState } from "./types";

export interface InferSchemaRequest {
  type: "infer-schema";
  id: string;
  datasetId: string;
  datasetName: string;
  headers: string[];
  rows: (string | number | boolean | null)[][];
  sourceKind: "file" | "databaseQuery";
}

export interface InferSchemaResponse {
  type: "schema-inferred";
  id: string;
  schema: DatasetSchema;
  frame: SerializedDataFrame;
}

// ── Main thread → Worker ──────────────────────────────────────────────────────

export type WorkerRequest =
  | {
      type: "fit-transform";
      id: string;
      pipeline: PreprocessingPipeline;
      dataFrame: SerializedDataFrame;
    }
  | {
      type: "transform-only";
      id: string;
      pipeline: PreprocessingPipeline;
      dataFrame: SerializedDataFrame;
    }
  | {
      type: "fit-step";
      id: string;
      step: PipelineStep;
      pipeline: PreprocessingPipeline;   // for context (targetColumn, etc.)
      dataFrame: SerializedDataFrame;
    }
  | {
      type: "cancel";
      id: string;
    }
  | InferSchemaRequest;

// ── Worker → Main thread ──────────────────────────────────────────────────────

export interface WorkerResultData {
  pipeline: PreprocessingPipeline;
  dataFrame: SerializedDataFrame;
  diagnostics: string[];
  fittedState?: FittedStepState;
}

export type WorkerResponse =
  | { type: "ready" }
  | { type: "result"; id: string; data: WorkerResultData }
  | { type: "fitted-step"; id: string; fittedState: FittedStepState }
  | { type: "progress"; id: string; stepIndex: number; totalSteps: number; stepName: string }
  | { type: "error"; id: string; text: string }
  | InferSchemaResponse;
