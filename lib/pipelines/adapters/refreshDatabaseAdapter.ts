// Reads a table of one of your saved database connections and publishes it as the next version of a dataset — a snapshot that
// refreshes itself. It asks DLWAY's own server (which holds the connection's password; it never reaches the browser) for the
// rows, a page at a time, and compares the rows' content with what the last SUCCESSFUL run delivered: unchanged rows add no
// version and, by default, end the step without an output so what depends on it is skipped.
//
// Honest limits: you have to be signed in to DLWAY with the connection saved under your account (the same connections Data Hub
// uses); it reads the whole table, up to the row limit, and REFUSES a table with more rows than the limit rather than publishing
// part of it; values arrive as text and numbers, so dates and decimals are text; the table is read page by page with no snapshot
// (the server pages with limit/offset), so a table written to while it is read can have rows missed or read twice; it runs in the
// browser, so nothing runs while Studio is closed. It was checked against a real Postgres (PGlite over its wire protocol).

import { hashBlob } from "@/lib/dataHub/storage/hash";
import { dfFromRecords } from "@/lib/ml/preprocessing/types";
import { deliverFrame, deliverUnchanged } from "../data/deliverFile";
import { DATABASE_PAGE_ROWS, DEFAULT_DATABASE_ROWS, MAX_DATABASE_ROWS, databaseSettingsProblem, databaseSignature, tableLabel, type DatabaseTableRef } from "../data/databaseRef";
import { lastCommittedWatermark } from "../runs/watermark";
import { refreshDatabaseAdapterConfigSchema } from "../schemas";
import type { DatasetOutputPolicy, ExecuteContext, ExecuteResult, OperationAdapter, ValidateResult } from "../types";

export interface RefreshDatabaseAdapterConfig {
  projectId: string;
  /** The saved connection to read from. */
  connectionId: string;
  /** Its name, for showing — the id is what identifies it. */
  connectionName?: string;
  table: DatabaseTableRef;
  /** The most rows to read; a table with more fails the step. Defaults to 100,000. */
  maxRows?: number;
  /** What to do when the rows are the same as the last successful run delivered: end without an output (the default), or hand on that version. */
  whenUnchanged?: "skip" | "pass";
  /** Raised by "refresh again": a different number is a different reading, so the next run publishes even if the rows are the same. */
  restartToken?: number;
  /** Where the data goes; defaults to a dedicated dataset for this step. */
  output?: DatasetOutputPolicy;
}

async function defaultToken(): Promise<string | null> {
  const { useAccountStore } = await import("@/lib/account-store");
  return useAccountStore.getState().getValidToken();
}

interface BatchBody {
  records?: Record<string, unknown>[];
  nextOffset?: number | null;
  error?: string;
}

export const refreshDatabaseAdapter: OperationAdapter<RefreshDatabaseAdapterConfig> = {
  operationId: "data.refreshDatabase",
  operationVersion: 1,
  owningModule: "dataHub",
  inputPorts: [],
  outputPorts: [{ name: "output", kind: "Dataset", required: true }],
  requiredCapabilities: ["manualExecution"],
  sideEffects: "writes-artifact",
  // The rows come from the server and are published as they are: nothing here needs DuckDB.
  usesEngine: false,
  control: { role: "optional" },
  capabilities: {
    cancellation: true,
    resume: false,
    batching: false,
    retries: false,
    samplePreview: false,
    // What it returns depends on what the table holds right now.
    deterministicCaching: false,
    fitApplyModes: false,
  },

  async validate(config: RefreshDatabaseAdapterConfig): Promise<ValidateResult> {
    const parsed = refreshDatabaseAdapterConfigSchema.safeParse(config);
    if (!parsed.success) {
      return { ok: false, issues: parsed.error.issues.map((issue) => ({ severity: "error" as const, message: issue.message })) };
    }
    return { ok: true, issues: [] };
  },

  async execute(ctx: ExecuteContext<RefreshDatabaseAdapterConfig>): Promise<ExecuteResult> {
    const { config } = ctx;
    const fail = (reason: string): ExecuteResult => ({ ok: false, outputs: {}, diagnostics: [], reason });
    const problem = databaseSettingsProblem(config);
    if (problem) return fail(problem);
    const signal = ctx.cancellationSignal;
    const getToken = (ctx.runtimeServices?.getAccountToken as (() => Promise<string | null>) | undefined) ?? defaultToken;
    const account = await getToken();
    if (!account) return fail("Sign in to DLWAY to read from a database — it uses the connection saved under your account.");

    const label = tableLabel(config.table);
    const source = `${config.connectionName?.trim() || "The database"}: ${label}`;
    const maxRows = Math.min(config.maxRows ?? DEFAULT_DATABASE_ROWS, MAX_DATABASE_ROWS);
    const post = async (url: string, body: unknown, bearer?: string): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> => {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body), signal });
      return { ok: res.ok, status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
    };

    // A short-lived key for reading this table, issued to the signed-in account.
    const { engine, kind, database, schema, name, displayName } = config.table;
    const issue = async (): Promise<{ ok: true; token: string } | { ok: false; message: string }> => {
      const res = await post("/api/studio/database/datasets/token", { connectionId: config.connectionId, tableRef: { engine, kind, database, schema, name, displayName }, previewLimit: 1 }, account);
      const token = res.body.token;
      if (!res.ok || typeof token !== "string") return { ok: false, message: `Couldn't open ${label}: ${typeof res.body.error === "string" ? res.body.error : `the server answered ${res.status}`}` };
      return { ok: true, token };
    };

    const records: Record<string, unknown>[] = [];
    try {
      let issued = await issue();
      if (!issued.ok) return fail(issued.message);
      let token = issued.token;
      let reissued = false;
      let offset = 0;
      for (;;) {
        if (signal?.aborted) return fail("Cancelled.");
        // One row more than allowed, so a table over the limit is noticed rather than clipped.
        const limit = Math.min(DATABASE_PAGE_ROWS, maxRows + 1 - records.length);
        const res = await post("/api/studio/database/datasets/batch", { token, limit, offset, format: "json" });
        if (res.status === 401 && !reissued) {
          // The key expired mid-read (they last a few minutes): get a fresh one and carry on from the same place.
          reissued = true;
          issued = await issue();
          if (!issued.ok) return fail(issued.message);
          token = issued.token;
          continue;
        }
        const body = res.body as BatchBody;
        if (!res.ok || !Array.isArray(body.records)) return fail(`Couldn't read ${label} after ${records.length.toLocaleString()} row(s): ${body.error ?? `the server answered ${res.status}`}`);
        records.push(...body.records);
        if (records.length > maxRows) return fail(`${label} has more than ${maxRows.toLocaleString()} rows, so it was not read (a partial copy would look complete). Raise the row limit (up to 500,000) or read a smaller table or view.`);
        ctx.onProgress?.(null, `Reading ${label}: ${records.length.toLocaleString()} row(s)…`);
        if (body.nextOffset === null || body.nextOffset === undefined) break;
        offset = body.nextOffset;
      }
    } catch (err) {
      if (signal?.aborted) return fail("Cancelled.");
      return fail(`Couldn't read ${label}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (records.length === 0) return fail(`${label} has no rows.`);

    // The same rows as the last delivery, in whatever order the server sent them.
    const lines = records.map((r) => JSON.stringify(r)).sort();
    const contentHash = await hashBlob(new Blob([lines.join("\n")]));
    const signature = databaseSignature(config);
    const mark = await lastCommittedWatermark(config.projectId, ctx.definitionId, ctx.nodeId, ctx.runId);
    const sameSettings = !!mark && mark.signature === signature;
    if (mark && sameSettings && mark.contentHash === contentHash) return deliverUnchanged(ctx, { operationId: "data.refreshDatabase", source, mark });

    return deliverFrame(ctx, {
      operationId: "data.refreshDatabase",
      source,
      versionLabel: `From ${source}`,
      df: dfFromRecords(records),
      defaultName: config.table.name,
      why: !mark ? "First refresh" : !sameSettings ? "Settings changed" : "The table changed",
      watermark: { signature, contentHash },
    });
  },
};
