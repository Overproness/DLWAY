// Pure state machine for the Transform window — no React, no store, no I/O. Every function takes
// a TransformSession and returns a new one; nothing here mutates its input. UI/store wiring
// (chunk 9's remaining work) is a thin layer on top of this, not intertwined with it.

import type { PipelineStep, PreprocessingPipeline } from "../../ml/preprocessing/types";

export interface TransformSession {
  recipeId: string;
  datasetId: string;
  baseVersionId: string;
  /** Reused as-is — the same shape PrepFlow already fits/runs via PipelineRunner. */
  pipeline: PreprocessingPipeline;
  /** Time-travel cursor: preview as of this step index. null = the last *enabled* step. */
  previewAtStep: number | null;
  previewMode: "sample" | "full";
  /** Matches artboard 11a's stated preview size. */
  sampleRows: number;
  /** Earliest step index whose fitted output is stale and needs re-running. steps.length means
   *  "nothing dirty" (there is no step at that index). */
  dirtyFromStep: number;
}

const DEFAULT_SAMPLE_ROWS = 10_000;

function now(): number {
  return Date.now();
}

function genStepId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `step-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function createSession(input: {
  recipeId: string;
  datasetId: string;
  baseVersionId: string;
  pipeline?: PreprocessingPipeline;
  sampleRows?: number;
}): TransformSession {
  const pipeline: PreprocessingPipeline = input.pipeline ?? {
    id: input.recipeId,
    name: "Untitled recipe",
    steps: [],
    fittedStates: {},
    version: 1,
    createdAt: now(),
    updatedAt: now(),
  };
  return {
    recipeId: input.recipeId,
    datasetId: input.datasetId,
    baseVersionId: input.baseVersionId,
    pipeline,
    previewAtStep: null,
    previewMode: "sample",
    sampleRows: input.sampleRows ?? DEFAULT_SAMPLE_ROWS,
    dirtyFromStep: pipeline.steps.length,
  };
}

function lastEnabledIndex(steps: PipelineStep[]): number {
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i].enabled) return i;
  }
  return -1;
}

function withPipeline(session: TransformSession, steps: PipelineStep[], dirtyFrom: number): TransformSession {
  return {
    ...session,
    pipeline: { ...session.pipeline, steps, version: session.pipeline.version + 1, updatedAt: now() },
    dirtyFromStep: Math.min(session.dirtyFromStep, dirtyFrom),
  };
}

function findIndex(steps: PipelineStep[], stepId: string): number {
  return steps.findIndex((s) => s.id === stepId);
}

/** Appends (or inserts at `atIndex`) a new step. Returns the id so the caller can immediately
 *  select/focus it without a second lookup. */
export function addStep(
  session: TransformSession,
  transformId: string,
  params: Record<string, unknown>,
  options?: { label?: string; atIndex?: number },
): { session: TransformSession; stepId: string } {
  const step: PipelineStep = {
    id: genStepId(),
    transformId,
    params,
    enabled: true,
    ...(options?.label ? { label: options.label } : {}),
  };
  const steps = [...session.pipeline.steps];
  const insertAt = options?.atIndex ?? steps.length;
  steps.splice(insertAt, 0, step);
  return { session: withPipeline(session, steps, insertAt), stepId: step.id };
}

export function removeStep(session: TransformSession, stepId: string): TransformSession {
  const idx = findIndex(session.pipeline.steps, stepId);
  if (idx < 0) return session;
  const steps = session.pipeline.steps.filter((s) => s.id !== stepId);
  const fittedStates = { ...session.pipeline.fittedStates };
  delete fittedStates[stepId];
  const withoutStep = withPipeline(session, steps, idx);
  // previewAtStep is a plain index into the (now-shorter) array; clamp so it never points past
  // the end, and falls back to "last enabled step" (null) if the array is now empty.
  const clampedPreview = withoutStep.previewAtStep === null ? null : Math.min(withoutStep.previewAtStep, steps.length - 1);
  const previewAtStep = clampedPreview !== null && clampedPreview < 0 ? null : clampedPreview;
  return { ...withoutStep, pipeline: { ...withoutStep.pipeline, fittedStates }, previewAtStep };
}

/** Moves the step to `toIndex` (clamped to the valid range). Dirty-marks from the earlier of the
 *  two positions, since everything between them changes its upstream input. */
export function moveStep(session: TransformSession, stepId: string, toIndex: number): TransformSession {
  const steps = [...session.pipeline.steps];
  const fromIndex = findIndex(steps, stepId);
  if (fromIndex < 0) return session;
  const clamped = Math.max(0, Math.min(toIndex, steps.length - 1));
  if (clamped === fromIndex) return session;
  const [moved] = steps.splice(fromIndex, 1);
  steps.splice(clamped, 0, moved);
  return withPipeline(session, steps, Math.min(fromIndex, clamped));
}

export function toggleStepEnabled(session: TransformSession, stepId: string): TransformSession {
  const idx = findIndex(session.pipeline.steps, stepId);
  if (idx < 0) return session;
  const steps = session.pipeline.steps.map((s) => (s.id === stepId ? { ...s, enabled: !s.enabled } : s));
  return withPipeline(session, steps, idx);
}

export function updateStepParams(session: TransformSession, stepId: string, params: Record<string, unknown>): TransformSession {
  const idx = findIndex(session.pipeline.steps, stepId);
  if (idx < 0) return session;
  const steps = session.pipeline.steps.map((s) => (s.id === stepId ? { ...s, params: { ...s.params, ...params } } : s));
  return withPipeline(session, steps, idx);
}

export function renameStep(session: TransformSession, stepId: string, label: string): TransformSession {
  const idx = findIndex(session.pipeline.steps, stepId);
  if (idx < 0) return session;
  const steps = session.pipeline.steps.map((s) => (s.id === stepId ? { ...s, label } : s));
  // A label is display-only — it doesn't change what any step computes, so this alone doesn't
  // need a re-fit.
  return { ...session, pipeline: { ...session.pipeline, steps, version: session.pipeline.version + 1, updatedAt: now() } };
}

/** Sets the time-travel cursor. Clamped into range; null (the default) always means "last
 *  enabled step", which stays correct automatically as steps are added/removed. */
export function setPreviewAtStep(session: TransformSession, index: number | null): TransformSession {
  if (index === null) return { ...session, previewAtStep: null };
  const clamped = Math.max(0, Math.min(index, session.pipeline.steps.length - 1));
  return { ...session, previewAtStep: clamped };
}

export function setPreviewMode(session: TransformSession, mode: TransformSession["previewMode"]): TransformSession {
  return { ...session, previewMode: mode };
}

export function setSampleRows(session: TransformSession, sampleRows: number): TransformSession {
  return { ...session, sampleRows: Math.max(1, Math.trunc(sampleRows)) };
}

/** The step prefix to actually run for the current preview position — steps.slice(0, idx + 1),
 *  per the plan ("no extra machinery"). Disabled steps stay in the prefix (PipelineRunner itself
 *  skips them) so their position in the list is preserved for re-enabling. */
export function pipelineUpToPreview(session: TransformSession): PipelineStep[] {
  const idx = session.previewAtStep ?? lastEnabledIndex(session.pipeline.steps);
  if (idx < 0) return [];
  return session.pipeline.steps.slice(0, idx + 1);
}

/** Call after a successful re-fit (PipelineRunner.fitTransform resolved) to clear the dirty
 *  marker for the steps it covered. This trusts the caller to have already checked the fit is
 *  still current — compare `session.pipeline.version` at fit-start vs. fit-resolution time, and
 *  discard (don't call this) a result computed against a version that's since changed. Baking
 *  that check in here would need the fit's *own* starting version threaded through, which the
 *  caller already has for free and this function doesn't. */
export function markClean(session: TransformSession, fittedThroughStepCount: number): TransformSession {
  return { ...session, dirtyFromStep: fittedThroughStepCount };
}

export function isDirty(session: TransformSession): boolean {
  return session.dirtyFromStep < session.pipeline.steps.length;
}
