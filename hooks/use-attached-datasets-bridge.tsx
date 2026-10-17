"use client";

import { useEffect } from "react";
import { usePrepFlowStore } from "@/lib/ml/preprocessing/prepFlowStore";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { resolveDataSourceSample } from "@/lib/ml/preprocessing/datasetLoader";
import { inferSchema } from "@/lib/ml/preprocessing/schemaInference";
import { bridgeToDataFrame } from "@/lib/ml/preprocessing/dataframeBridge";

// Module-level (not per-hook-instance) so every caller shares one resolved-set — SourceNode.tsx
// used to call the whole hook itself just to reach `refresh`, which meant N source nodes on the
// canvas ran N redundant copies of the resolution effect below, each re-fetching every attached
// dataset. `refreshAttachedDataset` lets it call straight into the resolver instead.
const resolvedIds = new Set<string>();

async function resolveDataset(datasetId: string): Promise<void> {
  const { availableDatasets, setNodeResult } = usePrepFlowStore.getState();
  const nodeId = `source-${datasetId}`;
  const source = availableDatasets.find((s) => s.id === datasetId);
  if (!source) return;
  try {
    // Reads the full dataset (chunked + yielding for cursor-backed sources — see
    // resolveDataSourceSample's doc comment) rather than an arbitrary small sample, so every
    // PrepFlow step actually operates on the whole file, not a 5,000-row preview of it.
    const resolved = await resolveDataSourceSample(source);
    if (!resolved) {
      setNodeResult(nodeId, { status: "error", error: "Could not load this dataset." });
      return;
    }
    const schema = inferSchema(datasetId, source.name, resolved.parsed.headers, resolved.parsed.rows, resolved.sourceKind);
    const frame = bridgeToDataFrame(resolved.parsed.headers, resolved.parsed.rows, schema);
    const versionId = source.versionId;
    const versionNumber = versionId ? useDatasetStore.getState().versions[versionId]?.versionNumber : undefined;
    setNodeResult(nodeId, {
      status: "ok",
      df: frame,
      log: [`Loaded ${frame.rowCount.toLocaleString()} row(s) from "${source.name}"${versionNumber ? ` (v${versionNumber})` : ""}`],
      ...(versionId ? { version: { id: versionId, number: versionNumber } } : {}),
    });
  } catch (error) {
    setNodeResult(nodeId, { status: "error", error: error instanceof Error ? error.message : String(error) });
  }
}

/** Forces a dataset's Source node to be re-resolved right now — a plain function, not a hook, so
 *  it's safe to call from any component (SourceNode's per-dataset "Refresh" button) without
 *  mounting a second copy of the resolution effect in useAttachedDatasetsBridge below. */
export function refreshAttachedDataset(datasetId: string): void {
  resolvedIds.delete(datasetId);
  void resolveDataset(datasetId);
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
        if (resolvedIds.has(datasetId)) continue;
        if (!availableDatasets.some((s) => s.id === datasetId)) continue;
        resolvedIds.add(datasetId);
        await resolveDataset(datasetId);
      }
    }

    void resolveAll();
    return () => { cancelled = true; };
  }, [attachedDatasetIds, availableDatasets]);
}
