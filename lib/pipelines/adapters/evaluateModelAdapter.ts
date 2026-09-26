// Scores a trained model on one partition ("test" or "val") of a split dataset: predictions are made
// in a TF.js worker, decoded exactly the way the training script encoded its targets, and reduced to
// metrics on the main thread (lib/ml/metrics.ts). The result is registered as an `evaluationRun`
// asset, which is what the run details read the numbers back from.
//
// Feature encoding mirrors the generated training code: each feature column is `Number(value) || 0`,
// in the order the model was trained with (the artifact's `featureNames`).

import { getAsset, upsertAsset } from "@/lib/project-store";
import { classificationMetrics, regressionMetrics } from "@/lib/ml/metrics";
import { decodeClassification, decodeRegression } from "@/lib/ml/predictions";
import { loadModelArtifact } from "@/lib/ml/modelArtifactStore";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import type { TfjsWorkerLike } from "@/lib/runtime/tfjsClient";
import { columnOf, isMissing, loadVersionFrame, ML_MAX_ROWS } from "../assets/loadVersionFrame";
import { predictRows } from "../ml/predictRows";
import { isTransientTfjsFailure, TfjsRunCancelled } from "../ml/tfjsRun";
import { evaluateModelAdapterConfigSchema } from "../schemas";
import type { ArtifactReference, ExecuteContext, ExecuteResult, OperationAdapter, ValidateResult } from "../types";
import { operationLabel } from "@/lib/pipelines/operations/operationInfo";

export interface EvaluateModelAdapterConfig {
  projectId: string;
  partition: "test" | "val";
  /** The column the model predicts — needed only for a model that doesn't record it (one imported
   *  from disk); otherwise the model's own target is used. */
  targetColumn?: string;
}

export const evaluateModelAdapter: OperationAdapter<EvaluateModelAdapterConfig> = {
  operationId: "ml.evaluateModel",
  operationVersion: 1,
  owningModule: "ml",
  inputPorts: [
    { name: "model", kind: "ModelArtifact", required: true },
    { name: "data", kind: "DatasetPartitions", required: true },
  ],
  outputPorts: [{ name: "metrics", kind: "MetricSet", required: true }],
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

  async validate(config: EvaluateModelAdapterConfig): Promise<ValidateResult> {
    const parsed = evaluateModelAdapterConfigSchema.safeParse(config);
    if (!parsed.success) {
      return { ok: false, issues: parsed.error.issues.map((issue) => ({ severity: "error" as const, message: issue.message })) };
    }
    return { ok: true, issues: [] };
  },

  async execute(ctx: ExecuteContext<EvaluateModelAdapterConfig>): Promise<ExecuteResult> {
    const { config } = ctx;
    const fail = (reason: string, transient = false): ExecuteResult => ({ ok: false, outputs: {}, diagnostics: [], reason, ...(transient ? { transient: true } : {}) });
    const engine = ctx.runtimeServices?.engine as EngineHandle | undefined;
    if (!engine) return fail("evaluateModelAdapter requires ctx.runtimeServices.engine (an EngineHandle).");

    // ── The model ────────────────────────────────────────────────────────────
    const modelRef = ctx.inputs.model;
    const modelAsset = modelRef?.assetId ? getAsset(modelRef.assetId, config.projectId) : null;
    if (!modelAsset) return fail('The "model" input isn\'t connected to a step that produced a model.');
    const hash = modelAsset.metadata?.hash as string | undefined;
    if (!hash) return fail(`Model "${modelAsset.name}" wasn't trained by a pipeline, so it has no stored copy this step can load.`);
    const artifact = await loadModelArtifact(config.projectId, hash);
    if (!artifact) return fail(`The stored copy of model "${modelAsset.name}" is missing or damaged — train it again.`);

    const featureNames = artifact.featureNames ?? (modelAsset.metadata?.featureNames as string[] | undefined);
    const targetColumn = config.targetColumn?.trim() || (modelAsset.metadata?.targetColumn as string | undefined);
    if (!featureNames?.length) return fail(`Model "${modelAsset.name}" doesn't record which columns feed it, so it can't be scored on a dataset.`);
    if (!targetColumn) return fail(`Model "${modelAsset.name}" doesn't record what it predicts — set the target column in this step's settings.`);
    const taskType = (modelAsset.metadata?.taskType as string | undefined) ?? (artifact.modality.output === "regression" ? "regression" : "classification");
    const classNames = artifact.classNames ?? (modelAsset.metadata?.classNames as string[] | undefined) ?? [];
    const isRegression = taskType === "regression";
    if (!isRegression && classNames.length < 2) return fail(`Model "${modelAsset.name}" doesn't record its class labels.`);

    // ── The rows ─────────────────────────────────────────────────────────────
    const loaded = await loadVersionFrame({
      projectId: config.projectId,
      ref: ctx.inputs.data,
      engine,
      tableName: `pipe-eval-${ctx.runId}-${ctx.nodeId}`,
      label: 'The "data" input',
    });
    if (!loaded.ok) return fail(loaded.message);
    const { df, version: dataVersion } = loaded;
    if (df.rowCount > ML_MAX_ROWS) return fail(`The data has ${df.rowCount.toLocaleString()} rows; evaluating in the browser is limited to ${ML_MAX_ROWS.toLocaleString()}.`);

    const splitColumn = columnOf(df, "split");
    if (!splitColumn) return fail('The data has no "split" column — connect this step to a Split Dataset step.');
    const target = columnOf(df, targetColumn);
    if (!target) return fail(`The data has no "${targetColumn}" column, which model "${modelAsset.name}" was trained to predict.`);
    const featureColumns = featureNames.map((name) => columnOf(df, name));
    const missingFeatures = featureNames.filter((_, i) => !featureColumns[i]);
    if (missingFeatures.length > 0) return fail(`The data is missing the model's feature column(s): ${missingFeatures.join(", ")}.`);

    let excludedMissingTarget = 0;
    let excludedUnknownLabel = 0;
    const scored: { features: number[]; label: string | number }[] = [];
    for (let i = 0; i < df.rowCount; i++) {
      if (splitColumn.values[i] !== config.partition) continue;
      const value = target.values[i];
      if (isMissing(value)) {
        excludedMissingTarget++;
        continue;
      }
      if (isRegression ? Number.isNaN(Number(value)) : !classNames.includes(String(value))) {
        excludedUnknownLabel++;
        continue;
      }
      scored.push({ features: featureColumns.map((c) => Number(c!.values[i]) || 0), label: value as string | number });
    }
    if (scored.length === 0) {
      return fail(`The data has no usable "${config.partition}" rows to evaluate on${excludedMissingTarget + excludedUnknownLabel > 0 ? ` (${excludedMissingTarget + excludedUnknownLabel} were excluded for a missing or unseen target)` : ""}.`);
    }

    // ── The predictions ──────────────────────────────────────────────────────
    ctx.onProgress?.(null, `Predicting ${scored.length.toLocaleString()} row(s)…`);
    let rows: number[][];
    try {
      rows = await predictRows({
        artifact,
        features: scored.map((r) => r.features),
        signal: ctx.cancellationSignal,
        workerFactory: ctx.runtimeServices?.tfjsWorkerFactory as (() => TfjsWorkerLike) | undefined,
        label: operationLabel("ml.evaluateModel"),
        onWaiting: (message) => ctx.onProgress?.(null, message),
        onProgress: (done, total) => ctx.onProgress?.(done / total, `Predicted ${done.toLocaleString()} of ${total.toLocaleString()} row(s)`),
        onOutput: (text, level) => ctx.onLog?.(level === "error" ? "error" : level === "warn" ? "warn" : "info", text),
      });
    } catch (err) {
      if (err instanceof TfjsRunCancelled) return fail("Cancelled.");
      return fail(`Prediction failed: ${err instanceof Error ? err.message : String(err)}`, isTransientTfjsFailure(err));
    }

    // ── The metrics ──────────────────────────────────────────────────────────
    let metrics;
    if (isRegression) {
      metrics = regressionMetrics(
        scored.map((r) => Number(r.label)),
        rows.map((row) => decodeRegression(row)),
      );
    } else {
      // Binary models emit one sigmoid probability (index 1 is the second sorted label); multi-class
      // ones a softmax row — the same encoding the generated training code used for its labels.
      metrics = classificationMetrics(
        scored.map((r) => classNames.indexOf(String(r.label))),
        rows.map((row) => decodeClassification(row, classNames).index),
        classNames,
      );
    }

    const inputAssetIds = [modelAsset.id, dataVersion.id].filter((id) => !!getAsset(id, config.projectId));
    const evaluation = upsertAsset(
      {
        type: "evaluationRun",
        name: `${modelAsset.name} — ${config.partition} evaluation`,
        status: "ready",
        module: "modelBuilder",
        inputs: inputAssetIds,
        metadata: {
          source: "pipeline",
          pipelineRunId: ctx.runId,
          nodeId: ctx.nodeId,
          partition: config.partition,
          taskType,
          targetColumn,
          modelAssetId: modelAsset.id,
          dataVersionId: dataVersion.id,
          rows: { scored: scored.length, excludedMissingTarget, excludedUnknownLabel },
          metrics,
        },
      },
      config.projectId,
    );
    if (!evaluation) return fail("The evaluation could not be registered in the project.");

    const output: ArtifactReference = {
      kind: "MetricSet",
      projectId: config.projectId,
      assetId: evaluation.id,
      producedByOperationId: "ml.evaluateModel",
      completeness: "full",
    };
    const headline = metrics.kind === "classification" ? `accuracy ${((metrics.accuracy ?? 0) * 100).toFixed(1)}%` : `RMSE ${metrics.rmse?.toFixed(4)}`;
    return { ok: true, outputs: { metrics: output }, diagnostics: [`Evaluated "${modelAsset.name}" on ${scored.length} ${config.partition} row(s): ${headline}.`] };
  },
};
