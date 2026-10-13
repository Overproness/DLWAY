// Scores a trained model on one or more partitions ("train", "val", "test") of a split dataset and registers each score as an `evaluationRun` asset,
// which is what the run details and the Compare models page read the numbers back from.
//
// A neural network's predictions are made in a TF.js worker, decoded exactly the way the training script encoded its targets; a classical model
// (see lib/ml/classical/) is scored in place from the data it was saved as. Either way the predictions are reduced to metrics on the main thread
// (lib/ml/metrics.ts, lib/ml/scoreMetrics.ts).
//
// Feature encoding mirrors training. A neural network reads each feature column as `Number(value) || 0`, in the order the model was trained with (the
// artifact's `featureNames`); a classical model reads each column the way its own script did (its saved encoding).
//
// One step can score several partitions: each gets its own record, and the step's `metrics` output is the one that says most about how the model does
// on rows it has not seen (test, else validation, else train).

import { getAsset, type ProjectAsset } from "@/lib/project-store";
import { upsertStepAsset } from "../assets/commitProvenance";
import { classificationMetrics, regressionMetrics } from "@/lib/ml/metrics";
import { scoreSummary, type ScoreSummary } from "@/lib/ml/scoreMetrics";
import { decodeClassification, decodeRegression } from "@/lib/ml/predictions";
import { loadModelArtifact } from "@/lib/ml/modelArtifactStore";
import { encoderInputColumn, modelReadsImages, resolveModelHead } from "@/lib/ml/modelHeads";
import { encodeRowsForHead } from "@/lib/ml/encodedRows";
import { EncoderCancelled } from "@/lib/ml/encoders";
import { isClassicalModelAsset } from "@/lib/ml/classical/register";
import { loadClassicalModel } from "@/lib/ml/classical/store";
import { scoreClassicalRecords } from "@/lib/ml/classical/score";
import type { ClassicalModelFile } from "@/lib/ml/classical/types";
import type { ModelArtifactFile, ModelEncoderRef } from "@/lib/ml/modelArtifact";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import type { TfjsWorkerLike } from "@/lib/runtime/tfjsClient";
import { columnOf, frameToRecords, isMissing, loadVersionFrame, ML_MAX_ROWS } from "../assets/loadVersionFrame";
import { predictImages, predictRows } from "../ml/predictRows";
import { isTransientTfjsFailure, TfjsRunCancelled } from "../ml/tfjsRun";
import { evaluateModelAdapterConfigSchema } from "../schemas";
import type { ArtifactReference, ExecuteContext, ExecuteResult, OperationAdapter, ValidateResult } from "../types";
import { operationLabel } from "@/lib/pipelines/operations/operationInfo";

export type EvaluationPartition = "test" | "val" | "train";

export interface EvaluateModelAdapterConfig {
  projectId: string;
  /** The partition to score. Used when `partitions` is not set (a step saved before one step could score several). */
  partition: EvaluationPartition;
  /** The partitions to score, one record each. A partition the data has no rows for is skipped when others remain. */
  partitions?: EvaluationPartition[];
  /** The column the model predicts — needed only for a model that doesn't record it (one imported
   *  from disk); otherwise the model's own target is used. */
  targetColumn?: string;
  /** For a model with several outputs: which one to score, by name (the first when omitted). */
  head?: string;
  /** For a head on an encoder: the text (or `media_ref`) column it reads, when the model does not record one. */
  inputColumn?: string;
}

/** The order the headline score is chosen in: rows the model has never seen say the most about it. */
const HEADLINE_ORDER: EvaluationPartition[] = ["test", "val", "train"];

/** The partitions a step scores, de-duplicated, in the order the headline prefers. */
export function partitionsOf(config: Pick<EvaluateModelAdapterConfig, "partition" | "partitions">): EvaluationPartition[] {
  const wanted = new Set<EvaluationPartition>(config.partitions && config.partitions.length > 0 ? config.partitions : [config.partition]);
  return HEADLINE_ORDER.filter((p) => wanted.has(p));
}

type ResolvedHead = Extract<ReturnType<typeof resolveModelHead>, { ok: true }>["head"];

interface ScoredPartition {
  partition: EvaluationPartition;
  rows: { scored: number; excludedMissingTarget: number; excludedUnknownLabel: number; excludedNoImage?: number; excludedNoInput?: number; excludedUnreadable?: number };
  metrics: ReturnType<typeof classificationMetrics> | ReturnType<typeof regressionMetrics>;
  scores?: ScoreSummary;
}

type PartitionResult = { ok: true; value: ScoredPartition } | { ok: false; reason: string; transient?: boolean; empty?: boolean };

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

    // A classical model is scored in place from the data it was saved as; a neural network by a TF.js worker.
    let classical: ClassicalModelFile | null = null;
    let artifact: ModelArtifactFile | null = null;
    if (isClassicalModelAsset(modelAsset)) {
      classical = await loadClassicalModel(config.projectId, hash);
      if (!classical) return fail(`The stored copy of model "${modelAsset.name}" is missing or damaged, train it again.`);
    } else {
      artifact = await loadModelArtifact(config.projectId, hash);
      if (!artifact) return fail(`The stored copy of model "${modelAsset.name}" is missing or damaged, train it again.`);
    }

    // What the model reads and predicts.
    let images = false;
    let encoderRef: ModelEncoderRef | undefined;
    let featureNames: string[] | undefined;
    let head: ResolvedHead | undefined;
    let targetColumn: string | undefined;
    let taskType: "classification" | "binary" | "regression";
    let classNames: string[];
    if (classical) {
      featureNames = classical.encoding.headers;
      targetColumn = config.targetColumn?.trim() || classical.targetColumn;
      taskType = classical.task === "regression" ? "regression" : "classification";
      classNames = classical.classes ?? [];
    } else {
      // A model that reads images is fed from the manifest's `media_ref` column; any other from the columns it was trained on.
      // A head on a pretrained encoder reads what the encoder makes of one text or picture, so it is fed from that column, not from table columns.
      encoderRef = artifact!.encoder;
      images = !encoderRef && modelReadsImages(artifact!);
      featureNames = images || encoderRef ? [] : (artifact!.featureNames ?? (modelAsset.metadata?.featureNames as string[] | undefined));
      if (!images && !encoderRef && !featureNames?.length) return fail(`Model "${modelAsset.name}" doesn't record which columns feed it, so it can't be scored on a dataset.`);
      // Which output is scored: the model's only one, or — for a model with several — the one this step names (the first by default).
      const resolved = resolveModelHead({ artifact: artifact!, metadata: modelAsset.metadata ?? {}, modelName: modelAsset.name, headName: config.head, targetOverride: config.targetColumn, allowEncoder: true });
      if (!resolved.ok) return fail(resolved.message);
      head = resolved.head;
      targetColumn = head.targetColumn;
      taskType = head.taskType;
      classNames = head.classNames;
    }
    if (!targetColumn) return fail(`Model "${modelAsset.name}" doesn't record what it predicts, set the target column in this step's settings.`);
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
    if (!splitColumn) return fail('The data has no "split" column, connect this step to a Split Dataset step.');
    const target = columnOf(df, targetColumn);
    if (!target) return fail(`The data has no "${targetColumn}" column, which model "${modelAsset.name}" was trained to predict.`);
    const featureColumns = (featureNames ?? []).map((name) => columnOf(df, name));
    const missingFeatures = (featureNames ?? []).filter((_, i) => !featureColumns[i]);
    if (missingFeatures.length > 0) return fail(`The data is missing the model's feature column(s): ${missingFeatures.join(", ")}.`);
    const mediaColumn = images ? columnOf(df, "media_ref") : undefined;
    if (images && !mediaColumn) return fail('The model reads images, but the data has no "media_ref" column, connect it to a dataset of images (a manifest with one row per image).');
    const inputColumnName = encoderRef ? encoderInputColumn(encoderRef, modelAsset.metadata ?? {}, config.inputColumn) : null;
    if (encoderRef && !inputColumnName) return fail(`Model "${modelAsset.name}" reads text through ${encoderRef.modelId} but does not record which column, so name it in this step's settings (Input column).`);
    const encoderColumn = encoderRef ? columnOf(df, inputColumnName!) : undefined;
    if (encoderRef && !encoderColumn) return fail(`The data has no "${inputColumnName}" column, which model "${modelAsset.name}" reads${encoderRef.kind === "image" ? " (a manifest with one row per image names its pictures in media_ref)" : ""}.`);

    // ── One partition ────────────────────────────────────────────────────────
    const scorePartition = async (partition: EvaluationPartition): Promise<PartitionResult> => {
      let excludedMissingTarget = 0;
      let excludedUnknownLabel = 0;
      let excludedNoImage = 0;
      let excludedNoInput = 0;
      let kept: { row: number; label: string | number; ref?: string }[] = [];
      for (let i = 0; i < df.rowCount; i++) {
        if (splitColumn.values[i] !== partition) continue;
        const value = target.values[i];
        if (isMissing(value)) {
          excludedMissingTarget++;
          continue;
        }
        if (isRegression ? Number.isNaN(Number(value)) : !classNames.includes(String(value))) {
          excludedUnknownLabel++;
          continue;
        }
        if (encoderColumn) {
          const raw = encoderColumn.values[i];
          if (isMissing(raw) || String(raw).trim() === "") {
            excludedNoInput++;
            continue;
          }
          kept.push({ row: i, label: value as string | number, ref: String(raw) });
          continue;
        }
        if (mediaColumn) {
          const ref = mediaColumn.values[i];
          if (isMissing(ref)) {
            excludedNoImage++;
            continue;
          }
          kept.push({ row: i, label: value as string | number, ref: String(ref) });
        } else {
          kept.push({ row: i, label: value as string | number });
        }
      }
      if (kept.length === 0) {
        return { ok: false, empty: true, reason: `The data has no usable "${partition}" rows to evaluate on${excludedMissingTarget + excludedUnknownLabel > 0 ? ` (${excludedMissingTarget + excludedUnknownLabel} were excluded for a missing or unseen target)` : ""}.` };
      }
      const rowsSummary: ScoredPartition["rows"] = { scored: kept.length, excludedMissingTarget, excludedUnknownLabel, ...(images ? { excludedNoImage } : {}), ...(encoderRef ? { excludedNoInput, excludedUnreadable: 0 } : {}) };

      // A classical model: scored in place.
      if (classical) {
        const result = scoreClassicalRecords(classical, frameToRecords(df, kept.map((k) => k.row)));
        if (result.task === "regression") {
          return { ok: true, value: { partition, rows: rowsSummary, metrics: regressionMetrics(kept.map((k) => Number(k.label)), result.values) } };
        }
        const actual = kept.map((k) => classNames.indexOf(String(k.label)));
        return {
          ok: true,
          value: { partition, rows: rowsSummary, metrics: classificationMetrics(actual, result.predicted, classNames), scores: scoreSummary(result.probabilities, actual, classNames) },
        };
      }

      // A neural network: predictions are made in a TF.js worker.
      ctx.onProgress?.(null, `Predicting ${kept.length.toLocaleString()} ${partition} row(s)…`);
      let rows: number[][];
      try {
        const common = {
          artifact: artifact!,
          headIndex: head!.index,
          signal: ctx.cancellationSignal,
          workerFactory: ctx.runtimeServices?.tfjsWorkerFactory as (() => TfjsWorkerLike) | undefined,
          label: operationLabel("ml.evaluateModel"),
          onWaiting: (message: string) => ctx.onProgress?.(null, message),
          onProgress: (done: number, total: number) => ctx.onProgress?.(done / total, `Predicted ${done.toLocaleString()} of ${total.toLocaleString()} ${partition} row(s)`),
          onOutput: (text: string, level?: string) => ctx.onLog?.(level === "error" ? "error" : level === "warn" ? "warn" : "info", text),
        };
        if (encoderRef) {
          // The encoder reads each text or picture (one at a time for a quantized one, remembering what it already read this session), and
          // the head scores the vectors in the worker as it would any row of numbers. A picture whose file is gone has no vector.
          ctx.onProgress?.(null, `Reading ${kept.length.toLocaleString()} ${partition} row(s) through ${encoderRef.modelId}…`);
          const encoded = await encodeRowsForHead({
            encoder: encoderRef,
            values: kept.map((k) => k.ref!),
            signal: ctx.cancellationSignal,
            onLoading: () => ctx.onProgress?.(null, `Loading ${encoderRef!.modelId}…`),
            onProgress: (p) => ctx.onProgress?.(p.total > 0 ? p.done / p.total : null, `Read ${p.done.toLocaleString()} of ${p.total.toLocaleString()} ${partition} row(s) through the encoder`),
          });
          const readable = kept.map((k, i) => ({ k, vector: encoded.vectors[i] })).filter((entry): entry is { k: (typeof kept)[number]; vector: number[] } => entry.vector !== null);
          if (readable.length === 0) return { ok: false, reason: `None of the ${kept.length.toLocaleString()} ${partition} pictures could be read: their files are not in this browser's storage.` };
          kept = readable.map((entry) => entry.k);
          rowsSummary.scored = kept.length;
          rowsSummary.excludedUnreadable = encoded.unreadable;
          rows = await predictRows({ ...common, features: readable.map((entry) => entry.vector) });
        } else {
          rows = images
            ? await predictImages({ ...common, projectId: config.projectId, refs: kept.map((k) => k.ref!) })
            : await predictRows({ ...common, features: kept.map((k) => featureColumns.map((c) => Number(c!.values[k.row]) || 0)) });
        }
      } catch (err) {
        if (err instanceof TfjsRunCancelled || err instanceof EncoderCancelled) return { ok: false, reason: "Cancelled." };
        return { ok: false, reason: `Prediction failed: ${err instanceof Error ? err.message : String(err)}`, transient: isTransientTfjsFailure(err) };
      }

      if (isRegression) {
        return { ok: true, value: { partition, rows: rowsSummary, metrics: regressionMetrics(kept.map((k) => Number(k.label)), rows.map((row) => decodeRegression(row))) } };
      }
      // Binary models emit one sigmoid probability (index 1 is the second sorted label); multi-class ones a softmax row — the same encoding the
      // generated training code used for its labels.
      const actual = kept.map((k) => classNames.indexOf(String(k.label)));
      const decoded = rows.map((row) => decodeClassification(row, classNames));
      return {
        ok: true,
        value: {
          partition,
          rows: rowsSummary,
          metrics: classificationMetrics(actual, decoded.map((d) => d.index), classNames),
          scores: scoreSummary(decoded.map((d) => d.probabilities), actual, classNames),
        },
      };
    };

    // ── Every partition asked for ────────────────────────────────────────────
    const wanted = partitionsOf(config);
    const scored: ScoredPartition[] = [];
    const skipped: string[] = [];
    for (const partition of wanted) {
      const result = await scorePartition(partition);
      if (result.ok) {
        scored.push(result.value);
      } else if (result.empty && wanted.length > 1) {
        skipped.push(partition);
      } else {
        return fail(result.reason, result.transient);
      }
    }
    if (scored.length === 0) return fail("The data has no usable rows in any of the partitions asked for.");

    // ── The records ──────────────────────────────────────────────────────────
    const inputAssetIds = [modelAsset.id, dataVersion.id].filter((id) => !!getAsset(id, config.projectId));
    const headName = head?.multi ? head.name : undefined;
    const registered: { partition: EvaluationPartition; asset: ProjectAsset }[] = [];
    for (const [index, part] of scored.entries()) {
      const evaluation = upsertStepAsset(
        {
          type: "evaluationRun",
          name: `${modelAsset.name}${headName ? ` [${headName}]` : ""}: ${part.partition} evaluation`,
          status: "ready",
          module: "modelBuilder",
          inputs: inputAssetIds,
          metadata: {
            source: "pipeline",
            pipelineRunId: ctx.runId,
            nodeId: ctx.nodeId,
            partition: part.partition,
            taskType,
            targetColumn,
            ...(headName ? { head: headName } : {}),
            ...(classical ? { classical: true, algorithm: classical.algorithm, engine: "classical" } : {}),
            modelAssetId: modelAsset.id,
            dataVersionId: dataVersion.id,
            rows: part.rows,
            metrics: part.metrics,
            ...(part.scores ? { scores: part.scores } : {}),
          },
        },
        config.projectId,
        { runId: ctx.runId, nodeId: ctx.nodeId, attemptId: ctx.attemptId },
        // The headline record keeps the id a single-partition step always had; the others are told apart by their partition.
        index === 0 ? {} : { role: part.partition },
      );
      if (!evaluation) return fail("The evaluation could not be registered in the project.");
      registered.push({ partition: part.partition, asset: evaluation });
    }

    const output: ArtifactReference = {
      kind: "MetricSet",
      projectId: config.projectId,
      assetId: registered[0].asset.id,
      producedByOperationId: "ml.evaluateModel",
      completeness: "full",
    };
    const describe = (part: ScoredPartition): string => {
      const auc = part.scores?.rocAuc.value;
      return part.metrics.kind === "classification"
        ? `accuracy ${((part.metrics.accuracy ?? 0) * 100).toFixed(1)}%${auc != null ? `, ROC-AUC ${auc.toFixed(3)}` : ""}`
        : `RMSE ${part.metrics.rmse?.toFixed(4)}`;
    };
    const lines = scored.map(
      (part) => `Evaluated "${modelAsset.name}"${head?.multi ? ` (output "${head.name}", predicting ${targetColumn})` : ""} on ${part.rows.scored} ${part.partition} row(s): ${describe(part)}.`,
    );
    if (skipped.length > 0) lines.push(`Skipped ${skipped.join(" and ")}: the data has no usable rows there.`);
    return { ok: true, outputs: { metrics: output }, diagnostics: lines };
  },
};
