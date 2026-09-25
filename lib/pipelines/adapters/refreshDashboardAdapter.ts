// Refreshes the project's dashboard from a pipeline: the data this step receives becomes the next
// version of the dataset the dashboard reads, once every column the dashboard needs is confirmed to be
// there — and the refresh is recorded as a `reportSnapshot` (which dataset version fed the report,
// which fields were checked, and the layout it was refreshed under). Nothing is published when the
// check fails, so the dashboard is never refreshed onto data it cannot draw.
//
// What is NOT done here: the dashboard still draws from the dataset's current version rather than a
// pinned one, and nothing computed from the data is stored — see the snapshot's note.

import { DASHBOARD_ASSET_ID, loadDashboardDocument } from "@/lib/dashboard-store";
import { getAsset, upsertAsset } from "@/lib/project-store";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import { loadVersionFrame, ML_MAX_ROWS } from "../assets/loadVersionFrame";
import { getDatasetRow, resolveOutputDataset } from "../assets/outputDataset";
import { publishDataFrameAsVersion } from "../assets/publishDataFrameAsVersion";
import { checkDashboardFields, collectDashboardFieldRefs, dashboardLayoutHash, describeFieldProblems } from "../report/dashboardBindings";
import { refreshDashboardAdapterConfigSchema } from "../schemas";
import type { ArtifactReference, ExecuteContext, ExecuteResult, OperationAdapter, ValidateResult } from "../types";

export interface RefreshDashboardAdapterConfig {
  projectId: string;
  datasetId: string;
}

export const SNAPSHOT_NOTE = "Records which dataset version fed the dashboard and that its fields were checked. The dashboard still draws from the dataset's newest version; computed results are not stored.";

export const refreshDashboardAdapter: OperationAdapter<RefreshDashboardAdapterConfig> = {
  operationId: "report.refreshDashboard",
  operationVersion: 1,
  owningModule: "visuals",
  inputPorts: [{ name: "data", kind: "Dataset", required: true }],
  outputPorts: [{ name: "snapshot", kind: "ReportSnapshot", required: true }],
  requiredCapabilities: ["manualExecution"],
  sideEffects: "writes-artifact",
  capabilities: {
    cancellation: false,
    resume: false,
    batching: false,
    retries: false,
    samplePreview: false,
    deterministicCaching: false,
    fitApplyModes: false,
  },

  async validate(config: RefreshDashboardAdapterConfig): Promise<ValidateResult> {
    const parsed = refreshDashboardAdapterConfigSchema.safeParse(config);
    if (!parsed.success) {
      return { ok: false, issues: parsed.error.issues.map((issue) => ({ severity: "error" as const, message: issue.message })) };
    }
    const doc = loadDashboardDocument(config.projectId);
    if (!doc) return { ok: false, issues: [{ severity: "error", message: "This project has no saved dashboard to refresh — build one in the Dashboard view first." }] };
    if (collectDashboardFieldRefs(doc, config.datasetId).widgetCount === 0) {
      const name = getAsset(config.datasetId, config.projectId)?.name ?? config.datasetId;
      return { ok: false, issues: [{ severity: "error", message: `No widget of the dashboard reads "${name}".` }] };
    }
    return { ok: true, issues: [] };
  },

  async execute(ctx: ExecuteContext<RefreshDashboardAdapterConfig>): Promise<ExecuteResult> {
    const { config } = ctx;
    const fail = (reason: string): ExecuteResult => ({ ok: false, outputs: {}, diagnostics: [], reason });
    const engine = ctx.runtimeServices?.engine as EngineHandle | undefined;
    if (!engine) return fail("refreshDashboardAdapter requires ctx.runtimeServices.engine (an EngineHandle).");

    const doc = loadDashboardDocument(config.projectId);
    if (!doc) return fail("This project has no saved dashboard to refresh — build one in the Dashboard view first.");
    const slot = await getDatasetRow(config.projectId, config.datasetId);
    if (!slot) return fail("The dataset the dashboard reads no longer exists.");
    const refs = collectDashboardFieldRefs(doc, config.datasetId);
    if (refs.widgetCount === 0) return fail(`No widget of the dashboard reads "${slot.name}".`);
    const layoutBefore = await dashboardLayoutHash(doc);

    const loaded = await loadVersionFrame({
      projectId: config.projectId,
      ref: ctx.inputs.data,
      engine,
      tableName: `pipe-report-${ctx.runId}-${ctx.nodeId}`,
      label: 'The "data" input',
    });
    if (!loaded.ok) return fail(loaded.message);
    const { df, version: inputVersion } = loaded;
    if (df.rowCount > ML_MAX_ROWS) return fail(`The data has ${df.rowCount.toLocaleString()} rows; refreshing a dashboard from it is limited to ${ML_MAX_ROWS.toLocaleString()}.`);

    // Every column the dashboard reads must be there, before anything is published.
    const check = checkDashboardFields(refs, df.columns.map((c) => ({ name: c.name, type: c.type })));
    if (!check.ok) return fail(`This data doesn't fit the dashboard, so it was not refreshed: ${describeFieldProblems(check)}.`);

    // The data becomes the dataset's next version — unless the upstream step already wrote it there.
    let versionId = inputVersion.id;
    if (ctx.inputs.data.assetId !== config.datasetId) {
      try {
        await resolveOutputDataset({
          projectId: config.projectId,
          definitionId: ctx.definitionId,
          nodeId: ctx.nodeId,
          policy: { mode: "existing", datasetId: config.datasetId },
          origin: "transform",
          defaultName: slot.name,
          inputDatasetIds: [ctx.inputs.data.assetId!],
        });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
      const published = await publishDataFrameAsVersion({
        projectId: config.projectId,
        commit: { runId: ctx.runId, nodeId: ctx.nodeId, attemptId: ctx.attemptId },
        datasetId: config.datasetId,
        df,
        createdBy: "transform",
        label: "dashboard refresh",
        inputVersionIds: [inputVersion.id],
      });
      versionId = published.id;
    }

    const docAfter = loadDashboardDocument(config.projectId);
    const layoutAfter = docAfter ? await dashboardLayoutHash(docAfter) : layoutBefore;
    const layoutChanged = layoutAfter !== layoutBefore;
    const versionAsset = getAsset(versionId, config.projectId);
    const versionNumber = typeof versionAsset?.metadata?.versionNumber === "number" ? (versionAsset.metadata.versionNumber as number) : undefined;

    const snapshot = upsertAsset(
      {
        type: "reportSnapshot",
        name: `Dashboard refresh — ${slot.name}${versionNumber ? ` v${versionNumber}` : ""}`,
        status: "ready",
        module: "visuals",
        inputs: [versionId, getAsset(DASHBOARD_ASSET_ID, config.projectId) ? DASHBOARD_ASSET_ID : undefined].filter((id): id is string => !!id && !!getAsset(id, config.projectId)),
        metadata: {
          source: "pipeline",
          pipelineRunId: ctx.runId,
          definitionId: ctx.definitionId,
          nodeId: ctx.nodeId,
          dashboardAssetId: DASHBOARD_ASSET_ID,
          layoutHash: layoutBefore,
          layoutChangedDuringRun: layoutChanged,
          bindings: [{ slotDatasetId: config.datasetId, datasetName: slot.name, versionId, versionNumber, rows: df.rowCount, columns: df.columns.map((c) => c.name), publishedFromDatasetId: ctx.inputs.data.assetId }],
          fieldCheck: { checked: check.checked, missing: [], notNumeric: [] },
          widgetCount: refs.widgetCount,
          note: SNAPSHOT_NOTE,
          generatedAt: Date.now(),
        },
      },
      config.projectId,
    );
    if (!snapshot) return fail("The refresh could not be recorded in the project.");

    const output: ArtifactReference = {
      kind: "ReportSnapshot",
      projectId: config.projectId,
      assetId: snapshot.id,
      versionId,
      producedByOperationId: "report.refreshDashboard",
      completeness: "full",
      label: `${slot.name}${versionNumber ? ` v${versionNumber}` : ""} · ${refs.widgetCount} widget${refs.widgetCount === 1 ? "" : "s"} checked`,
    };
    return {
      ok: true,
      outputs: { snapshot: output },
      diagnostics: [
        `Dashboard refreshed from ${slot.name}${versionNumber ? ` v${versionNumber}` : ""}: ${check.checked} field(s) across ${refs.widgetCount} widget(s) checked.`,
        ...(layoutChanged ? ["The dashboard's layout was edited while this ran; the snapshot records the layout it started with."] : []),
      ],
    };
  },
};
