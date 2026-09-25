// Which pipeline step wrote an asset. Adapters that register assets (training runs, evaluations,
// decisions, packages…) already record `pipelineRunId` and `nodeId` in their metadata; this gives a
// dataset VERSION the same two keys (plus the attempt id). If a run is cut off — the tab closed, the
// page reloaded — recovery reads them to say what an interrupted step had already written, instead
// of leaving the run to look as if nothing happened.

import { getAsset, getProjectAssets, upsertAsset, type ProjectAsset } from "@/lib/project-store";

export interface PipelineCommit {
  runId: string;
  nodeId: string;
  attemptId: string;
}

/** Records the step on an existing asset without changing anything else about it. */
export function stampPipelineCommit(projectId: string, assetId: string, commit: PipelineCommit): void {
  const asset = getAsset(assetId, projectId);
  if (!asset) return;
  upsertAsset(
    { id: asset.id, type: asset.type, name: asset.name, module: asset.module, status: asset.status, metadata: { ...asset.metadata, pipelineRunId: commit.runId, nodeId: commit.nodeId, attemptId: commit.attemptId } },
    projectId,
  );
}

/** The assets a step recorded, found by the `pipelineRunId` / `nodeId` every pipeline adapter stamps. */
export function findStepOutputs(projectId: string, runId: string, nodeId: string): ProjectAsset[] {
  return getProjectAssets(projectId).filter((a) => a.metadata?.pipelineRunId === runId && a.metadata?.nodeId === nodeId);
}
