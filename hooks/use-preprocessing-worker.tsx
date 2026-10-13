"use client";
import { useEffect, useRef, useState, useCallback } from "react";
import type { PreprocessingPipeline, DataFrame, PipelineStep } from "../lib/ml/preprocessing/types";
import { serializeDataFrame, deserializeDataFrame, getTransferables } from "../lib/ml/preprocessing/types";
import type { DatasetSchema } from "../lib/ml/preprocessing/columnSchema";
import type { WorkerRequest, WorkerResponse, WorkerResultData, TransformStepResultData } from "../lib/ml/preprocessing/workerProtocol";
import { usePrepFlowStore } from "../lib/ml/preprocessing/prepFlowStore";

type SchemaInferenceResult = { schema: DatasetSchema; frame: DataFrame };
type PendingResult = WorkerResultData | SchemaInferenceResult | TransformStepResultData;
type PendingEntry = { resolve: (d: PendingResult) => void; reject: (e: Error) => void };

export function usePreprocessingWorker() {
  const workerRef = useRef<Worker | null>(null);
  const [ready, setReady] = useState(false);
  const pendingRef = useRef<Map<string, PendingEntry>>(new Map());

  useEffect(() => {
    const w = new Worker(
      new URL("../lib/ml/preprocessing/worker-entry", import.meta.url),
    );
    workerRef.current = w;

    w.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      if (msg.type === "ready") { setReady(true); return; }
      if (msg.type === "result") {
        // Deserialize the data frame from the worker result
        const data = { ...msg.data, dataFrame: msg.data.dataFrame };
        pendingRef.current.get(msg.id)?.resolve(data);
        pendingRef.current.delete(msg.id);
      } else if (msg.type === "fitted-step") {
        const entry = pendingRef.current.get(msg.id);
        if (entry) {
          entry.resolve({ pipeline: null as unknown as PreprocessingPipeline, dataFrame: null as unknown as ReturnType<typeof serializeDataFrame>, diagnostics: [], fittedState: msg.fittedState });
          pendingRef.current.delete(msg.id);
        }
      } else if (msg.type === "schema-inferred") {
        const entry = pendingRef.current.get(msg.id);
        if (entry) {
          entry.resolve({ schema: msg.schema, frame: deserializeDataFrame(msg.frame) });
          pendingRef.current.delete(msg.id);
        }
      } else if (msg.type === "transform-step-result") {
        pendingRef.current.get(msg.id)?.resolve(msg.data);
        pendingRef.current.delete(msg.id);
      } else if (msg.type === "error") {
        pendingRef.current.get(msg.id)?.reject(new Error(msg.text));
        pendingRef.current.delete(msg.id);
      } else if (msg.type === "progress") {
        usePrepFlowStore.getState().setRunProgress({ stepIndex: msg.stepIndex, totalSteps: msg.totalSteps, stepName: msg.stepName });
      }
    };

    w.onerror = (err) => {
      for (const [, entry] of pendingRef.current) {
        entry.reject(new Error(`Worker error: ${err.message}`));
      }
      pendingRef.current.clear();
    };

    return () => { w.terminate(); workerRef.current = null; setReady(false); };
  }, []);

  const send = useCallback(
    (req: WorkerRequest | Omit<WorkerRequest, "id">, transferables?: Transferable[]): Promise<PendingResult> => {
      return new Promise((resolve, reject) => {
        if (!workerRef.current) { reject(new Error("Worker not initialized")); return; }
        const id = "id" in req ? req.id : crypto.randomUUID();
        pendingRef.current.set(id, { resolve, reject });
        const msg = { ...req, id };
        if (transferables?.length) {
          workerRef.current.postMessage(msg, transferables);
        } else {
          workerRef.current.postMessage(msg);
        }
      });
    }, []);

  const fitTransform = useCallback(
    (pipeline: PreprocessingPipeline, df: DataFrame): Promise<WorkerResultData> => {
      const sdf = serializeDataFrame(df);
      return send({ type: "fit-transform", pipeline, dataFrame: sdf }, getTransferables(sdf) as Transferable[]) as Promise<WorkerResultData>;
    }, [send],
  );

  const transformOnly = useCallback(
    (pipeline: PreprocessingPipeline, df: DataFrame): Promise<WorkerResultData> => {
      const sdf = serializeDataFrame(df);
      return send({ type: "transform-only", pipeline, dataFrame: sdf }, getTransferables(sdf) as Transferable[]) as Promise<WorkerResultData>;
    }, [send],
  );

  const fitStep = useCallback(
    (pipeline: PreprocessingPipeline, step: PipelineStep, df: DataFrame): Promise<WorkerResultData> => {
      const sdf = serializeDataFrame(df);
      return send({ type: "fit-step", pipeline, step, dataFrame: sdf }, getTransferables(sdf) as Transferable[]) as Promise<WorkerResultData>;
    }, [send],
  );

  // Runs ONE transform (not a whole pipeline) off the main thread — the piece that makes a
  // workerRequired:true transform's own claim genuinely true. See workerProtocol.ts's own
  // "run-transform-step" comment for why this calls the transform directly rather than routing
  // through fitTransform/fitStep's PipelineRunner-based paths.
  const runTransformStep = useCallback(
    (transformId: string, df: DataFrame, params: Record<string, unknown>, fitDf?: DataFrame): Promise<TransformStepResultData> => {
      const sdf = serializeDataFrame(df);
      const fitSdf = fitDf ? serializeDataFrame(fitDf) : undefined;
      return send({ type: "run-transform-step", transformId, params, dataFrame: sdf, ...(fitSdf ? { fitDataFrame: fitSdf } : {}) }, [...getTransferables(sdf), ...(fitSdf ? getTransferables(fitSdf) : [])] as Transferable[]) as Promise<TransformStepResultData>;
    }, [send],
  );

  const inferDatasetSchema = useCallback(
    (
      datasetId: string,
      datasetName: string,
      headers: string[],
      rows: (string | number | boolean | null)[][],
      sourceKind: "file" | "databaseQuery",
    ): Promise<SchemaInferenceResult> => {
      return send({
        type: "infer-schema",
        datasetId,
        datasetName,
        headers,
        rows,
        sourceKind,
      }) as Promise<SchemaInferenceResult>;
    },
    [send],
  );

  const cancel = useCallback((id: string) => {
    workerRef.current?.postMessage({ type: "cancel", id });
    pendingRef.current.get(id)?.reject(new Error("Cancelled"));
    pendingRef.current.delete(id);
  }, []);

  return { ready, fitTransform, transformOnly, fitStep, runTransformStep, inferSchema: inferDatasetSchema, cancel };
}
