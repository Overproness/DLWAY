// The training runs a project has kept, read back from its `trainingRun` assets.
//
// Every run of the Model Builder (lib/ml/modelSaving.ts) and every training step of a pipeline leaves
// one of these: what it ran with, which version of which dataset it read, how each epoch went, and the
// model it made. This is the reader for them — the Builder's Runs tab and anything else that wants
// "what has been trained here, and on what" — so the shape of the records is interpreted in one place.
//
// Read-only. A run's record is never changed from here.

import { createModelDesign } from "./modelDesigns";
import { getAsset, getProjectAssets, peekProject, type ProjectAsset } from "@/lib/project-store";
import { browserModelPath } from "./browserModels";
import type { ModelGraph, TrainingSettings } from "@/components/studio/builder/types";

export interface RunEpochRecord {
  epoch: number;
  loss?: number;
  accuracy?: number;
  valLoss?: number;
  valAccuracy?: number;
}

export interface RunSummary {
  id: string;
  /** The run's record name, e.g. "iris-net, training". */
  name: string;
  /** The model it made, by name. */
  modelName: string | null;
  ranAt: number;
  /** Where it was trained: the Model Builder's Train button, or a pipeline's training step. */
  source: "builder" | "pipeline";
  modelGraphId: string | null;
  /** The design's name now, when the design still exists. */
  designName: string | null;
  /** The design has been edited since this run, so opening it is not opening what the run used. */
  designChangedSince: boolean;
  /** The run kept the design it used, so it can be restored even if the graph was edited or deleted. */
  hasDesignSnapshot: boolean;
  datasetName: string | null;
  dataVersionId: string | null;
  datasetVersionNumber: number | null;
  epochsCompleted: number;
  totalEpochs: number | null;
  /** The last epoch's figures. */
  metrics: { loss?: number; accuracy?: number; valLoss?: number; valAccuracy?: number } | null;
  history: RunEpochRecord[];
  durationMs: number | null;
  /** `browser:<assetId>` or `models/<name>.json`; where the model pickers find what it made. */
  modelPath: string | null;
  location: "browser" | "folder" | null;
}

const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

function metricsOf(raw: unknown): RunSummary["metrics"] {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  const out = { loss: num(m.loss), accuracy: num(m.accuracy), valLoss: num(m.valLoss), valAccuracy: num(m.valAccuracy) };
  return Object.values(out).some((value) => value !== undefined) ? out : null;
}

function historyOf(raw: unknown): RunEpochRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const e = entry as Record<string, unknown> | null;
    const epoch = num(e?.epoch);
    return epoch === undefined ? [] : [{ epoch, loss: num(e?.loss), accuracy: num(e?.accuracy), valLoss: num(e?.valLoss), valAccuracy: num(e?.valAccuracy) }];
  });
}

/** Whether a record is a run of a Model Builder graph (as opposed to a fine-tune, which has its own list). */
function isBuilderTraining(asset: ProjectAsset): boolean {
  return asset.type === "trainingRun" && asset.module === "modelBuilder" && (asset.metadata.kind === "train" || asset.metadata.source === "pipeline");
}

function summarize(projectId: string, asset: ProjectAsset): RunSummary {
  const m = asset.metadata;
  const graphId = str(m.modelGraphId) ?? str(m.modelGraphAssetId);
  const graph = graphId ? getAsset(graphId, projectId) : null;
  const ranAt = num(m.ranAt) ?? asset.updatedAt;
  const dataVersionId = str(m.dataVersionId);
  const versionAsset = dataVersionId ? getAsset(dataVersionId, projectId) : null;
  const datasetAsset = getAsset(str(m.datasetAssetId) ?? str(versionAsset?.metadata.datasetId) ?? "", projectId);
  const metrics = metricsOf(m.metrics);
  const history = historyOf(m.history);
  const epochsCompleted = num(m.epochsCompleted) ?? history[history.length - 1]?.epoch ?? 0;
  const modelPath = str(m.modelPath) ?? (str(m.modelAssetId) ? browserModelPath(str(m.modelAssetId)!) : null);
  return {
    id: asset.id,
    name: asset.name,
    modelName: str(m.modelName),
    ranAt,
    source: m.source === "pipeline" ? "pipeline" : "builder",
    modelGraphId: graphId,
    designName: graph?.name ?? null,
    designChangedSince: !!graph && graph.updatedAt > ranAt + 1000,
    hasDesignSnapshot: !!m.design && typeof m.design === "object",
    datasetName: datasetAsset?.name ?? null,
    dataVersionId,
    datasetVersionNumber: num(m.datasetVersionNumber) ?? num(versionAsset?.metadata.versionNumber) ?? null,
    epochsCompleted,
    totalEpochs: num(m.totalEpochs) ?? null,
    metrics: metrics ?? (history.length > 0 ? metricsOf(history[history.length - 1]) : null),
    history,
    durationMs: num(m.durationMs) ?? null,
    modelPath,
    location: m.location === "folder" ? "folder" : m.location === "browser" || modelPath?.startsWith("browser:") ? "browser" : null,
  };
}

/** The project's training runs, newest first. `modelGraphId` limits them to one design's. */
export function listTrainingRuns(projectId: string | null, filter: { modelGraphId?: string | null } = {}): RunSummary[] {
  if (!projectId || !peekProject(projectId)) return [];
  return getProjectAssets(projectId)
    .filter(isBuilderTraining)
    .map((asset) => summarize(projectId, asset))
    .filter((run) => !filter.modelGraphId || run.modelGraphId === filter.modelGraphId)
    .sort((a, b) => b.ranAt - a.ranAt);
}

/** A run's own record of the design it used, when it kept one. */
export function designOfRun(projectId: string, runId: string): { graph: ModelGraph; training: TrainingSettings } | null {
  const design = getAsset(runId, projectId)?.metadata.design as { nodes?: unknown; connections?: unknown; training?: unknown } | undefined;
  if (!design || !Array.isArray(design.nodes) || !Array.isArray(design.connections)) return null;
  return { graph: { nodes: design.nodes as ModelGraph["nodes"], connections: design.connections as ModelGraph["connections"] }, training: (design.training ?? {}) as TrainingSettings };
}

/** Puts the design a run used back in the project as a new model design, and opens it. This is how a run on an
 *  edited or deleted design is reproduced: the run's copy becomes a design of its own and the original is untouched. */
export function restoreDesignFromRun(projectId: string, runId: string): ProjectAsset | null {
  const design = designOfRun(projectId, runId);
  const run = getAsset(runId, projectId);
  if (!design || !run) return null;
  const version = num(run.metadata.datasetVersionNumber);
  const base = str(run.metadata.modelName) ?? design.training.modelName ?? "Restored model";
  return createModelDesign(projectId, { name: `${base} (run${version ? `, v${version}` : ""})`, from: { graph: design.graph, training: { ...design.training, modelName: base } } });
}
