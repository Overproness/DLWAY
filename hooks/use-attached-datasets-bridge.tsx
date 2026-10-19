"use client";

import { useEffect } from "react";
import { usePrepFlowStore } from "@/lib/ml/preprocessing/prepFlowStore";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { resolveDataSourceSample } from "@/lib/ml/preprocessing/datasetLoader";
import { inferSchema } from "@/lib/ml/preprocessing/schemaInference";
import { bridgeToDataFrame } from "@/lib/ml/preprocessing/dataframeBridge";

// Cache reads by immutable source identity so settings and the source bridge share the same data.
const sourceReads = new WeakMap<
  import("@/lib/dataHub/types").DataSource,
  Promise<
    Extract<
      import("@/lib/ml/preprocessing/graph/types").NodeResult,
      { status: "ok" }
    >
  >
>();

/** Shared full-data read for attached sources and an explicitly chosen, unsaved settings input. */
export function readPrepFlowSource(
  source: import("@/lib/dataHub/types").DataSource,
) {
  const cached = sourceReads.get(source);
  if (cached) return cached;
  const read = (async () => {
    const resolved = await resolveDataSourceSample(source);
    if (!resolved) throw new Error("Could not load this dataset.");
    const schema = inferSchema(
      source.id,
      source.name,
      resolved.parsed.headers,
      resolved.parsed.rows,
      resolved.sourceKind,
    );
    const frame = bridgeToDataFrame(
      resolved.parsed.headers,
      resolved.parsed.rows,
      schema,
    );
    const versionId = source.versionId;
    const versionNumber = versionId
      ? useDatasetStore.getState().versions[versionId]?.versionNumber
      : undefined;
    return {
      status: "ok" as const,
      df: frame,
      log: [
        `Loaded ${frame.rowCount.toLocaleString()} row(s) from “${source.name}”${versionNumber ? ` (v${versionNumber})` : ""}`,
      ],
      ...(versionId
        ? { version: { id: versionId, number: versionNumber } }
        : {}),
    };
  })();
  sourceReads.set(source, read);
  void read.catch(() => {
    if (sourceReads.get(source) === read) sourceReads.delete(source);
  });
  return read;
}

async function resolveDataset(datasetId: string): Promise<void> {
  const { availableDatasets, setNodeResult } = usePrepFlowStore.getState();
  const nodeId = `source-${datasetId}`;
  const source = availableDatasets.find((s) => s.id === datasetId);
  if (!source) return;
  try {
    const result = await readPrepFlowSource(source);
    const state = usePrepFlowStore.getState();
    if (
      state.attachedDatasetIds.includes(datasetId) &&
      state.graph?.nodes.some((n) => n.id === nodeId) &&
      !state.nodeResults[nodeId]
    )
      setNodeResult(nodeId, result);
  } catch (error) {
    setNodeResult(nodeId, {
      status: "error",
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Forces a dataset's Source node to be re-resolved right now — a plain function, not a hook, so
 *  it's safe to call from any component (SourceNode's per-dataset "Refresh" button) without
 *  mounting a second copy of the resolution effect in useAttachedDatasetsBridge below. */
export function refreshAttachedDataset(datasetId: string): void {
  const state = usePrepFlowStore.getState();
  const source = state.availableDatasets.find((s) => s.id === datasetId);
  if (!source) return;
  sourceReads.delete(source);
  void readPrepFlowSource(source)
    .then((result) => {
      if (usePrepFlowStore.getState().attachedDatasetIds.includes(datasetId))
        state.setNodeResult(`source-${datasetId}`, result);
    })
    .catch((error) =>
      state.setNodeResult(`source-${datasetId}`, {
        status: "error",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
}

/** Resolves every dataset attached to the current workflow into a cached Source-node result
 *  (nodeResults["source-<datasetId>"]) — the graph-canvas sibling of use-dataset-bridge.tsx,
 *  built from the same primitives (resolveDataSourceSample / inferSchema / bridgeToDataFrame),
 *  generalized from "one primary dataset" to "N attached datasets, each its own always-present
 *  Source node" (redesign PLAN §3.1). Mount this once per workspace (PrepFlowPanel/index.tsx) —
 *  not per node; use refreshAttachedDataset for a one-off re-resolve elsewhere. */
export function useAttachedDatasetsBridge() {
  const attachedDatasetIds = usePrepFlowStore((s) => s.attachedDatasetIds);
  const availableDatasets = usePrepFlowStore((s) => s.availableDatasets);

  useEffect(() => {
    let cancelled = false;

    async function resolveAll() {
      for (const datasetId of attachedDatasetIds) {
        if (cancelled) return;
        if (usePrepFlowStore.getState().nodeResults[`source-${datasetId}`])
          continue;
        if (!availableDatasets.some((s) => s.id === datasetId)) continue;
        await resolveDataset(datasetId);
      }
    }

    void resolveAll();
    return () => {
      cancelled = true;
    };
  }, [attachedDatasetIds, availableDatasets]);
}
