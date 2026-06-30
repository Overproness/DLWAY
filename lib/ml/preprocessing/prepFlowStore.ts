import { create } from "zustand";
import type { DatasetSchema, SchemaDriftReport } from "./columnSchema";
import { validatePipeline } from "./columnBindingEngine";
import type { PreprocessingPipeline, PipelineStep, DataFrame, StepValidationResult } from "./types";

interface RunProgress {
  stepIndex: number;
  totalSteps: number;
  stepName: string;
}

interface PrepFlowState {
  pipeline: PreprocessingPipeline | null;
  previewBefore: DataFrame | null;
  previewAfter: DataFrame | null;
  runStatus: "idle" | "running" | "done" | "error";
  runProgress: RunProgress | null;
  runLog: string[];
  activeStepId: string | null;
  inputSchema: DatasetSchema | null;
  bridgeStatus: "idle" | "inferring" | "ready" | "error";
  schemaDrift: SchemaDriftReport | null;
  stepValidation: Record<string, StepValidationResult>;
  staleStepIds: string[];
  autoPreviewPending: boolean;

  setPipeline: (p: PreprocessingPipeline | null) => void;
  addStep: (step: PipelineStep, afterStepId?: string) => void;
  updateStep: (stepId: string, patch: Partial<PipelineStep>) => void;
  removeStep: (stepId: string) => void;
  reorderSteps: (fromIndex: number, toIndex: number) => void;
  toggleStep: (stepId: string) => void;
  setPreview: (before: DataFrame | null, after: DataFrame | null) => void;
  setRunStatus: (s: PrepFlowState["runStatus"]) => void;
  setRunProgress: (p: RunProgress | null) => void;
  appendLog: (msg: string) => void;
  clearLog: () => void;
  setActiveStep: (id: string | null) => void;
  setInputSchema: (schema: DatasetSchema | null) => void;
  setBridgeStatus: (status: PrepFlowState["bridgeStatus"]) => void;
  setSchemaDrift: (report: SchemaDriftReport | null) => void;
  clearSchemaDrift: () => void;
  markStaleSteps: (stepIds: string[]) => void;
  clearStaleSteps: () => void;
  invalidateFittedStates: (stepIds?: string[]) => void;
  validatePipelineAgainstSchema: () => void;
  triggerAutoPreview: () => void;
  clearAutoPreviewPending: () => void;
}

function pipelineWithValidation(
  pipeline: PreprocessingPipeline | null,
  validation: Record<string, StepValidationResult>,
): PreprocessingPipeline | null {
  if (!pipeline) return null;
  return {
    ...pipeline,
    steps: pipeline.steps.map((step) => ({
      ...step,
      columnBinding: validation[step.id]?.binding,
      validationErrors: validation[step.id]?.errors ?? [],
    })),
  };
}

export const usePrepFlowStore = create<PrepFlowState>()((set, get) => ({
  pipeline: null,
  previewBefore: null,
  previewAfter: null,
  runStatus: "idle",
  runProgress: null,
  runLog: [],
  activeStepId: null,
  inputSchema: null,
  bridgeStatus: "idle",
  schemaDrift: null,
  stepValidation: {},
  staleStepIds: [],
  autoPreviewPending: false,

  setPipeline: (p) => {
    const inputSchema = get().inputSchema;
    const stepValidation = validatePipeline(p, inputSchema);
    set({ pipeline: pipelineWithValidation(p, stepValidation), stepValidation });
  },

  addStep: (step, afterStepId) => {
    const existing = get().pipeline;
    const pipeline: PreprocessingPipeline = existing ?? {
      id: crypto.randomUUID(),
      name: "Untitled Pipeline",
      steps: [],
      fittedStates: {},
      version: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    let steps: PipelineStep[];
    if (afterStepId) {
      const idx = pipeline.steps.findIndex(s => s.id === afterStepId);
      steps = idx >= 0
        ? [...pipeline.steps.slice(0, idx + 1), step, ...pipeline.steps.slice(idx + 1)]
        : [...pipeline.steps, step];
    } else {
      steps = [...pipeline.steps, step];
    }
    const next = { ...pipeline, steps, updatedAt: Date.now() };
    const stepValidation = validatePipeline(next, get().inputSchema);
    set({ pipeline: pipelineWithValidation(next, stepValidation), stepValidation });
  },

  updateStep: (stepId, patch) => {
    const pipeline = get().pipeline;
    if (!pipeline) return;
    const steps = pipeline.steps.map(s => s.id === stepId ? { ...s, ...patch } : s);
    // Clear fitted state for updated step so it re-fits on next run
    const fittedStates = { ...pipeline.fittedStates };
    if (patch.params !== undefined || patch.enabled !== undefined) {
      delete fittedStates[stepId];
    }
    const next = { ...pipeline, steps, fittedStates, updatedAt: Date.now() };
    const stepValidation = validatePipeline(next, get().inputSchema);
    set({ pipeline: pipelineWithValidation(next, stepValidation), stepValidation });
  },

  removeStep: (stepId) => {
    const pipeline = get().pipeline;
    if (!pipeline) return;
    const steps = pipeline.steps.filter(s => s.id !== stepId);
    const fittedStates = { ...pipeline.fittedStates };
    delete fittedStates[stepId];
    const next = { ...pipeline, steps, fittedStates, updatedAt: Date.now() };
    const staleStepIds = get().staleStepIds.filter(id => id !== stepId);
    const stepValidation = validatePipeline(next, get().inputSchema);
    set({ pipeline: pipelineWithValidation(next, stepValidation), staleStepIds, stepValidation });
  },

  reorderSteps: (fromIndex, toIndex) => {
    const pipeline = get().pipeline;
    if (!pipeline) return;
    const steps = [...pipeline.steps];
    const [moved] = steps.splice(fromIndex, 1);
    steps.splice(toIndex, 0, moved);
    const next = { ...pipeline, steps, updatedAt: Date.now() };
    const stepValidation = validatePipeline(next, get().inputSchema);
    set({ pipeline: pipelineWithValidation(next, stepValidation), stepValidation });
  },

  toggleStep: (stepId) => {
    const pipeline = get().pipeline;
    if (!pipeline) return;
    const steps = pipeline.steps.map(s => s.id === stepId ? { ...s, enabled: !s.enabled } : s);
    const next = { ...pipeline, steps, updatedAt: Date.now() };
    const stepValidation = validatePipeline(next, get().inputSchema);
    set({ pipeline: pipelineWithValidation(next, stepValidation), stepValidation });
  },

  setPreview: (before, after) => set({ previewBefore: before, previewAfter: after }),
  setRunStatus: (runStatus) => set({ runStatus }),
  setRunProgress: (runProgress) => set({ runProgress }),
  appendLog: (msg) => set(s => ({ runLog: [...s.runLog, msg] })),
  clearLog: () => set({ runLog: [] }),
  setActiveStep: (activeStepId) => set({ activeStepId }),
  setInputSchema: (inputSchema) => {
    const pipeline = get().pipeline;
    const nextPipeline = pipeline && inputSchema
      ? { ...pipeline, inputDatasetId: inputSchema.datasetId, updatedAt: Date.now() }
      : pipeline;
    const stepValidation = validatePipeline(nextPipeline, inputSchema);
    set({
      inputSchema,
      pipeline: pipelineWithValidation(nextPipeline, stepValidation),
      stepValidation,
    });
  },
  setBridgeStatus: (bridgeStatus) => set({ bridgeStatus }),
  setSchemaDrift: (schemaDrift) => set({ schemaDrift }),
  clearSchemaDrift: () => set({ schemaDrift: null }),
  markStaleSteps: (stepIds) => {
    const staleStepIds = Array.from(new Set([...get().staleStepIds, ...stepIds]));
    set({ staleStepIds });
  },
  clearStaleSteps: () => set({ staleStepIds: [] }),
  invalidateFittedStates: (stepIds) => {
    const pipeline = get().pipeline;
    if (!pipeline) return;
    const fittedStates = { ...pipeline.fittedStates };
    if (stepIds?.length) {
      stepIds.forEach((stepId) => delete fittedStates[stepId]);
    } else {
      Object.keys(fittedStates).forEach((stepId) => delete fittedStates[stepId]);
    }
    set({ pipeline: { ...pipeline, fittedStates, updatedAt: Date.now() } });
  },
  validatePipelineAgainstSchema: () => {
    const { pipeline, inputSchema } = get();
    const stepValidation = validatePipeline(pipeline, inputSchema);
    set({ pipeline: pipelineWithValidation(pipeline, stepValidation), stepValidation });
  },
  triggerAutoPreview: () => set({ autoPreviewPending: true }),
  clearAutoPreviewPending: () => set({ autoPreviewPending: false }),
}));
