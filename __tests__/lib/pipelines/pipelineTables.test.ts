// The catalogue of tables pipelines keep up to date: the freshness rules themselves, and what the listing reports for tables that are
// fresh, stale, behind a failed refresh, never filled, unscheduled, or left behind by a deleted pipeline.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { NodeRun, PipelineNode, PipelineRun } from "../../../lib/pipelines/types";
import { assessFreshness, scheduleGapMs } from "../../../lib/pipelines/catalogue/tables";
import { cronGapMs } from "../../../lib/pipelines/cron";

const HOUR = 3_600_000;

describe("how fresh a table is", () => {
  const now = 1_000 * HOUR;
  const base = { now, hasData: true, gapMs: null as number | null };

  it("is fresh within two scheduled runs and stale after", () => {
    expect(assessFreshness({ ...base, lastRefreshedAt: now - 1.5 * HOUR, gapMs: HOUR }).state).toBe("fresh");
    expect(assessFreshness({ ...base, lastRefreshedAt: now - 2 * HOUR, gapMs: HOUR }).state).toBe("fresh");
    const stale = assessFreshness({ ...base, lastRefreshedAt: now - 3 * HOUR, gapMs: HOUR });
    expect(stale.state).toBe("stale");
    expect(stale.detail).toContain("more than two scheduled runs ago");
  });

  it("is only ever ok, never stale, when there is no schedule to be late for", () => {
    expect(assessFreshness({ ...base, lastRefreshedAt: now - 500 * HOUR })).toMatchObject({ state: "ok" });
  });

  it("says a refresh failed only when it came after the last good one, and keeps saying the data is still there", () => {
    const failedAfter = assessFreshness({ ...base, lastRefreshedAt: now - 5 * HOUR, gapMs: HOUR, lastAttempt: { status: "failed", at: now - HOUR } });
    expect(failedAfter.state).toBe("failed");
    expect(failedAfter.detail).toContain("the data is from 5 h ago");
    expect(assessFreshness({ ...base, lastRefreshedAt: now - HOUR, gapMs: HOUR, lastAttempt: { status: "failed", at: now - 5 * HOUR } }).state).toBe("fresh"); // an old failure is history
    expect(assessFreshness({ ...base, lastRefreshedAt: now - 5 * HOUR, gapMs: HOUR, lastAttempt: { status: "cancelled", at: now - HOUR } }).state).toBe("stale"); // a cancel isn't a failure
  });

  it("has nothing to say about a table no run has filled", () => {
    expect(assessFreshness({ ...base, hasData: false, lastRefreshedAt: null })).toMatchObject({ state: "never" });
    expect(assessFreshness({ ...base, lastRefreshedAt: null })).toMatchObject({ state: "never" });
  });
});

describe("how often a schedule runs", () => {
  it("reads it off intervals, daily and cron schedules, and off nothing else", () => {
    expect(scheduleGapMs({ kind: "interval", everyMinutes: 15, enabled: true } as never)).toBe(15 * 60_000);
    expect(scheduleGapMs({ kind: "daily", atMinutes: 480, enabled: true } as never)).toBe(24 * HOUR);
    expect(scheduleGapMs({ kind: "cron", expression: "0 * * * *", enabled: true } as never)).toBe(HOUR);
    expect(scheduleGapMs({ kind: "interval", everyMinutes: 15, enabled: false } as never)).toBeNull();
    expect(scheduleGapMs({ kind: "datasetVersion", datasetId: "d", enabled: true } as never)).toBeNull();
    expect(scheduleGapMs(undefined)).toBeNull();
    expect(cronGapMs("not a schedule")).toBeNull();
  });
});

// ── the listing ────────────────────────────────────────────────────────────────────────────

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "proj-1");
  projectStore.setActiveProjectId("proj-1");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  await useDatasetStore.getState().load("proj-1");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const provenance = await import("../../../lib/pipelines/assets/commitProvenance");
  const catalogue = await import("../../../lib/pipelines/catalogue/tables");
  return { projectStore, useDatasetStore, opfs, revisionStore, runsStore, provenance, catalogue };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const upsertNode: PipelineNode = { id: "table", operationId: "data.upsertRows", operationVersion: 1, config: { projectId: "proj-1", keyColumns: ["id", "region"] }, inputs: [], outputs: [] };

let counter = 0;
/** A pipeline output table with `versions` versions of data, each stamped by a run that ended with `runStatus`. */
async function makeTable(env: Env, options: { name: string; definitionId: string; runStatus?: PipelineRun["status"]; versions?: number; dataless?: boolean }) {
  const dataset = await env.useDatasetStore.getState().addDataset({ name: options.name, kind: "tabular", origin: "transform" });
  env.projectStore.upsertAsset({ id: dataset.id, type: "dataSource", name: options.name, module: "dataHub", status: "ready", metadata: { pipelineOutput: { definitionId: options.definitionId, nodeId: "table" } } }, "proj-1");
  const runIds: string[] = [];
  if (!options.dataless) {
    for (let i = 0; i < (options.versions ?? 1); i++) {
      const stored = await env.opfs.putBlob("proj-1", new File([`a\n${++counter}`], "data.csv", { type: "text/csv" }));
      const asset: DatasetAsset = { treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now() };
      const version = await env.useDatasetStore.getState().addVersion(dataset.id, { createdBy: "transform", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: 2048, rowCount: 100 + i, columnCount: 4 } });
      const runId = `run-${options.name}-${i}`;
      runIds.push(runId);
      env.provenance.stampPipelineCommit("proj-1", version.id, { runId, nodeId: "table", attemptId: "a1" });
      const run: PipelineRun = { id: runId, projectId: "proj-1", definitionId: options.definitionId, revisionId: "rev", triggerContext: {}, resolvedInputManifest: {}, parameterValues: {}, runtimeFingerprint: "h", status: options.runStatus ?? "succeeded", createdAt: Date.now() + i, updatedAt: Date.now(), outputRefs: [] };
      const nodeRun: NodeRun = { runId, nodeId: "table", resolvedInputHashes: {}, status: "succeeded", attempt: 1, outputCommitRefs: [] };
      await env.runsStore.createRun(run, [nodeRun]);
    }
  }
  return dataset;
}

describe("listing the tables", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("describes each table: size, key, the pipeline and step that keep it, and the version count without the empty first one", async () => {
    const env = await freshEnv();
    const definition = await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Orders feed", nodes: [upsertNode], edges: [], layout: {} });
    await makeTable(env, { name: "orders", definitionId: definition.id, versions: 3 });
    const [table] = await env.catalogue.listPipelineTables("proj-1");
    expect(table).toMatchObject({
      name: "orders", definitionName: "Orders feed", stepLabel: "Upsert Rows", keyColumns: ["id", "region"],
      rows: 102, columns: 4, bytes: 2048, versions: 3, schedule: null, state: "ok",
    });
    expect(table.lastRefreshedAt).not.toBeNull();
  });

  it("marks a scheduled table fresh, then stale as time passes", async () => {
    const env = await freshEnv();
    const definition = await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Hourly", nodes: [upsertNode], edges: [], layout: {} });
    await env.revisionStore.setTrigger(definition.id, { kind: "interval", everyMinutes: 60, enabled: true } as never);
    await makeTable(env, { name: "hourly table", definitionId: definition.id });
    const now = Date.now();
    const soon = (await env.catalogue.listPipelineTables("proj-1", now + 30 * 60_000))[0];
    expect(soon).toMatchObject({ state: "fresh", schedule: "every hour" });
    const later = (await env.catalogue.listPipelineTables("proj-1", now + 3 * HOUR))[0];
    expect(later.state).toBe("stale");
  });

  it("says the latest refresh failed while keeping the table readable", async () => {
    const env = await freshEnv();
    const definition = await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Flaky", nodes: [upsertNode], edges: [], layout: {} });
    await makeTable(env, { name: "flaky table", definitionId: definition.id });
    // a later run of the same pipeline failed
    await env.runsStore.createRun(
      { id: "run-failed", projectId: "proj-1", definitionId: definition.id, revisionId: "rev", triggerContext: {}, resolvedInputManifest: {}, parameterValues: {}, runtimeFingerprint: "h", status: "failed", createdAt: Date.now() + 10_000, updatedAt: Date.now(), outputRefs: [] },
      [],
    );
    const [table] = await env.catalogue.listPipelineTables("proj-1");
    expect(table.state).toBe("failed");
    expect(table.rows).toBe(100); // still there
    expect(table.detail).toContain("the data is from");
  });

  it("does not count a version written by a run that did not succeed as a refresh", async () => {
    const env = await freshEnv();
    const definition = await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Never finished", nodes: [upsertNode], edges: [], layout: {} });
    await makeTable(env, { name: "unfinished", definitionId: definition.id, runStatus: "failed" });
    const [table] = await env.catalogue.listPipelineTables("proj-1");
    expect(table.lastRefreshedAt).toBeNull();
    expect(table.state).toBe("never");
  });

  it("dates a table by its newest version when the run that wrote it is no longer recorded", async () => {
    const env = await freshEnv();
    const definition = await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Cleaned up", nodes: [upsertNode], edges: [], layout: {} });
    const table = await makeTable(env, { name: "old data", definitionId: definition.id });
    await env.runsStore.deleteRuns([`run-old data-0`]); // the history was cleaned up
    const [listed] = await env.catalogue.listPipelineTables("proj-1");
    expect(listed.name).toBe(table.name);
    expect(listed.lastRefreshedAt).not.toBeNull();
    expect(listed.state).toBe("ok");
    expect(listed.detail).toContain("no longer recorded");
  });

  it("lists a table no version has filled, and one whose pipeline was deleted", async () => {
    const env = await freshEnv();
    const definition = await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Empty", nodes: [upsertNode], edges: [], layout: {} });
    await makeTable(env, { name: "not yet", definitionId: definition.id, dataless: true });
    await makeTable(env, { name: "orphan", definitionId: "def-that-is-gone" });
    const tables = await env.catalogue.listPipelineTables("proj-1");
    expect(tables.map((t) => [t.name, t.state, t.definitionName])).toEqual([["not yet", "never", "Empty"], ["orphan", "ok", null]]);
    expect(tables.find((t) => t.name === "orphan")!.stepLabel).toBe("a step that has since been removed");
  });

  it("ignores datasets no pipeline writes and tables in the trash", async () => {
    const env = await freshEnv();
    const definition = await env.revisionStore.saveDraft({ projectId: "proj-1", name: "P", nodes: [upsertNode], edges: [], layout: {} });
    await env.useDatasetStore.getState().addDataset({ name: "uploaded by hand", kind: "tabular", origin: "data_hub" });
    const trashed = await makeTable(env, { name: "trashed", definitionId: definition.id });
    await env.useDatasetStore.getState().trashDataset(trashed.id);
    expect(await env.catalogue.listPipelineTables("proj-1")).toEqual([]);
  });
});
