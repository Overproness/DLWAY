// Runs a user-supplied script — JavaScript or Python — over a dataset and publishes the rows it
// returns as a new dataset version. The step keeps its own copy of the script (and the local files it
// requires), runs it in a sandbox worker spawned just for the step, and only ever runs code whose
// exact content the user has trusted. Arbitrary code is treated as nondeterministic: it is never
// cached, never retried, and a cancel terminates its worker.
//
// A worker separates the script from the page; it is not a security boundary (see ml/codeRun.ts).

import { dfFromRecords, dfToRecords } from "@/lib/ml/preprocessing/types";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import { codeContentHash, isCodeTrusted, UNTRUSTED_MESSAGE, withPreamble, type CodeStepSource, type CodeTrust } from "../code/codeSnapshot";
import { loadVersionFrame, ML_MAX_ROWS } from "../assets/loadVersionFrame";
import { getDatasetRow, resolveOutputDataset } from "../assets/outputDataset";
import { publishDataFrameAsVersion } from "../assets/publishDataFrameAsVersion";
import { CodeRunCancelled, runCodeInWorker, type CodeRuntime, type CodeWorkerLike } from "../ml/codeRun";
import { runCodeAdapterConfigSchema } from "../schemas";
import type { ArtifactReference, DatasetOutputPolicy, ExecuteContext, ExecuteResult, OperationAdapter, ValidateResult } from "../types";

export interface RunCodeAdapterConfig {
  projectId: string;
  runtime: CodeRuntime;
  code: string;
  source: CodeStepSource;
  files?: Record<string, string>;
  packages?: string[];
  params: Record<string, string | number | boolean>;
  timeoutSec: number;
  trust?: CodeTrust;
  output?: DatasetOutputPolicy;
}

export const DEFAULT_CODE_TIMEOUT_SEC = 60;

/** Output rows above this are refused rather than risk exhausting the tab's memory. */
const MAX_OUTPUT_ROWS = 1_000_000;

export const runCodeAdapter: OperationAdapter<RunCodeAdapterConfig> = {
  operationId: "code.runScript",
  operationVersion: 1,
  owningModule: "code",
  inputPorts: [{ name: "data", kind: "Dataset", required: true }],
  outputPorts: [{ name: "output", kind: "Dataset", required: true }],
  requiredCapabilities: ["manualExecution"],
  sideEffects: "writes-artifact",
  capabilities: {
    cancellation: true,
    resume: false,
    batching: false,
    retries: false,
    samplePreview: false,
    // Arbitrary code: never cached, never assumed repeatable.
    deterministicCaching: false,
    fitApplyModes: false,
  },

  async validate(config: RunCodeAdapterConfig): Promise<ValidateResult> {
    const parsed = runCodeAdapterConfigSchema.safeParse(config);
    if (!parsed.success) {
      return { ok: false, issues: parsed.error.issues.map((issue) => ({ severity: "error" as const, message: issue.message })) };
    }
    if (!(await isCodeTrusted(parsed.data, parsed.data.trust))) return { ok: false, issues: [{ severity: "error", message: UNTRUSTED_MESSAGE }] };
    return { ok: true, issues: [] };
  },

  async execute(ctx: ExecuteContext<RunCodeAdapterConfig>): Promise<ExecuteResult> {
    const { config } = ctx;
    const fail = (reason: string): ExecuteResult => ({ ok: false, outputs: {}, diagnostics: [], reason });
    const engine = ctx.runtimeServices?.engine as EngineHandle | undefined;
    if (!engine) return fail("runCodeAdapter requires ctx.runtimeServices.engine (an EngineHandle).");

    // Checked again here, not only at admission: what runs must be what was trusted.
    if (!(await isCodeTrusted(config, config.trust))) return fail(UNTRUSTED_MESSAGE);

    const loaded = await loadVersionFrame({
      projectId: config.projectId,
      ref: ctx.inputs.data,
      engine,
      tableName: `pipe-code-${ctx.runId}-${ctx.nodeId}`,
      label: 'The "data" input',
    });
    if (!loaded.ok) return fail(loaded.message);
    const { df, version: dataVersion } = loaded;
    if (df.rowCount > ML_MAX_ROWS) return fail(`The data has ${df.rowCount.toLocaleString()} rows; running code on it in the browser is limited to ${ML_MAX_ROWS.toLocaleString()}.`);

    const script = withPreamble(config.runtime, config.code, config.params, config.packages);
    ctx.onProgress?.(null, config.runtime === "python" ? "Starting Python (the first run loads the runtime)…" : "Running the JavaScript…");
    let rows: Record<string, unknown>[];
    try {
      rows = await runCodeInWorker({
        runtime: config.runtime,
        code: script,
        filename: config.source.path ?? "step.js",
        files: config.files,
        rows: dfToRecords(df),
        timeoutMs: config.timeoutSec * 1000,
        signal: ctx.cancellationSignal,
        workerFactory: ctx.runtimeServices?.codeWorkerFactory as ((runtime: CodeRuntime) => CodeWorkerLike) | undefined,
        onOutput: (text, level) => ctx.onLog?.(level, text),
      });
    } catch (err) {
      if (err instanceof CodeRunCancelled) return fail("Cancelled.");
      return fail(err instanceof Error ? err.message : String(err));
    }

    const invalid = rows.findIndex((row) => row === null || typeof row !== "object" || Array.isArray(row));
    if (invalid >= 0) return fail(`Row ${invalid + 1} of the output isn't an object — return an array of row objects (one object per row).`);
    if (rows.length === 0) return fail("The code returned no rows, so there is nothing to publish. Return at least one row.");
    if (rows.length > MAX_OUTPUT_ROWS) return fail(`The code returned ${rows.length.toLocaleString()} rows; the limit is ${MAX_OUTPUT_ROWS.toLocaleString()}.`);
    const outDf = dfFromRecords(rows);

    let outputDatasetId: string;
    try {
      const inputName = (await getDatasetRow(config.projectId, ctx.inputs.data.assetId!))?.name ?? "dataset";
      const resolved = await resolveOutputDataset({
        projectId: config.projectId,
        definitionId: ctx.definitionId,
        nodeId: ctx.nodeId,
        policy: config.output,
        origin: "transform",
        defaultName: `${inputName} (code)`,
        inputDatasetIds: [ctx.inputs.data.assetId!],
        inheritMlSchemaFrom: ctx.inputs.data.assetId,
      });
      outputDatasetId = resolved.datasetId;
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
    const version = await publishDataFrameAsVersion({
      projectId: config.projectId,
      commit: { runId: ctx.runId, nodeId: ctx.nodeId, attemptId: ctx.attemptId },
      datasetId: outputDatasetId,
      df: outDf,
      createdBy: "transform",
      label: `${config.runtime === "python" ? "Python" : "JavaScript"} code`,
      inputVersionIds: [dataVersion.id],
    });

    const output: ArtifactReference = {
      kind: "Dataset",
      projectId: config.projectId,
      assetId: outputDatasetId,
      versionId: version.id,
      producedByOperationId: "code.runScript",
      completeness: "full",
      label: `${outDf.rowCount} rows · ${outDf.columns.length} columns`,
    };
    const hash = await codeContentHash(config);
    return {
      ok: true,
      outputs: { output },
      diagnostics: [`Ran ${config.runtime === "python" ? "Python" : "JavaScript"} code (${hash.replace(/^sha256-/, "").slice(0, 10)}) on ${df.rowCount} row(s): ${outDf.rowCount} row(s), ${outDf.columns.length} column(s) out.`],
    };
  },
};
