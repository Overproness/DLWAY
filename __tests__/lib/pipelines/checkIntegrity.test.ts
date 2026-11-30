// The "Check data integrity" step: the Health tab's scan run on a dataset version in a pipeline, stopping the run on a blocking problem, keeping its report and passing the data on.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";

function makeFakeEngine(): EngineHandle {
  const tables = new Map<string, { headers: string[]; rows: (string | number)[][] }>();
  const cell = (s: string): string | number => (s !== "" && !Number.isNaN(Number(s)) ? Number(s) : s);
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      for (const [name, table] of tables) if (sql.includes(name)) return { columns: table.headers.map((n) => ({ name: n, type: "Utf8" })), rowCount: table.rows.length, rows: table.rows };
      return { columns: [], rowCount: 0, rows: [] };
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async (name, file) => {
      const lines = (await file.text()).trim().split("\n");
      tables.set(name, { headers: lines[0].split(","), rows: lines.slice(1).map((l) => l.split(",").map(cell)) });
    },
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

/** 60 rows of two measures and a label; with `leak`, ten of the test rows are copies of training rows. */
function csv(leak: boolean): string {
  const rows: string[] = ["a,b,label,split"];
  for (let i = 0; i < 50; i++) rows.push(`${(i * 7) % 31},${(i * 11) % 29},${(i * 5) % 3 === 0 ? "yes" : "no"},train`);
  for (let i = 0; i < 10; i++) rows.push(leak ? `${rows[i + 1].split(",").slice(0, 3).join(",")},test` : `${100 + i},${200 + i},${i % 2 ? "yes" : "no"},test`);
  return rows.join("\n");
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { checkIntegrityAdapter } = await import("../../../lib/pipelines/adapters/checkIntegrityAdapter");
  const versionScan = await import("../../../lib/dataHub/integrity/versionScan");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  const dataset = async (text: string) => {
    const made = await useDatasetStore.getState().addDataset({ name: "rows", kind: "tabular", origin: "data_hub", mlSchema: { roles: [{ name: "label", role: "target" }] } as never });
    const stored = await opfs.putBlob("proj-1", new File([text], "data.csv", { type: "text/csv" }));
    const asset: DatasetAsset = { treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now() };
    const version = await useDatasetStore.getState().addVersion(made.id, { createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 60, columnCount: 4 } });
    return { input: { kind: "DatasetPartitions", projectId: "proj-1", assetId: made.id, versionId: version.id } as ArtifactReference, version };
  };
  return { projectStore, checkIntegrityAdapter, versionScan, dataset };
}

const ctx = (input: ArtifactReference, config: object, extra: object = {}) =>
  ({ projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "check", attemptId: "a1", config: { projectId: "proj-1", ...config }, inputs: { data: input }, runtimeServices: { engine: makeFakeEngine() }, ...extra }) as unknown as ExecuteContext<import("../../../lib/pipelines/adapters/checkIntegrityAdapter").CheckIntegrityAdapterConfig>;

describe("data.checkIntegrity", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("stops the run on test rows that are copies of training rows, keeps the report, and the Health tab has the scan", async () => {
    const env = await freshEnv();
    const { input, version } = await env.dataset(csv(true));
    const result = await env.checkIntegrityAdapter.execute(ctx(input, { onViolation: "fail" }));
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/blocking problem/);
    const report = env.projectStore.getProjectAssets("proj-1").find((a) => a.type === "validationReport")!;
    expect(report.metadata).toMatchObject({ passed: false, check: "integrity", splitSource: "column" });
    expect(report.metadata.score as number).toBeLessThan(50);
    expect((report.metadata.checks as { passed: boolean; severity: string }[]).some((c) => !c.passed && c.severity === "error")).toBe(true);
    expect((await env.versionScan.storedScan("proj-1", version.id))?.report.score).toBe(report.metadata.score);
  });

  it("passes the data on, warning when asked to go on and quietly when nothing is wrong", async () => {
    const env = await freshEnv();
    const leaky = await env.dataset(csv(true));
    const warned = await env.checkIntegrityAdapter.execute(ctx(leaky.input, { onViolation: "warn" }));
    expect(warned.ok).toBe(true);
    expect(warned.outputs.data).toEqual(leaky.input);
    expect(warned.warnings?.[0]).toMatch(/^Blocking:/);

    const clean = await env.dataset(csv(false));
    const passed = await env.checkIntegrityAdapter.execute(ctx(clean.input, { onViolation: "fail" }, { nodeId: "check-2" }));
    expect(passed.ok).toBe(true);
    expect(passed.outputs.report.label).toMatch(/^Score \d+$/);

    const missing = await env.checkIntegrityAdapter.execute(ctx(clean.input, { onViolation: "fail", targetColumn: "nope" }, { nodeId: "check-3" }));
    expect(missing.reason).toMatch(/isn't in the data/);
  });

  it("hands partitions on as partitions, so training can follow it", async () => {
    await freshEnv();
    await import("../../../lib/pipelines/adapters");
    const { createKindResolver, portKindsCompatible } = await import("../../../lib/pipelines/graph/portKinds");
    const kindOf = createKindResolver(
      [{ id: "split", operationId: "ml.splitDataset" }, { id: "check", operationId: "data.checkIntegrity" }],
      [{ sourceNodeId: "split", sourcePort: "partitions", targetNodeId: "check", targetPort: "data" }],
    );
    expect(kindOf("check", "data")).toBe("DatasetPartitions");
    expect(portKindsCompatible(kindOf("check", "data")!, "DatasetPartitions")).toBe(true);
  });
});
