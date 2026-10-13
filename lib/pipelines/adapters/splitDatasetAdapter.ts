// Assigns every row of a dataset to a train, validation or test partition — the pipeline's
// "Split dataset" step. It runs the registered `split-dataset` transform (seeded, so the same seed
// on the same rows always gives the same split) and publishes the result as a version of the node's
// output dataset with an added `split` column, which is exactly what Model Builder's generated
// training code and the Evaluate step read. Its output kind is `DatasetPartitions`: a dataset
// version whose rows carry their partition.
//
// Self-registers the transform registry so a run never depends on which panels were opened.
import "@/lib/ml/preprocessing/transforms/index";

import { getTransform } from "@/lib/ml/preprocessing/registry";
import type { DataFrame } from "@/lib/ml/preprocessing/types";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import { getDatasetRow, resolveOutputDataset } from "../assets/outputDataset";
import { publishDataFrameAsVersion } from "../assets/publishDataFrameAsVersion";
import { columnOf, loadVersionFrame, ML_MAX_ROWS } from "../assets/loadVersionFrame";
import type { SplitMode } from "../ml/splitDefaults";
import { splitDatasetAdapterConfigSchema } from "../schemas";
import type { ArtifactReference, DatasetOutputPolicy, ExecuteContext, ExecuteResult, OperationAdapter, ValidateResult } from "../types";

export interface SplitDatasetAdapterConfig {
  projectId: string;
  trainFraction: number;
  valFraction: number;
  splitMode: SplitMode;
  randomSeed: number;
  stratifyColumn?: string;
  output?: DatasetOutputPolicy;
}

/** A column with this many distinct values relative to its rows is an identifier, not a class: a
 *  stratified split on it puts every row into its own group and sends them all to train. */
const ID_LIKE_UNIQUE_RATIO = 0.5;
const ID_LIKE_MIN_UNIQUE = 20;

function stratifyColumnProblem(df: DataFrame, name: string): string | null {
  const column = columnOf(df, name);
  if (!column) return `The stratify column "${name}" isn't in this dataset.`;
  const unique = new Set(column.values.map((v) => String(v))).size;
  if (unique > ID_LIKE_MIN_UNIQUE && unique / Math.max(1, df.rowCount) > ID_LIKE_UNIQUE_RATIO) {
    return `"${name}" has ${unique} distinct values across ${df.rowCount} rows, it looks like an ID rather than a class, so stratifying on it would not keep class proportions.`;
  }
  return null;
}

export const splitDatasetAdapter: OperationAdapter<SplitDatasetAdapterConfig> = {
  operationId: "ml.splitDataset",
  operationVersion: 1,
  owningModule: "ml",
  inputPorts: [{ name: "data", kind: "Dataset", required: true }],
  outputPorts: [{ name: "partitions", kind: "DatasetPartitions", required: true }],
  requiredCapabilities: ["manualExecution"],
  cacheResult: true,
  sideEffects: "writes-artifact",
  capabilities: {
    cancellation: false,
    resume: false,
    batching: false,
    retries: false,
    samplePreview: false,
    deterministicCaching: true,
    fitApplyModes: false,
  },

  async validate(config: SplitDatasetAdapterConfig): Promise<ValidateResult> {
    const parsed = splitDatasetAdapterConfigSchema.safeParse(config);
    if (!parsed.success) {
      return { ok: false, issues: parsed.error.issues.map((issue) => ({ severity: "error" as const, message: issue.message })) };
    }
    if (config.output?.mode === "existing") {
      const target = await getDatasetRow(config.projectId, config.output.datasetId);
      if (!target || target.deletedAt) {
        return { ok: false, issues: [{ severity: "error", message: `Output dataset "${config.output.datasetId}" doesn't exist in this project.` }] };
      }
    }
    return { ok: true, issues: [] };
  },

  async execute(ctx: ExecuteContext<SplitDatasetAdapterConfig>): Promise<ExecuteResult> {
    const { config } = ctx;
    const fail = (reason: string): ExecuteResult => ({ ok: false, outputs: {}, diagnostics: [], reason });
    const engine = ctx.runtimeServices?.engine as EngineHandle | undefined;
    if (!engine) return fail("splitDatasetAdapter requires ctx.runtimeServices.engine (an EngineHandle).");

    const parsed = splitDatasetAdapterConfigSchema.safeParse(config);
    if (!parsed.success) return fail(parsed.error.issues[0].message);

    const loaded = await loadVersionFrame({
      projectId: config.projectId,
      ref: ctx.inputs.data,
      engine,
      tableName: `pipe-split-${ctx.runId}-${ctx.nodeId}`,
      label: 'The "data" input',
    });
    if (!loaded.ok) return fail(loaded.message);
    if (loaded.df.rowCount > ML_MAX_ROWS) {
      return fail(`This dataset has ${loaded.df.rowCount.toLocaleString()} rows; splitting in the browser is limited to ${ML_MAX_ROWS.toLocaleString()}.`);
    }
    if (loaded.df.rowCount < 3) return fail(`This dataset has only ${loaded.df.rowCount} row(s), too few to split into train, validation and test.`);

    // An existing `split` column would be joined by a second one from the transform, and anything
    // reading "split" would pick up the old assignment.
    const source: DataFrame = { ...loaded.df, columns: loaded.df.columns.filter((c) => c.name !== "split") };

    if (config.splitMode === "stratified") {
      const problem = stratifyColumnProblem(source, config.stratifyColumn!);
      if (problem) return fail(problem);
    }

    const transform = getTransform("split-dataset");
    if (!transform) return fail('The "split-dataset" transform is not registered.');
    const { result } = transform.fitTransform(source, {
      trainFraction: config.trainFraction,
      valFraction: config.valFraction,
      testFraction: 1 - config.trainFraction - config.valFraction,
      splitMode: config.splitMode,
      randomSeed: config.randomSeed,
      _targetColumn: config.stratifyColumn,
    } as never);

    let outputDatasetId: string;
    try {
      const inputName = (await getDatasetRow(config.projectId, ctx.inputs.data.assetId!))?.name ?? "dataset";
      const output = await resolveOutputDataset({
        projectId: config.projectId,
        definitionId: ctx.definitionId,
        nodeId: ctx.nodeId,
        policy: config.output,
        origin: "preprocessing_output",
        defaultName: `${inputName} (split)`,
        inputDatasetIds: [ctx.inputs.data.assetId!],
        inheritMlSchemaFrom: ctx.inputs.data.assetId,
      });
      outputDatasetId = output.datasetId;
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }

    const version = await publishDataFrameAsVersion({
      projectId: config.projectId,
      commit: { runId: ctx.runId, nodeId: ctx.nodeId, attemptId: ctx.attemptId },
      engine,
      datasetId: outputDatasetId,
      df: result.df,
      createdBy: "prepflow",
      label: result.diagnostics[0],
      inputVersionIds: [loaded.version.id],
    });

    const partitions: ArtifactReference = {
      kind: "DatasetPartitions",
      projectId: config.projectId,
      assetId: outputDatasetId,
      versionId: version.id,
      producedByOperationId: "ml.splitDataset",
      completeness: "full",
    };
    return { ok: true, outputs: { partitions }, diagnostics: result.diagnostics };
  },
};
