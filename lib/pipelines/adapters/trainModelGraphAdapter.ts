// Trains the neural network drawn in Model Builder on the partitions a Split step produced,
// entirely in the browser: the graph is turned into TF.js code by the same generator Model Builder
// uses, and run in a worker dedicated to this step. The trained model is stored in browser storage
// (content-addressed, no project folder needed) and registered as a `modelArtifact`, with a
// `trainingRun` recording what it was trained on and how it ended.
//
// Scope: tabular or image (a manifest of images) data; classification, binary or regression targets;
// one Output node or several (one head each). Classical-ML graphs are refused with a message (see ml/trainingPlan.ts).

import { getAsset } from "@/lib/project-store";
import { commitAssetId, stepStamp, upsertStepAsset } from "../assets/commitProvenance";
import { hashBlob } from "@/lib/dataHub/storage/hash";
import { isValidModelArtifactFile, type ModelArtifactFile } from "@/lib/ml/modelArtifact";
import { registerBrowserModel } from "@/lib/ml/browserModels";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import type { TfjsWorkerLike } from "@/lib/runtime/tfjsClient";
import { columnOf, frameToRecords, isMissing, loadVersionFrame, ML_MAX_ROWS } from "../assets/loadVersionFrame";
import { getDatasetRow } from "../assets/outputDataset";
import { checkGraphTrainable, planTraining, type SavedModelGraph } from "../ml/trainingPlan";
import { isTransientTfjsFailure, runInTfjsWorker, TfjsRunCancelled } from "../ml/tfjsRun";
import { createThrottle } from "../ml/throttle";
import { trainModelGraphAdapterConfigSchema } from "../schemas";
import type { ArtifactReference, ExecuteContext, ExecuteResult, OperationAdapter, ValidateResult } from "../types";
import { operationLabel } from "@/lib/pipelines/operations/operationInfo";

export interface TrainModelGraphAdapterConfig {
  projectId: string;
  modelGraphAssetId: string;
  /** Overrides the graph's own model name. */
  modelName?: string;
}

/** The per-epoch record the generated training code reports (see tfCodeGenerator's EPOCH_METRICS_LINE). */
export interface EpochMetrics {
  epoch: number;
  totalEpochs: number;
  loss?: number;
  valLoss?: number;
  accuracy?: number;
  valAccuracy?: number;
}

function isEpochMetrics(value: unknown): value is EpochMetrics {
  const m = value as Partial<EpochMetrics> & { kind?: string };
  return !!m && m.kind === "epoch" && typeof m.epoch === "number" && typeof m.totalEpochs === "number";
}

function progressMessage(m: EpochMetrics): string {
  const parts = [`Epoch ${m.epoch}/${m.totalEpochs}`];
  if (typeof m.loss === "number") parts.push(`loss ${m.loss.toFixed(4)}`);
  if (typeof m.accuracy === "number") parts.push(`acc ${(m.accuracy * 100).toFixed(1)}%`);
  return parts.join(" · ");
}

/** The graph to train: the revision's pinned copy when a run supplies one, else the live asset's. */
function loadGraph(projectId: string, assetId: string, pinned?: Record<string, unknown>): { graph: SavedModelGraph; name: string } | null {
  const asset = getAsset(assetId, projectId);
  const graph = (pinned?.[assetId] ?? asset?.metadata?.graph) as SavedModelGraph | undefined;
  return asset && graph ? { graph, name: asset.name } : null;
}

export const trainModelGraphAdapter: OperationAdapter<TrainModelGraphAdapterConfig> = {
  operationId: "ml.trainModelGraph",
  operationVersion: 1,
  owningModule: "ml",
  inputPorts: [{ name: "data", kind: "DatasetPartitions", required: true }],
  outputPorts: [{ name: "model", kind: "ModelArtifact", required: true }],
  requiredCapabilities: ["manualExecution"],
  sideEffects: "writes-artifact",
  capabilities: {
    cancellation: true,
    resume: false,
    batching: false,
    retries: true,
    samplePreview: false,
    deterministicCaching: false,
    fitApplyModes: false,
  },

  async validate(config: TrainModelGraphAdapterConfig): Promise<ValidateResult> {
    const parsed = trainModelGraphAdapterConfigSchema.safeParse(config);
    if (!parsed.success) {
      return { ok: false, issues: parsed.error.issues.map((issue) => ({ severity: "error" as const, message: issue.message })) };
    }
    const loaded = loadGraph(config.projectId, config.modelGraphAssetId);
    if (!loaded) {
      return { ok: false, issues: [{ severity: "error", message: `Model graph "${config.modelGraphAssetId}" has no saved graph, open it in Model Builder and save it.` }] };
    }
    const trainable = await checkGraphTrainable(loaded.graph);
    if (!trainable.ok) return { ok: false, issues: [{ severity: "error", message: `"${loaded.name}": ${trainable.message}` }] };
    return { ok: true, issues: [] };
  },

  async execute(ctx: ExecuteContext<TrainModelGraphAdapterConfig>): Promise<ExecuteResult> {
    const { config } = ctx;
    const fail = (reason: string, transient = false): ExecuteResult => ({ ok: false, outputs: {}, diagnostics: [], reason, ...(transient ? { transient: true } : {}) });
    const engine = ctx.runtimeServices?.engine as EngineHandle | undefined;
    if (!engine) return fail("trainModelGraphAdapter requires ctx.runtimeServices.engine (an EngineHandle).");

    const loadedGraph = loadGraph(config.projectId, config.modelGraphAssetId, ctx.pinnedAssets);
    if (!loadedGraph) return fail(`Model graph "${config.modelGraphAssetId}" has no saved graph, open it in Model Builder and save it.`);

    const loadedData = await loadVersionFrame({
      projectId: config.projectId,
      ref: ctx.inputs.data,
      engine,
      tableName: `pipe-train-${ctx.runId}-${ctx.nodeId}`,
      label: 'The "data" input',
    });
    if (!loadedData.ok) return fail(loadedData.message);
    const { df, version: dataVersion } = loadedData;
    if (df.rowCount > ML_MAX_ROWS) return fail(`The training data has ${df.rowCount.toLocaleString()} rows; training in the browser is limited to ${ML_MAX_ROWS.toLocaleString()}.`);

    const splitColumn = columnOf(df, "split");
    if (!splitColumn) return fail('The data has no "split" column, connect this step to a Split Dataset step.');
    const partitionCounts = { train: 0, val: 0, test: 0 };
    for (const value of splitColumn.values) {
      if (value === "train" || value === "val" || value === "test") partitionCounts[value]++;
    }
    if (partitionCounts.train === 0) return fail('The "split" column has no "train" rows to train on.');

    // The target column the graph names; rows without a target can't be trained on or scored.
    const graphCheck = await checkGraphTrainable(loadedGraph.graph);
    if (!graphCheck.ok) return fail(graphCheck.message);
    const targetColumns = [];
    for (const h of graphCheck.heads) {
      const column = columnOf(df, h.targetColumn);
      if (!column) return fail(`The graph's target column "${h.targetColumn}" isn't in the training data.`);
      targetColumns.push(column);
    }
    // A row is trained on only when every output has a target for it.
    const keep: number[] = [];
    for (let i = 0; i < df.rowCount; i++) if (targetColumns.every((c) => !isMissing(c.values[i]))) keep.push(i);
    const droppedMissingTarget = df.rowCount - keep.length;
    if (droppedMissingTarget > 0) ctx.onLog?.("warn", `${droppedMissingTarget} row(s) have no value for ${targetColumns.length > 1 ? "one of the targets" : `"${targetColumns[0].name}"`} and were left out.`);

    const mlSchema = ctx.inputs.data.assetId ? (await getDatasetRow(config.projectId, ctx.inputs.data.assetId))?.mlSchema : undefined;
    const headers = df.columns.map((c) => c.name);
    const records = frameToRecords(df, keep) as Record<string, string | number>[];

    const planned = await planTraining({
      graph: loadedGraph.graph,
      dataset: { name: loadedGraph.name, headers, rows: [], records, mlSchema },
      modelName: config.modelName,
      projectId: config.projectId,
    });
    if (!planned.ok) return fail(planned.message);
    const { plan } = planned;
    for (const warning of plan.warnings) ctx.onLog?.("warn", warning);

    const codeHash = await hashBlob(new Blob([plan.code], { type: "text/javascript" }));
    ctx.onProgress?.(0, "Starting the TF.js worker…");

    // Filled in by the worker's callbacks; a holder object because TypeScript can't see those
    // assignments and would narrow plain `let`s to null.
    const result: { artifact: ModelArtifactFile | null; lastEpoch: EpochMetrics | null } = { artifact: null, lastEpoch: null };
    const progressGate = createThrottle(250);
    const logGate = createThrottle(1000);
    try {
      await runInTfjsWorker({
        code: plan.code,
        payload: { hubData: records, dataHeaders: headers },
        captureModelArtifacts: true,
        signal: ctx.cancellationSignal,
        workerFactory: ctx.runtimeServices?.tfjsWorkerFactory as (() => TfjsWorkerLike) | undefined,
        label: operationLabel("ml.trainModelGraph"),
        onWaiting: (message) => ctx.onProgress?.(null, message),
        onMetrics: (metrics) => {
          if (!isEpochMetrics(metrics)) return;
          result.lastEpoch = metrics;
          if (progressGate(metrics.epoch === metrics.totalEpochs)) ctx.onProgress?.(metrics.epoch / metrics.totalEpochs, progressMessage(metrics));
        },
        // Warnings and errors always reach the job log; the per-epoch lines only once a second.
        onOutput: (text, level) => {
          if (level === "error" || level === "warn") ctx.onLog?.(level, text);
          else if (logGate()) ctx.onLog?.("info", text);
        },
        onModelArtifact: (captured) => {
          if (isValidModelArtifactFile(captured.artifact)) result.artifact = captured.artifact;
        },
      });
    } catch (err) {
      if (err instanceof TfjsRunCancelled) return fail("Cancelled.");
      return fail(`Training failed: ${err instanceof Error ? err.message : String(err)}`, isTransientTfjsFailure(err));
    }
    if (!result.artifact) return fail("Training finished without producing a model. The script never saved one.");
    // The generator can't always tell from the layers that a model reads pictures (Flatten and Dense say nothing): the data does.
    if (plan.images && result.artifact.modality.input !== "image") result.artifact = { ...result.artifact, modality: { ...result.artifact.modality, input: "image" } };
    if (plan.heads.length > 1 && (result.artifact.heads?.length ?? 0) !== plan.heads.length) return fail("The trained model didn't record its outputs, so it can't be scored or applied later, train it again.");

    const finalMetrics = result.lastEpoch;
    const epochsCompleted = finalMetrics?.epoch ?? plan.epochs;

    const inputAssetIds = [dataVersion.id, config.modelGraphAssetId].filter((id) => !!getAsset(id, config.projectId));
    const trainingRun = upsertStepAsset(
      {
        type: "trainingRun",
        name: `${plan.modelName}, training`,
        status: "ready",
        module: "modelBuilder",
        inputs: inputAssetIds,
        metadata: {
          engine: "tfjs",
          source: "pipeline",
          pipelineRunId: ctx.runId,
          nodeId: ctx.nodeId,
          modelGraphAssetId: config.modelGraphAssetId,
          dataVersionId: dataVersion.id,
          hyperparams: { epochs: plan.epochs, batchSize: plan.batchSize },
          epochsCompleted,
          metrics: finalMetrics ?? undefined,
          rows: { ...partitionCounts, usedForTraining: partitionCounts.train, droppedMissingTarget },
          codeHash,
          warnings: plan.warnings,
        },
      },
      config.projectId,
      { runId: ctx.runId, nodeId: ctx.nodeId, attemptId: ctx.attemptId },
    );
    const registered = await registerBrowserModel(config.projectId, result.artifact, {
      assetId: commitAssetId("modelArtifact", ctx),
      module: "modelBuilder",
      inputs: trainingRun ? [trainingRun.id] : [],
      metadata: {
        ...stepStamp({ runId: ctx.runId, nodeId: ctx.nodeId, attemptId: ctx.attemptId }),
        // A model with several outputs lists them all, as the trained file recorded them; the target and task here are the first one's.
        targetColumn: result.artifact.heads?.[0]?.targetColumn ?? plan.head.targetColumn,
        taskType: result.artifact.heads?.[0]?.taskType ?? plan.head.taskType,
        ...(plan.heads.length > 1 ? { heads: result.artifact.heads!.map((h) => ({ name: h.name, targetColumn: h.targetColumn, taskType: h.taskType })) } : {}),
        epochs: epochsCompleted,
        metrics: finalMetrics ?? undefined,
      },
    });
    if (!registered) return fail("The trained model could not be registered in the project.");
    const { asset: modelAsset, hash: modelHash } = registered;

    const model: ArtifactReference = {
      kind: "ModelArtifact",
      projectId: config.projectId,
      assetId: modelAsset.id,
      contentHash: modelHash,
      producedByOperationId: "ml.trainModelGraph",
      completeness: "full",
    };
    const outputs = plan.heads.length > 1 ? ` with ${plan.heads.length} outputs (${plan.heads.map((h) => h.name).join(", ")})` : "";
    const diagnostics = [`Trained "${plan.modelName}"${outputs} for ${epochsCompleted} epoch(s) on ${partitionCounts.train} train row(s).`, ...plan.warnings];
    return { ok: true, outputs: { model }, diagnostics };
  },
};
