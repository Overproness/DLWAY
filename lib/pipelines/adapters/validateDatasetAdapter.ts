// Checks a dataset against rules and records a validation report. The dataset's own saved constraints
// (Schema Editor: range, unique, not-null) can be enforced, plus required columns, a minimum row
// count and extra rules written on the step. A broken rule either fails the step — so nothing
// downstream runs on data that broke it — or, when set to warn, lets the run finish "with warnings".
// The dataset passes through unchanged, so the step can sit in the middle of a chain.

import { getAsset } from "@/lib/project-store";
import { upsertStepAsset } from "../assets/commitProvenance";
import type { Constraint } from "@/lib/dataHub/schema/constraints";
import type { DataHubCell } from "@/lib/dataHub/types";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import { loadVersionFrame, ML_MAX_ROWS } from "../assets/loadVersionFrame";
import { getDatasetRow } from "../assets/outputDataset";
import { evaluateRules, summarizeOutcome } from "../data/validateRules";
import { validateDatasetAdapterConfigSchema } from "../schemas";
import type { ArtifactReference, ExecuteContext, ExecuteResult, OperationAdapter, ValidateResult } from "../types";

export interface ValidateDatasetAdapterConfig {
  projectId: string;
  /** Enforce the constraints saved on the dataset in the Schema Editor. */
  useDatasetConstraints: boolean;
  requiredColumns: string[];
  minRows?: number;
  /** Extra rules written on this step. */
  extraConstraints: Constraint[];
  /** What a broken rule does: stop the pipeline here, or let it finish with a warning. */
  onViolation: "fail" | "warn";
}

export const validateDatasetAdapter: OperationAdapter<ValidateDatasetAdapterConfig> = {
  operationId: "data.validateDataset",
  operationVersion: 1,
  owningModule: "dataHub",
  inputPorts: [{ name: "data", kind: "Dataset", required: true }],
  outputPorts: [
    { name: "data", kind: "Dataset", required: true },
    { name: "report", kind: "ValidationReport", required: true },
  ],
  requiredCapabilities: ["manualExecution"],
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

  async validate(config: ValidateDatasetAdapterConfig): Promise<ValidateResult> {
    const parsed = validateDatasetAdapterConfigSchema.safeParse(config);
    if (!parsed.success) {
      return { ok: false, issues: parsed.error.issues.map((issue) => ({ severity: "error" as const, message: issue.message })) };
    }
    const c = parsed.data;
    if (!c.useDatasetConstraints && c.requiredColumns.length === 0 && c.minRows === undefined && c.extraConstraints.length === 0) {
      return { ok: false, issues: [{ severity: "error", message: "This step has nothing to check, turn on the dataset's constraints or add a rule." }] };
    }
    return { ok: true, issues: [] };
  },

  async execute(ctx: ExecuteContext<ValidateDatasetAdapterConfig>): Promise<ExecuteResult> {
    const { config } = ctx;
    const fail = (reason: string): ExecuteResult => ({ ok: false, outputs: {}, diagnostics: [], reason });
    const engine = ctx.runtimeServices?.engine as EngineHandle | undefined;
    if (!engine) return fail("validateDatasetAdapter requires ctx.runtimeServices.engine (an EngineHandle).");

    const loaded = await loadVersionFrame({
      projectId: config.projectId,
      ref: ctx.inputs.data,
      engine,
      tableName: `pipe-validate-${ctx.runId}-${ctx.nodeId}`,
      label: 'The "data" input',
    });
    if (!loaded.ok) return fail(loaded.message);
    const { df, version } = loaded;
    if (df.rowCount > ML_MAX_ROWS) return fail(`The data has ${df.rowCount.toLocaleString()} rows; validating it in the browser is limited to ${ML_MAX_ROWS.toLocaleString()}.`);

    const saved = config.useDatasetConstraints ? ((await getDatasetRow(config.projectId, ctx.inputs.data.assetId!))?.constraints?.list ?? []) : [];
    const headers = df.columns.map((c) => c.name);
    const rows: DataHubCell[][] = Array.from({ length: df.rowCount }, (_, r) => df.columns.map((c) => c.values[r] as DataHubCell));
    const outcome = evaluateRules(headers, rows, { requiredColumns: config.requiredColumns, minRows: config.minRows, constraints: [...saved, ...config.extraConstraints] });
    if (outcome.checks.length === 0) return fail("There is nothing to check: the dataset has no saved constraints and this step adds no rules.");

    const summary = summarizeOutcome(outcome);
    const report = upsertStepAsset(
      {
        type: "validationReport",
        name: `Validation: ${getAsset(ctx.inputs.data.assetId ?? "", config.projectId)?.name ?? "dataset"} ${outcome.passed ? "passed" : "failed"}`,
        status: "ready",
        module: "dataHub",
        inputs: [version.id].filter((id) => !!getAsset(id, config.projectId)),
        metadata: {
          source: "pipeline",
          pipelineRunId: ctx.runId,
          nodeId: ctx.nodeId,
          passed: outcome.passed,
          onViolation: config.onViolation,
          summary,
          rows: outcome.rows,
          checks: outcome.checks,
          dataVersionId: version.id,
          validatedAt: Date.now(),
        },
      },
      config.projectId,
      { runId: ctx.runId, nodeId: ctx.nodeId, attemptId: ctx.attemptId }, { keepOnFailure: true },
    );
    if (!report) return fail("The validation report could not be recorded in the project.");

    const reportRef: ArtifactReference = {
      kind: "ValidationReport",
      projectId: config.projectId,
      assetId: report.id,
      producedByOperationId: "data.validateDataset",
      completeness: "full",
      label: outcome.passed ? "Passed" : `${outcome.failed.length} check${outcome.failed.length === 1 ? "" : "s"} failed`,
    };
    const outputs = { data: ctx.inputs.data, report: reportRef };

    if (!outcome.passed && config.onViolation === "fail") {
      // The report is kept as evidence, but the step fails so nothing downstream runs on this data.
      return { ok: false, outputs: {}, diagnostics: [summary], reason: `Validation failed: ${summary}` };
    }
    return { ok: true, outputs, diagnostics: [summary], warnings: outcome.passed ? undefined : [summary] };
  },
};
