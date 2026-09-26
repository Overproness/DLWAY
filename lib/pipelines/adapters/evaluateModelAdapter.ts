// Scores a trained model on one partition ("test" or "val") of a split dataset: predictions are made
// in a TF.js worker, decoded exactly the way the training script encoded its targets, and reduced to
// metrics on the main thread (lib/ml/metrics.ts). The result is registered as an `evaluationRun`
// asset, which is what the run details read the numbers back from.
//
// Feature encoding mirrors the generated training code: each feature column is `Number(value) || 0`,
// in the order the model was trained with (the artifact's `featureNames`).

import { getAsset } from "@/lib/project-store";
import { upsertStepAsset } from "../assets/commitProvenance";
import { classificationMetrics, regressionMetrics } from "@/lib/ml/metrics";
import { decodeClassification, decodeRegression } from "@/lib/ml/predictions";
import { loadModelArtifact } from "@/lib/ml/modelArtifactStore";
import { modelReadsImages, resolveModelHead } from "@/lib/ml/modelHeads";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import type { TfjsWorkerLike } from "@/lib/runtime/tfjsClient";
import { columnOf, isMissing, loadVersionFrame, ML_MAX_ROWS } from "../assets/loadVersionFrame";
import { predictImages, predictRows } from "../ml/predictRows";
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
  /** For a model with several outputs: which one to score, by name (the first when omitted). */
  head?: string;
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

    // A model that reads images is fed from the manifest's `media_ref` column; any other from the columns it was trained on.
    const images = modelReadsImages(artifact);
    const featureNames = images ? [] : (artifact.featureNames ?? (modelAsset.metadata?.featureNames as string[] | undefined));
    if (!images && !featureNames?.length) return fail(`Model "${modelAsset.name}" doesn't record which columns feed it, so it can't be scored on a dataset.`);
    // Which output is scored: the model's only one, or — for a model with several — the one this step names (the first by default).
    const resolved = resolveModelHead({ artifact, metadata: modelAsset.metadata ?? {}, modelName: modelAsset.name, headName: config.head, targetOverride: config.targetColumn });
    if (!resolved.ok) return fail(resolved.message);
    const { head } = resolved;
    const targetColumn = head.targetColumn;
    if (!targetColumn) return fail(`Model "${modelAsset.name}" doesn't record what it predicts — set the target column in this step's settings.`);
    const taskType = head.taskType;
    const classNames = head.classNames;
    const isRegression = taskType === "regression";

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
    const featureColumns = (featureNames ?? []).map((name) => columnOf(df, name));
    const missingFeatures = (featureNames ?? []).filter((_, i) => !featureColumns[i]);
    if (missingFeatures.length > 0) return fail(`The data is missing the model's feature column(s): ${missingFeatures.join(", ")}.`);
    const mediaColumn = images ? columnOf(df, "media_ref") : undefined;
    if (images && !mediaColumn) return fail('The model reads images, but the data has no "media_ref" column — connect it to a dataset of images (a manifest with one row per image).');

    let excludedMissingTarget = 0;
    let excludedUnknownLabel = 0;
    let excludedNoImage = 0;
    const scored: { features: number[]; ref?: string; label: string | number }[] = [];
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
      if (mediaColumn) {
        const ref = mediaColumn.values[i];
        if (isMissing(ref)) {
          excludedNoImage++;
          continue;
        }
        scored.push({ features: [], ref: String(ref), label: value as string | number });
      } else {
        scored.push({ features: featureColumns.map((c) => Number(c!.values[i]) || 0), label: value as string | number });
      }
    }
    if (scored.length === 0) {
      return fail(`The data has no usable "${config.partition}" rows to evaluate on${excludedMissingTarget + excludedUnknownLabel > 0 ? ` (${excludedMissingTarget + excludedUnknownLabel} were excluded for a missing or unseen target)` : ""}.`);
    }

    // ── The predictions ──────────────────────────────────────────────────────
    ctx.onProgress?.(null, `Predicting ${scored.length.toLocaleString()} row(s)…`);
    let rows: number[][];
    try {
      const common = {
        artifact,
        headIndex: head.index,
        signal: ctx.cancellationSignal,
        workerFactory: ctx.runtimeServices?.tfjsWorkerFactory as (() => TfjsWorkerLike) | undefined,
        label: operationLabel("ml.evaluateModel"),
        onWaiting: (message: string) => ctx.onProgress?.(null, message),
        onProgress: (done: number, total: number) => ctx.onProgress?.(done / total, `Predicted ${done.toLocaleString()} of ${total.toLocaleString()} row(s)`),
        onOutput: (text: string, level?: string) => ctx.onLog?.(level === "error" ? "error" : level === "warn" ? "warn" : "info", text),
      };
      rows = images ? await predictImages({ ...common, projectId: config.projectId, refs: scored.map((r) => r.ref!) }) : await predictRows({ ...common, features: scored.map((r) => r.features) });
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
    const evaluation = upsertStepAsset(
      {
        type: "evaluationRun",
        name: `${modelAsset.name}${head.multi ? ` [${head.name}]` : ""} — ${config.partition} evaluation`,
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
          ...(head.multi ? { head: head.name } : {}),
          modelAssetId: modelAsset.id,
          dataVersionId: dataVersion.id,
          rows: { scored: scored.length, excludedMissingTarget, excludedUnknownLabel, ...(images ? { excludedNoImage } : {}) },
          metrics,
        },
      },
      config.projectId,
      { runId: ctx.runId, nodeId: ctx.nodeId, attemptId: ctx.attemptId },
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
    return { ok: true, outputs: { metrics: output }, diagnostics: [`Evaluated "${modelAsset.name}"${head.multi ? ` (output "${head.name}", predicting ${targetColumn})` : ""} on ${scored.length} ${config.partition} row(s): ${headline}.`] };
  },
};
