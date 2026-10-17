// What the project recorded about how a model was made, gathered for the model card and the checks. Reads the model's asset, the training
// run that made it and the dataset it was trained on; any of them may be missing (a model from an older version, a model that was imported).

import { getAsset } from "@/lib/project-store";
import type { CardFacts } from "./card";

const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

export function gatherCardFacts(projectId: string, modelAssetId: string): CardFacts {
  const model = getAsset(modelAssetId, projectId);
  if (!model) return {};
  const meta = model.metadata ?? {};
  const run = typeof meta.trainingRunId === "string" ? getAsset(meta.trainingRunId, projectId) : undefined;
  const dataset = typeof meta.datasetAssetId === "string" ? getAsset(meta.datasetAssetId, projectId) : undefined;
  const runMeta = run?.metadata ?? {};
  const ranAt = num(runMeta.ranAt);
  const metrics = runMeta.metrics as { loss?: number; accuracy?: number; valLoss?: number; valAccuracy?: number } | undefined;
  return {
    trainedOn: dataset?.name,
    datasetVersion: num(meta.datasetVersionNumber) ?? num(runMeta.datasetVersionNumber),
    targetColumn: typeof meta.targetColumn === "string" ? meta.targetColumn : undefined,
    epochs: num(runMeta.epochsCompleted),
    trainedAt: ranAt,
    metrics,
  };
}
