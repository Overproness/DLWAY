  "use client";

  import { useEffect, useRef } from "react";
  import type { DataSource, ParsedDataset } from "@/lib/dataHub/types";
  import { useAccountStore } from "@/lib/account-store";
  import { bridgeToDataFrame } from "@/lib/ml/preprocessing/dataframeBridge";
  import { LARGE_DATASET_THRESHOLD } from "@/lib/ml/preprocessing/constants";
  import { staleStepsForDrift } from "@/lib/ml/preprocessing/columnBindingEngine";
  import { usePrepFlowStore } from "@/lib/ml/preprocessing/prepFlowStore";
  import {
    detectSchemaDrift,
    inferSchema,
  } from "@/lib/ml/preprocessing/schemaInference";
  import { usePreprocessingWorker } from "@/hooks/use-preprocessing-worker";
  import { openCursorForSource } from "@/lib/dataHub/cursor";

  function parsedFromSource(source: DataSource): ParsedDataset {
    if (source.access !== "inline")
      return { headers: source.headers ?? [], rows: [] };
    return (
      source.parsed ?? { headers: source.headers ?? [], rows: source.rows ?? [] }
    );
  }

  function datasetFingerprint(source: DataSource, parsed: ParsedDataset): string {
    const sample = parsed.rows.slice(0, 25);
    return JSON.stringify({
      id: source.id,
      name: source.name,
      sourceKind: source.sourceKind,
      headers: parsed.headers,
      rowCount: parsed.rows.length,
      sample,
    });
  }

  interface UseDatasetBridgeOptions {
    onSampleLoaded?: (datasetId: string, parsed: ParsedDataset) => void;
  }

  export function useDatasetBridge(
    activeDataset: DataSource | null,
    options: UseDatasetBridgeOptions = {},
  ) {
    const { ready, inferSchema: inferSchemaInWorker } = usePreprocessingWorker();
    const { onSampleLoaded } = options;
    const lastFingerprintRef = useRef<string | null>(null);

    useEffect(() => {
      let cancelled = false;
      const timeoutId = window.setTimeout(() => {
        if (!cancelled) void run();
      }, 200);

      async function fetchDatabaseSample(source: DataSource): Promise<boolean> {
        if (source.access !== "inline") return false;
        if (
          !source.queryBacked ||
          source.parsed ||
          source.rows?.length ||
          !source.connectionId ||
          !source.tableRef
        ) {
          return false;
        }
        if (
          !source.queryBacked ||
          source.parsed ||
          source.rows?.length ||
          !source.connectionId ||
          !source.tableRef
        ) {
          return false;
        }

        const store = usePrepFlowStore.getState();
        store.setBridgeStatus("inferring");
        try {
          const token = await useAccountStore.getState().getValidToken();
          if (!token)
            throw new Error("Sign in is required to fetch a database preview.");
          const response = await fetch(
            `/api/studio/database/connections/${source.connectionId}/preview`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                tableRef: source.tableRef,
                limit: 5000,
                format: "json",
              }),
            },
          );
          if (!response.ok)
            throw new Error(`Preview request failed with ${response.status}`);
          const result = (await response.json()) as ParsedDataset;
          onSampleLoaded?.(source.id, {
            headers: result.headers,
            rows: result.rows,
          });
          return true;
        } catch (error) {
          store.setBridgeStatus("error");
          store.appendLog(`Failed to fetch database preview: ${String(error)}`);
          return true;
        }
      }

      async function bridgeDataset(source: DataSource) {
        const store = usePrepFlowStore.getState();
        if (source.access === "cursor") {
          store.setBridgeStatus("inferring");
          try {
            const cursor = await openCursorForSource(source); // wraps openCursor() from cursor.ts
            const sampleRows = await cursor.getSampleRows(5000);
            if (cancelled) return;
            const parsed: ParsedDataset = {
              headers: cursor.headers,
              rows: sampleRows,
            };
            // From here on, identical to the existing in-memory path — schema
            // inference and the preview DataFrame only ever see the sample.
            const sourceKind = source.sourceKind ?? "file";
            const schema = inferSchema(
              source.id,
              source.name,
              parsed.headers,
              parsed.rows,
              sourceKind,
            );
            const frame = bridgeToDataFrame(parsed.headers, parsed.rows, schema);
            if (cancelled) return;
            store.setInputSchema({ ...schema, rowCount: cursor.totalRows }); // real count, sampled preview
            store.setPreview(frame, null);
            store.setBridgeStatus("ready");
          } catch (error) {
            if (cancelled) return;
            store.setBridgeStatus("error");
            store.appendLog(`Failed to sample large dataset: ${String(error)}`);
          }
          return;
        }
        const parsed = parsedFromSource(source);

        if (!parsed.headers.length || !parsed.rows.length) {
          const sampleFetchStarted = await fetchDatabaseSample(source);
          if (sampleFetchStarted) return;
          store.setInputSchema(null);
          store.setPreview(null, null);
          store.setBridgeStatus("idle");
          return;
        }

        const fingerprint = datasetFingerprint(source, parsed);
        if (lastFingerprintRef.current === fingerprint) return;

        if (parsed.rows.length > LARGE_DATASET_THRESHOLD && !ready) {
          return;
        }

        lastFingerprintRef.current = fingerprint;
        store.setBridgeStatus("inferring");

        try {
          const sourceKind =
            source.sourceKind ?? (source.queryBacked ? "databaseQuery" : "file");
          const previousSchema = store.inputSchema;
          const previousPipeline = store.pipeline;
          const result =
            parsed.rows.length > LARGE_DATASET_THRESHOLD
              ? await inferSchemaInWorker(
                  source.id,
                  source.name,
                  parsed.headers,
                  parsed.rows,
                  sourceKind,
                )
              : (() => {
                  const schema = inferSchema(
                    source.id,
                    source.name,
                    parsed.headers,
                    parsed.rows,
                    sourceKind,
                  );
                  return {
                    schema,
                    frame: bridgeToDataFrame(parsed.headers, parsed.rows, schema),
                  };
                })();

          if (cancelled) return;

          const { schema, frame } = result;
          if (previousSchema) {
            const report = detectSchemaDrift(previousSchema, schema);
            const datasetChanged = previousSchema.datasetId !== schema.datasetId;
            if (report.hasDrift || datasetChanged) {
              store.setSchemaDrift(report);
              if (datasetChanged) {
                const allStepIds =
                  previousPipeline?.steps.map((step) => step.id) ?? [];
                store.markStaleSteps(allStepIds);
                store.invalidateFittedStates();
              } else {
                const staleStepIds = staleStepsForDrift(
                  previousPipeline,
                  report.removedColumns,
                  report.typeChangedColumns.map((column) => column.name),
                );
                store.markStaleSteps(staleStepIds);
                store.invalidateFittedStates(staleStepIds);
              }
            }
          }

          store.setInputSchema(schema);
          store.setPreview(frame, null);
          store.setBridgeStatus("ready");
          store.validatePipelineAgainstSchema();

          const nextState = usePrepFlowStore.getState();
          if (nextState.pipeline?.steps.some((step) => step.enabled)) {
            const hasErrors = nextState.pipeline.steps.some((step) =>
              nextState.stepValidation[step.id]?.errors.some(
                (issue) => issue.severity === "error",
              ),
            );
            if (!hasErrors) {
              window.setTimeout(
                () => usePrepFlowStore.getState().triggerAutoPreview(),
                50,
              );
            }
          }
        } catch (error) {
          if (cancelled) return;
          store.setBridgeStatus("error");
          store.appendLog(`Dataset bridge failed: ${String(error)}`);
        }
      }

      async function run() {
        if (!activeDataset) {
          lastFingerprintRef.current = null;
          const store = usePrepFlowStore.getState();
          store.setInputSchema(null);
          store.setPreview(null, null);
          store.setBridgeStatus("idle");
          return;
        }
        await bridgeDataset(activeDataset);
      }

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
    }, [activeDataset, inferSchemaInWorker, onSampleLoaded, ready]);
  }
