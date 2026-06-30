import { create } from "zustand";
import type { PreprocessingPipeline, PipelineStep, DataFrame } from "./types";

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
}

export const usePrepFlowStore = create<PrepFlowState>()((set, get) => ({
  pipeline: null,
  previewBefore: null,
  previewAfter: null,
  runStatus: "idle",
  runProgress: null,
  runLog: [],
  activeStepId: null,

  setPipeline: (p) => set({ pipeline: p }),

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
    set({ pipeline: { ...pipeline, steps, updatedAt: Date.now() } });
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
    set({ pipeline: { ...pipeline, steps, fittedStates, updatedAt: Date.now() } });
  },

  removeStep: (stepId) => {
    const pipeline = get().pipeline;
    if (!pipeline) return;
    const steps = pipeline.steps.filter(s => s.id !== stepId);
    const fittedStates = { ...pipeline.fittedStates };
    delete fittedStates[stepId];
    set({ pipeline: { ...pipeline, steps, fittedStates, updatedAt: Date.now() } });
  },

  reorderSteps: (fromIndex, toIndex) => {
    const pipeline = get().pipeline;
    if (!pipeline) return;
    const steps = [...pipeline.steps];
    const [moved] = steps.splice(fromIndex, 1);
    steps.splice(toIndex, 0, moved);
    set({ pipeline: { ...pipeline, steps, updatedAt: Date.now() } });
  },

  toggleStep: (stepId) => {
    const pipeline = get().pipeline;
    if (!pipeline) return;
    const steps = pipeline.steps.map(s => s.id === stepId ? { ...s, enabled: !s.enabled } : s);
    set({ pipeline: { ...pipeline, steps, updatedAt: Date.now() } });
  },

  setPreview: (before, after) => set({ previewBefore: before, previewAfter: after }),
  setRunStatus: (runStatus) => set({ runStatus }),
  setRunProgress: (runProgress) => set({ runProgress }),
  appendLog: (msg) => set(s => ({ runLog: [...s.runLog, msg] })),
  clearLog: () => set({ runLog: [] }),
  setActiveStep: (activeStepId) => set({ activeStepId }),
}));
