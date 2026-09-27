// Replaces whole partitions of a table (a dataset) with the connected rows: the value in the partition column says which partition a
// row belongs to, every existing row of a partition that arrives again is replaced by the arriving rows of it, and partitions
// that don't arrive stay as they are. Each change is one new version of the table. Put after a step that reads one time window
// (a Backfill run gives it a window per run) it makes re-running a window give the same table instead of duplicating it — and
// lets a row that disappeared from the source disappear from its partition too, which Upsert Rows can't do.
//
// Replacing the same rows again gives the same table, so a retried or repeated step can't duplicate anything; when nothing
// changes no version is added. The rows are merged in the browser (each side is limited like other data steps).

import type { EngineHandle } from "@/lib/dataHub/engine/types";
import type { DataFrame } from "@/lib/ml/preprocessing/types";
import { loadVersionFrame, ML_MAX_ROWS } from "../assets/loadVersionFrame";
import { getDatasetRow, resolveOutputDataset } from "../assets/outputDataset";
import { publishDataFrameAsVersion } from "../assets/publishDataFrameAsVersion";
import { resolveDatasetVersion } from "../assets/resolveDatasetVersion";
import { replacePartitions } from "../data/replacePartitions";
import { replacePartitionsAdapterConfigSchema } from "../schemas";
import type { ArtifactReference, DatasetOutputPolicy, ExecuteContext, ExecuteResult, OperationAdapter, ValidateResult } from "../types";

export interface ReplacePartitionsAdapterConfig {
  projectId: string;
  /** The column whose value says which partition a row belongs to (a month, a day, a region). */
  partitionColumn: string;
  /** The table being kept; defaults to a dedicated dataset for this step. */
  output?: DatasetOutputPolicy;
}

/** A table larger than this is refused rather than risk exhausting the tab's memory. */
const MAX_TABLE_ROWS = 1_000_000;

export const replacePartitionsAdapter: OperationAdapter<ReplacePartitionsAdapterConfig> = {
  operationId: "data.replacePartitions",
  operationVersion: 1,
  owningModule: "dataHub",
  inputPorts: [{ name: "data", kind: "Dataset", required: true }],
  outputPorts: [{ name: "output", kind: "Dataset", required: true }],
  requiredCapabilities: ["manualExecution"],
  sideEffects: "writes-artifact",
  capabilities: {
    cancellation: false,
    resume: false,
    batching: false,
    retries: false,
    samplePreview: false,
    // The result depends on the table as it is when the step runs, not only on its inputs.
    deterministicCaching: false,
    fitApplyModes: false,
  },

  async validate(config: ReplacePartitionsAdapterConfig): Promise<ValidateResult> {
    const parsed = replacePartitionsAdapterConfigSchema.safeParse(config);
    if (!parsed.success) {
      return { ok: false, issues: parsed.error.issues.map((issue) => ({ severity: "error" as const, message: issue.message })) };
    }
    return { ok: true, issues: [] };
  },

  async execute(ctx: ExecuteContext<ReplacePartitionsAdapterConfig>): Promise<ExecuteResult> {
    const { config } = ctx;
    const fail = (reason: string): ExecuteResult => ({ ok: false, outputs: {}, diagnostics: [], reason });
    const engine = ctx.runtimeServices?.engine as EngineHandle | undefined;
    if (!engine) return fail("replacePartitionsAdapter requires ctx.runtimeServices.engine (an EngineHandle).");

    const input = ctx.inputs.data;
    const incoming = await loadVersionFrame({ projectId: config.projectId, ref: input, engine, tableName: `pipe-partitions-${ctx.runId}-${ctx.nodeId}-in`, label: 'The "data" input' });
    if (!incoming.ok) return fail(incoming.message);
    if (incoming.df.rowCount > ML_MAX_ROWS) return fail(`The incoming rows number ${incoming.df.rowCount.toLocaleString()}; replacing partitions with them in the browser is limited to ${ML_MAX_ROWS.toLocaleString()}.`);
    const inputDatasetId = input.assetId!;

    const inputName = (await getDatasetRow(config.projectId, inputDatasetId))?.name ?? "dataset";
    let destinationId: string;
    try {
      const resolved = await resolveOutputDataset({
        projectId: config.projectId,
        definitionId: ctx.definitionId,
        nodeId: ctx.nodeId,
        policy: config.output,
        origin: "transform",
        defaultName: `${inputName} (partitioned)`,
        inputDatasetIds: [inputDatasetId],
        inheritMlSchemaFrom: inputDatasetId,
      });
      destinationId = resolved.datasetId;
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }

    // The table as it is now. A dataset that has only its empty first version, or none with data yet, is an empty table.
    const current = await resolveDatasetVersion(config.projectId, destinationId, { policy: "latestReady" });
    const hasData = current.ok && !!current.version.primaryAssetPath && (current.version.stats.rowCount ?? 1) > 0;
    let existing: DataFrame | null = null;
    if (current.ok && hasData) {
      const loaded = await loadVersionFrame({
        projectId: config.projectId,
        ref: { kind: "Dataset", projectId: config.projectId, assetId: destinationId, versionId: current.version.id },
        engine,
        tableName: `pipe-partitions-${ctx.runId}-${ctx.nodeId}-table`,
        label: "The table being updated",
      });
      if (!loaded.ok) return fail(loaded.message);
      if (loaded.df.rowCount > MAX_TABLE_ROWS) return fail(`The table has ${loaded.df.rowCount.toLocaleString()} rows; updating it in the browser is limited to ${MAX_TABLE_ROWS.toLocaleString()}.`);
      existing = loaded.df;
    }

    const merged = replacePartitions(existing, incoming.df, config.partitionColumn);
    if (!merged.ok) return fail(merged.message);
    if (merged.df.rowCount > MAX_TABLE_ROWS) return fail(`The table would have ${merged.df.rowCount.toLocaleString()} rows; updating it in the browser is limited to ${MAX_TABLE_ROWS.toLocaleString()}.`);
    const extras = merged.addedColumns.length > 0 ? ` (new column${merged.addedColumns.length === 1 ? "" : "s"}: ${merged.addedColumns.join(", ")})` : "";

    // Nothing to change: keep the table's current version rather than add an identical one.
    if (existing && current.ok && merged.unchanged) {
      const ref: ArtifactReference = {
        kind: "Dataset",
        projectId: config.projectId,
        assetId: destinationId,
        versionId: current.version.id,
        producedByOperationId: "data.replacePartitions",
        completeness: "full",
        label: `${existing.rowCount} rows · ${existing.columns.length} columns`,
      };
      const note = `Nothing to change — ${merged.replaced.toLocaleString()} partition${merged.replaced === 1 ? "" : "s"} already held exactly these rows (${existing.rowCount.toLocaleString()} rows, v${current.version.versionNumber}).`;
      return { ok: true, outputs: { output: ref }, diagnostics: [note], note };
    }

    const version = await publishDataFrameAsVersion({
      projectId: config.projectId,
      commit: { runId: ctx.runId, nodeId: ctx.nodeId, attemptId: ctx.attemptId },
      datasetId: destinationId,
      df: merged.df,
      createdBy: "transform",
      label: `Partitions: ${merged.replaced} replaced, ${merged.added} added`,
      inputVersionIds: [input.versionId!, ...(current.ok && hasData ? [current.version.id] : [])],
    });
    const output: ArtifactReference = {
      kind: "Dataset",
      projectId: config.projectId,
      assetId: destinationId,
      versionId: version.id,
      producedByOperationId: "data.replacePartitions",
      completeness: "full",
      label: `${merged.df.rowCount} rows · ${merged.df.columns.length} columns`,
    };
    const note = `${merged.replaced.toLocaleString()} partition${merged.replaced === 1 ? "" : "s"} replaced (${merged.rowsRemoved.toLocaleString()} rows out), ${merged.added.toLocaleString()} added — ${merged.rowsAdded.toLocaleString()} rows in; the table now has ${merged.df.rowCount.toLocaleString()} rows (v${version.versionNumber}).${extras}`;
    return { ok: true, outputs: { output }, diagnostics: [note], note };
  },
};
