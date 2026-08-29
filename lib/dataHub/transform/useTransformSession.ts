"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PipelineRunner } from "../../ml/preprocessing/pipeline";
import type { DataFrame, PreprocessingPipeline } from "../../ml/preprocessing/types";
import * as Session from "./session";
import type { TransformSession } from "./session";
import { compileSteps, type CompileStepsResult } from "./compileSql";

const DEBOUNCE_MS = 200;

export interface UseTransformSessionResult {
  session: TransformSession;
  /** The live-fitted preview DataFrame for the current step prefix — null until the first fit
   *  resolves (or forever, if baseSampleDf itself is null). */
  previewDf: DataFrame | null;
  previewLog: string[];
  previewError: string | null;
  isPreviewLoading: boolean;
  /** compileSteps() over the same prefix previewDf reflects — drives the fold indicator. */
  folding: CompileStepsResult;
  addStep(transformId: string, params: Record<string, unknown>, options?: { label?: string; atIndex?: number }): string;
  removeStep(stepId: string): void;
  moveStep(stepId: string, toIndex: number): void;
  toggleStepEnabled(stepId: string): void;
  updateStepParams(stepId: string, params: Record<string, unknown>): void;
  renameStep(stepId: string, label: string): void;
  setPreviewAtStep(index: number | null): void;
  setPreviewMode(mode: TransformSession["previewMode"]): void;
}

/** Wires session.ts's pure state machine into React state, plus the plan's preview loop: on any
 *  session change, debounce 200ms then PipelineRunner.fitTransform(pipelineUpToPreview(session),
 *  baseSampleDf). A late-resolving fit whose pipeline has since changed again is detected via a
 *  ref (not setSession's updater — that's for computing next state, not running side effects)
 *  and its result is discarded rather than applied.
 *
 *  `baseTableSql` is only used to compute the fold indicator (compileSteps is pure/instant, no
 *  network); actually *running* the folded SQL is executeRecipe's job at Apply time, not this
 *  hook's — the live preview always runs in JS against the sample, matching the plan's preview
 *  loop exactly ("PipelineRunner.fitTransform(pipelineUpTo(previewAtStep), sampleDf)"). */
export function useTransformSession(
  initial: { recipeId: string; datasetId: string; baseVersionId: string; pipeline?: PreprocessingPipeline },
  baseSampleDf: DataFrame | null,
  baseTableSql: string,
): UseTransformSessionResult {
  const [session, setSession] = useState<TransformSession>(() => Session.createSession(initial));
  const [previewDf, setPreviewDf] = useState<DataFrame | null>(null);
  const [previewLog, setPreviewLog] = useState<string[]>([]);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);

  // Mirrors the latest session for the debounced effect's async callbacks to read — assigned in
  // an effect (post-render), not the render body itself: React Compiler's react-hooks/refs rule
  // flags an unconditional ref write during render as unsafe, even for this "always up to date"
  // pattern. Ordering relative to the preview effect below doesn't matter: this ref only needs to
  // be correct by the time an async callback reads it, long after every effect from the
  // triggering commit has already run.
  const sessionRef = useRef(session);
  useEffect(() => {
    sessionRef.current = session;
  });

  const folding = compileSteps(Session.pipelineUpToPreview(session), baseTableSql);

  useEffect(() => {
    if (!baseSampleDf) return;
    const versionAtStart = session.pipeline.version;

    const timer = setTimeout(() => {
      // Loading state flips only once the debounce window elapses and a fit actually starts —
      // deferred into the timer callback, not called synchronously here at the top of the effect
      // body, which react-hooks/set-state-in-effect flags as risking cascading renders.
      setIsPreviewLoading(true);
      const prefix = Session.pipelineUpToPreview(session);
      const prefixPipeline: PreprocessingPipeline = { ...session.pipeline, steps: prefix };
      PipelineRunner.fitTransform(prefixPipeline, baseSampleDf)
        .then((result) => {
          if (sessionRef.current.pipeline.version !== versionAtStart) return; // superseded
          setPreviewDf(result.df);
          setPreviewLog(result.log);
          setPreviewError(null);
          setSession((current) => Session.markClean(current, prefix.length));
        })
        .catch((err: unknown) => {
          if (sessionRef.current.pipeline.version !== versionAtStart) return;
          setPreviewError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (sessionRef.current.pipeline.version === versionAtStart) setIsPreviewLoading(false);
        });
    }, DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [session, baseSampleDf]);

  const addStep = useCallback<UseTransformSessionResult["addStep"]>((transformId, params, options) => {
    let newStepId = "";
    setSession((current) => {
      const { session: next, stepId } = Session.addStep(current, transformId, params, options);
      newStepId = stepId;
      return next;
    });
    return newStepId;
  }, []);

  const removeStep = useCallback((stepId: string) => {
    setSession((current) => Session.removeStep(current, stepId));
  }, []);

  const moveStep = useCallback((stepId: string, toIndex: number) => {
    setSession((current) => Session.moveStep(current, stepId, toIndex));
  }, []);

  const toggleStepEnabled = useCallback((stepId: string) => {
    setSession((current) => Session.toggleStepEnabled(current, stepId));
  }, []);

  const updateStepParams = useCallback((stepId: string, params: Record<string, unknown>) => {
    setSession((current) => Session.updateStepParams(current, stepId, params));
  }, []);

  const renameStep = useCallback((stepId: string, label: string) => {
    setSession((current) => Session.renameStep(current, stepId, label));
  }, []);

  const setPreviewAtStep = useCallback((index: number | null) => {
    setSession((current) => Session.setPreviewAtStep(current, index));
  }, []);

  const setPreviewMode = useCallback((mode: TransformSession["previewMode"]) => {
    setSession((current) => Session.setPreviewMode(current, mode));
  }, []);

  return {
    session,
    previewDf,
    previewLog,
    previewError,
    isPreviewLoading,
    folding,
    addStep,
    removeStep,
    moveStep,
    toggleStepEnabled,
    updateStepParams,
    renameStep,
    setPreviewAtStep,
    setPreviewMode,
  };
}
