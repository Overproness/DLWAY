// Continues training a trained tabular model on the "train" rows of a split dataset, entirely in the
// browser: the base model and rows go to a dedicated TF.js worker as its run payload, the "val" rows
// (if any) are the validation data, and the fine-tuned result is stored as a NEW model — the base
// model is never overwritten. The training run records both the base model and the data it saw.
//
// Scope: tabular models with recorded feature names (the in-browser path of the Fine-Tune view —
// see lib/ml/fineTuneEligibility.ts). Other models fall back to a script export, not a pipeline run. A model with several
// outputs is tuned on all of them at once, each against its own target column.

import { getAsset } from "@/lib/project-store";
import { commitAssetId, stepStamp, upsertStepAsset } from "../assets/commitProvenance";
import { hashBlob } from "@/lib/dataHub/storage/hash";
import { isValidModelArtifactFile, type ModelArtifactFile } from "@/lib/ml/modelArtifact";
import { loadModelArtifact } from "@/lib/ml/modelArtifactStore";
import { registerBrowserModel } from "@/lib/ml/browserModels";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import type { TfjsWorkerLike } from "@/lib/runtime/tfjsClient";
import { columnOf, frameToRecords, isMissing, loadVersionFrame, ML_MAX_ROWS } from "../assets/loadVersionFrame";
import { checkNumericFeatures } from "../ml/trainingPlan";
import { isTransientTfjsFailure, runInTfjsWorker, TfjsRunCancelled } from "../ml/tfjsRun";
import { createThrottle } from "../ml/throttle";
import { fineTuneModelAdapterConfigSchema } from "../schemas";
import type { ArtifactReference, ExecuteContext, ExecuteResult, OperationAdapter, ValidateResult } from "../types";
import { operationLabel } from "@/lib/pipelines/operations/operationInfo";

export interface FineTuneModelAdapterConfig {
  projectId: string;
  epochs: number;
  batchSize: number;
  learningRate: number;
  trainableLayers: number;
  targetColumn?: string;
  modelName?: string;
  recipeAssetId?: string;
}

export const DEFAULT_FINE_TUNE_CONFIG = { epochs: 20, batchSize: 32, learningRate: 0.001, trainableLayers: 0 } as const;

interface FineTuneEpoch {
  kind: "fineTune";
  epoch: number;
  totalEpochs: number;
  loss?: number;
  accuracy?: number;
  valLoss?: number;
  valAccuracy?: number;
}

function isFineTuneEpoch(value: unknown): value is FineTuneEpoch {
  const m = value as Partial<FineTuneEpoch> | null;
  return !!m && m.kind === "fineTune" && typeof m.epoch === "number" && typeof m.totalEpochs === "number";
}

function progressMessage(m: FineTuneEpoch): string {
  const parts = [`Epoch ${m.epoch}/${m.totalEpochs}`];
  if (typeof m.loss === "number") parts.push(`loss ${m.loss.toFixed(4)}`);
  if (typeof m.accuracy === "number") parts.push(`acc ${(m.accuracy * 100).toFixed(1)}%`);
  return parts.join(" · ");
}

export const fineTuneModelAdapter: OperationAdapter<FineTuneModelAdapterConfig> = {
  operationId: "ml.fineTuneModel",
  operationVersion: 1,
  owningModule: "fineTune",
  inputPorts: [
    { name: "model", kind: "ModelArtifact", required: true },
    { name: "data", kind: "DatasetPartitions", required: true },
  ],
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

  async validate(config: FineTuneModelAdapterConfig): Promise<ValidateResult> {
    const parsed = fineTuneModelAdapterConfigSchema.safeParse(config);
    if (!parsed.success) {
      return { ok: false, issues: parsed.error.issues.map((issue) => ({ severity: "error" as const, message: issue.message })) };
    }
    return { ok: true, issues: [] };
  },

  async execute(ctx: ExecuteContext<FineTuneModelAdapterConfig>): Promise<ExecuteResult> {
    const { config } = ctx;
    const fail = (reason: string, transient = false): ExecuteResult => ({ ok: false, outputs: {}, diagnostics: [], reason, ...(transient ? { transient: true } : {}) });
    const engine = ctx.runtimeServices?.engine as EngineHandle | undefined;
    if (!engine) return fail("fineTuneModelAdapter requires ctx.runtimeServices.engine (an EngineHandle).");

    // ── The base model ───────────────────────────────────────────────────────
    const baseRef = ctx.inputs.model;
    const baseAsset = baseRef?.assetId ? getAsset(baseRef.assetId, config.projectId) : null;
    if (!baseAsset) return fail('The "model" input isn\'t connected to a step that produced a model.');
    const hash = baseAsset.metadata?.hash as string | undefined;
    if (!hash) return fail(`Model "${baseAsset.name}" has no stored copy in this browser, so it can't be fine-tuned — import or retrain it first.`);
    const base = await loadModelArtifact(config.projectId, hash);
    if (!base) return fail(`The stored copy of model "${baseAsset.name}" is missing or damaged — train it again.`);
    if (base.modality.input !== "tabular") {
      return fail(`Model "${baseAsset.name}" takes ${base.modality.input} input. Fine-tuning in a pipeline supports tabular models only.`);
    }
    const featureNames = base.featureNames ?? (baseAsset.metadata?.featureNames as string[] | undefined);
    if (!featureNames?.length) return fail(`Model "${baseAsset.name}" doesn't record which columns feed it, so it can't be fine-tuned on a dataset.`);
    // What the model is fitted against: its one target, or — for a model with several outputs — every output's own target.
    const baseHeads = base.heads ?? [];
    const multi = baseHeads.length > 1;
    if (multi && config.targetColumn?.trim()) return fail(`Model "${baseAsset.name}" has ${baseHeads.length} outputs, each with its own target column, so the target column setting doesn't apply — leave it blank.`);
    const singleTarget = config.targetColumn?.trim() || (baseAsset.metadata?.targetColumn as string | undefined);
    if (!multi && !singleTarget) return fail(`Model "${baseAsset.name}" doesn't record what it predicts — set the target column in this step's settings.`);
    const fitHeads: { name: string | null; targetColumn: string; regression: boolean; classNames: string[] }[] = multi
      ? baseHeads.map((h) => ({ name: h.name, targetColumn: h.targetColumn, regression: h.taskType === "regression", classNames: h.classNames ?? [] }))
      : [{ name: null, targetColumn: singleTarget!, regression: base.modality.output === "regression", classNames: base.classNames ?? (baseAsset.metadata?.classNames as string[] | undefined) ?? [] }];
    for (const h of fitHeads) {
      if (!h.regression && h.classNames.length < 2) return fail(h.name ? `The "${h.name}" output of model "${baseAsset.name}" doesn't record its class labels.` : `Model "${baseAsset.name}" doesn't record its class labels.`);
    }
    const targetName = fitHeads[0].targetColumn;
    const isRegression = fitHeads[0].regression;
    const classNames = fitHeads[0].classNames;

    // ── The rows ─────────────────────────────────────────────────────────────
    const loaded = await loadVersionFrame({
      projectId: config.projectId,
      ref: ctx.inputs.data,
      engine,
      tableName: `pipe-finetune-${ctx.runId}-${ctx.nodeId}`,
      label: 'The "data" input',
    });
    if (!loaded.ok) return fail(loaded.message);
    const { df, version: dataVersion } = loaded;
    if (df.rowCount > ML_MAX_ROWS) return fail(`The data has ${df.rowCount.toLocaleString()} rows; fine-tuning in the browser is limited to ${ML_MAX_ROWS.toLocaleString()}.`);

    const splitColumn = columnOf(df, "split");
    if (!splitColumn) return fail('The data has no "split" column — connect this step to a Split Dataset step.');
    const targets = fitHeads.map((h) => columnOf(df, h.targetColumn));
    const noTarget = fitHeads.find((_, i) => !targets[i]);
    if (noTarget) return fail(`The data has no "${noTarget.targetColumn}" column to fit against.`);
    const missingFeatures = featureNames.filter((name) => !columnOf(df, name));
    if (missingFeatures.length > 0) return fail(`The data is missing the model's feature column(s): ${missingFeatures.join(", ")}.`);

    let droppedMissingTarget = 0;
    let droppedUnseenLabel = 0;
    const trainIndexes: number[] = [];
    const valIndexes: number[] = [];
    for (let i = 0; i < df.rowCount; i++) {
      const partition = splitColumn.values[i];
      if (partition !== "train" && partition !== "val") continue;
      // A row is used only when every output has a target for it that the model can learn from.
      const values = targets.map((t) => t!.values[i]);
      if (values.some((value) => isMissing(value))) {
        droppedMissingTarget++;
        continue;
      }
      if (values.some((value, h) => (fitHeads[h].regression ? Number.isNaN(Number(value)) : !fitHeads[h].classNames.includes(String(value))))) {
        droppedUnseenLabel++;
        continue;
      }
      (partition === "train" ? trainIndexes : valIndexes).push(i);
    }
    if (trainIndexes.length === 0) {
      return fail(`The data has no usable "train" rows to fine-tune on${droppedMissingTarget + droppedUnseenLabel > 0 ? ` (${droppedMissingTarget + droppedUnseenLabel} were left out for a missing or unseen target)` : ""}.`);
    }
    if (droppedMissingTarget > 0) ctx.onLog?.("warn", `${droppedMissingTarget} row(s) have no ${multi ? "value for one of the targets" : `"${targetName}" value`} and were left out.`);
    if (droppedUnseenLabel > 0) ctx.onLog?.("warn", `${droppedUnseenLabel} row(s) have ${multi ? "a value for one of the targets" : `a "${targetName}" value`} the model has no class for and were left out.`);

    const columns = [...featureNames, ...fitHeads.map((h) => h.targetColumn)];
    const trainRecords = frameToRecords(df, trainIndexes, columns);
    const valRecords = frameToRecords(df, valIndexes, columns);
    const numeric = checkNumericFeatures(trainRecords, featureNames);
    if (!numeric.ok) return fail(numeric.message);
    for (const warning of numeric.warnings) ctx.onLog?.("warn", warning);

    // ── The script ───────────────────────────────────────────────────────────
    const outputName = config.modelName?.trim() || `${base.modelName} (fine-tuned)`;
    const { generateTFJSFineTuneCode } = await import("@/components/studio/builder/tfFineTuneCodeGenerator");
    const code = generateTFJSFineTuneCode(
      base,
      { headers: [], rows: [] },
      {
        featureNames,
        targetColumn: targetName,
        classNames: isRegression ? undefined : classNames,
        heads: multi ? baseHeads : undefined,
        epochs: config.epochs,
        batchSize: config.batchSize,
        learningRate: config.learningRate,
        trainableLayers: config.trainableLayers,
        validationSplit: 0,
        outputModelName: outputName,
        fromPayload: true,
      },
    );
    const codeHash = await hashBlob(new Blob([code], { type: "text/javascript" }));
    ctx.onProgress?.(0, "Starting the TF.js worker…");

    const result: { artifact: ModelArtifactFile | null; lastEpoch: FineTuneEpoch | null } = { artifact: null, lastEpoch: null };
    const progressGate = createThrottle(250);
    const logGate = createThrottle(1000);
    try {
      await runInTfjsWorker({
        code,
        payload: { artifact: base, rows: trainRecords, valRows: valRecords },
        captureModelArtifacts: true,
        signal: ctx.cancellationSignal,
        workerFactory: ctx.runtimeServices?.tfjsWorkerFactory as (() => TfjsWorkerLike) | undefined,
        label: operationLabel("ml.fineTuneModel"),
        onWaiting: (message) => ctx.onProgress?.(null, message),
        onMetrics: (metrics) => {
          if (!isFineTuneEpoch(metrics)) return;
          result.lastEpoch = metrics;
          if (progressGate(metrics.epoch === metrics.totalEpochs)) ctx.onProgress?.(metrics.epoch / metrics.totalEpochs, progressMessage(metrics));
        },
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
      return fail(`Fine-tuning failed: ${err instanceof Error ? err.message : String(err)}`, isTransientTfjsFailure(err));
    }
    if (!result.artifact) return fail("Fine-tuning finished without producing a model — the script never saved one.");
    if (multi && (result.artifact.heads?.length ?? 0) !== baseHeads.length) return fail("The fine-tuned model didn't record its outputs, so it can't be scored or applied later — fine-tune it again.");

    // ── The records ──────────────────────────────────────────────────────────
    const finalMetrics = result.lastEpoch;
    const epochsCompleted = finalMetrics?.epoch ?? config.epochs;
    const inputAssetIds = [baseAsset.id, dataVersion.id, config.recipeAssetId].filter((id): id is string => !!id && !!getAsset(id, config.projectId));
    const trainingRun = upsertStepAsset(
      {
        type: "trainingRun",
        name: `${outputName} — fine-tuning`,
        status: "ready",
        module: "fineTune",
        inputs: inputAssetIds,
        metadata: {
          engine: "tfjs",
          kind: "fineTune",
          source: "pipeline",
          pipelineRunId: ctx.runId,
          nodeId: ctx.nodeId,
          baseModelAssetId: baseAsset.id,
          baseModelName: baseAsset.name,
          recipeAssetId: config.recipeAssetId,
          dataVersionId: dataVersion.id,
          hyperparams: { epochs: config.epochs, batchSize: config.batchSize, learningRate: config.learningRate, trainableLayers: config.trainableLayers },
          ...(multi ? { heads: baseHeads.map((h) => ({ name: h.name, targetColumn: h.targetColumn, taskType: h.taskType })) } : {}),
          epochsCompleted,
          metrics: finalMetrics ?? undefined,
          rows: { train: trainRecords.length, val: valRecords.length, droppedMissingTarget, droppedUnseenLabel },
          codeHash,
        },
      },
      config.projectId,
      { runId: ctx.runId, nodeId: ctx.nodeId, attemptId: ctx.attemptId },
    );
    const registered = await registerBrowserModel(config.projectId, result.artifact, {
      assetId: commitAssetId("modelArtifact", ctx),
      module: "fineTune",
      inputs: trainingRun ? [trainingRun.id, baseAsset.id] : [baseAsset.id],
      metadata: {
        ...stepStamp({ runId: ctx.runId, nodeId: ctx.nodeId, attemptId: ctx.attemptId }),
        targetColumn: targetName,
        taskType: multi ? baseHeads[0].taskType : isRegression ? "regression" : (baseAsset.metadata?.taskType ?? "classification"),
        ...(multi ? { heads: result.artifact.heads!.map((h) => ({ name: h.name, targetColumn: h.targetColumn, taskType: h.taskType })) } : {}),
        epochs: epochsCompleted,
        metrics: finalMetrics ?? undefined,
        fineTunedFrom: baseAsset.id,
        baseModel: baseAsset.name,
      },
    });
    if (!registered) return fail("The fine-tuned model could not be registered in the project.");

    const model: ArtifactReference = {
      kind: "ModelArtifact",
      projectId: config.projectId,
      assetId: registered.asset.id,
      contentHash: registered.hash,
      producedByOperationId: "ml.fineTuneModel",
      completeness: "full",
      label: `fine-tuned from ${baseAsset.name}`,
    };
    return {
      ok: true,
      outputs: { model },
      diagnostics: [`Fine-tuned "${baseAsset.name}"${multi ? ` (${baseHeads.length} outputs)` : ""} into "${outputName}" for ${epochsCompleted} epoch(s) on ${trainRecords.length} train row(s)${valRecords.length ? ` (validated on ${valRecords.length})` : ""}.`],
    };
  },
};
