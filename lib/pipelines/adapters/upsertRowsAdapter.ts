// Merges the connected rows into a table (a dataset) by key: a row whose key is already there replaces it, a row with a new key
// is added, everything else stays. The table is the step's output dataset — a dedicated one by default, or an existing one
// the person picks — and each change is one new version of it, so the table's history is its versions. Put after "New Rows"
// it keeps a table up to date from data that arrives in pieces.
//
// Merging the same rows twice gives the same table, so a retried or repeated step can't duplicate anything. When there is
// nothing to change no version is added. The rows are merged in the browser (each side is limited like other data steps);
// rows removed from the source are not removed from the table.

import type { EngineHandle } from "@/lib/dataHub/engine/types";
import type { DataFrame } from "@/lib/ml/preprocessing/types";
import { loadVersionFrame, ML_MAX_ROWS } from "../assets/loadVersionFrame";
import { getDatasetRow, resolveOutputDataset } from "../assets/outputDataset";
import { publishDataFrameAsVersion } from "../assets/publishDataFrameAsVersion";
import { resolveDatasetVersion } from "../assets/resolveDatasetVersion";
import { upsertRows } from "../data/upsertRows";
import { upsertRowsAdapterConfigSchema } from "../schemas";
import type { ArtifactReference, DatasetOutputPolicy, ExecuteContext, ExecuteResult, OperationAdapter, ValidateResult } from "../types";

export interface UpsertRowsAdapterConfig {
  projectId: string;
  /** Columns that identify a row (a composite key is fine). At least one. */
  keyColumns: string[];
  /** The table being kept up to date; defaults to a dedicated dataset for this step. */
  output?: DatasetOutputPolicy;
}

/** A table larger than this is refused rather than risk exhausting the tab's memory. */
const MAX_TABLE_ROWS = 1_000_000;

export const upsertRowsAdapter: OperationAdapter<UpsertRowsAdapterConfig> = {
  operationId: "data.upsertRows",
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

  async validate(config: UpsertRowsAdapterConfig): Promise<ValidateResult> {
    const parsed = upsertRowsAdapterConfigSchema.safeParse(config);
    if (!parsed.success) {
      return { ok: false, issues: parsed.error.issues.map((issue) => ({ severity: "error" as const, message: issue.message })) };
    }
    if (new Set(parsed.data.keyColumns).size !== parsed.data.keyColumns.length) {
      return { ok: false, issues: [{ severity: "error", message: "A key column is listed twice." }] };
    }
    return { ok: true, issues: [] };
  },

  async execute(ctx: ExecuteContext<UpsertRowsAdapterConfig>): Promise<ExecuteResult> {
    const { config } = ctx;
    const fail = (reason: string): ExecuteResult => ({ ok: false, outputs: {}, diagnostics: [], reason });
    const engine = ctx.runtimeServices?.engine as EngineHandle | undefined;
    if (!engine) return fail("upsertRowsAdapter requires ctx.runtimeServices.engine (an EngineHandle).");

    const input = ctx.inputs.data;
    const incoming = await loadVersionFrame({ projectId: config.projectId, ref: input, engine, tableName: `pipe-upsert-${ctx.runId}-${ctx.nodeId}-in`, label: 'The "data" input' });
    if (!incoming.ok) return fail(incoming.message);
    if (incoming.df.rowCount > ML_MAX_ROWS) return fail(`The rows to merge in number ${incoming.df.rowCount.toLocaleString()}; merging them in the browser is limited to ${ML_MAX_ROWS.toLocaleString()}.`);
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
        defaultName: `${inputName} (table)`,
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
        tableName: `pipe-upsert-${ctx.runId}-${ctx.nodeId}-table`,
        label: "The table being updated",
      });
      if (!loaded.ok) return fail(loaded.message);
      if (loaded.df.rowCount > MAX_TABLE_ROWS) return fail(`The table has ${loaded.df.rowCount.toLocaleString()} rows; updating it in the browser is limited to ${MAX_TABLE_ROWS.toLocaleString()}.`);
      existing = loaded.df;
    }

    const merged = upsertRows(existing, incoming.df, config.keyColumns);
    if (!merged.ok) return fail(merged.message);
    if (merged.df.rowCount > MAX_TABLE_ROWS) return fail(`The table would have ${merged.df.rowCount.toLocaleString()} rows; updating it in the browser is limited to ${MAX_TABLE_ROWS.toLocaleString()}.`);

    const extras = [
      merged.duplicatesInIncoming > 0 ? `${merged.duplicatesInIncoming.toLocaleString()} repeated key${merged.duplicatesInIncoming === 1 ? "" : "s"} in the new rows (the last one was used)` : "",
      merged.addedColumns.length > 0 ? `new column${merged.addedColumns.length === 1 ? "" : "s"}: ${merged.addedColumns.join(", ")}` : "",
    ].filter(Boolean);
    const suffix = extras.length > 0 ? ` (${extras.join("; ")})` : "";

    // Nothing to change: keep the table's current version rather than add an identical one.
    if (existing && current.ok && merged.added === 0 && merged.updated === 0 && merged.addedColumns.length === 0 && merged.df.rowCount === existing.rowCount) {
      const ref: ArtifactReference = {
        kind: "Dataset",
        projectId: config.projectId,
        assetId: destinationId,
        versionId: current.version.id,
        producedByOperationId: "data.upsertRows",
        completeness: "full",
        label: `${existing.rowCount} rows · ${existing.columns.length} columns`,
      };
      const note = `Nothing to change — the table already has these rows (${existing.rowCount.toLocaleString()} rows, v${current.version.versionNumber}).${suffix}`;
      return { ok: true, outputs: { output: ref }, diagnostics: [note], note };
    }
    if (merged.df.rowCount === 0) return fail("There are no rows to merge in and the table is empty, so there is nothing to keep.");

    const version = await publishDataFrameAsVersion({
      projectId: config.projectId,
      commit: { runId: ctx.runId, nodeId: ctx.nodeId, attemptId: ctx.attemptId },
      datasetId: destinationId,
      df: merged.df,
      createdBy: "transform",
      label: `Upsert: ${merged.added} added, ${merged.updated} updated`,
      inputVersionIds: [input.versionId!, ...(current.ok && hasData ? [current.version.id] : [])],
    });
    const output: ArtifactReference = {
      kind: "Dataset",
      projectId: config.projectId,
      assetId: destinationId,
      versionId: version.id,
      producedByOperationId: "data.upsertRows",
      completeness: "full",
      label: `${merged.df.rowCount} rows · ${merged.df.columns.length} columns`,
    };
    const note = `${merged.added.toLocaleString()} added, ${merged.updated.toLocaleString()} updated — the table now has ${merged.df.rowCount.toLocaleString()} rows (v${version.versionNumber}).${suffix}`;
    return { ok: true, outputs: { output }, diagnostics: [note], note };
  },
};
