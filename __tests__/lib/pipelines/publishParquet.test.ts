// A pipeline step's output is saved as typed Parquet when an engine is at hand (plan P1) — and as CSV, which is read back by
// guessing types, only when there is no engine or it can't write the file.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const publish = await import("../../../lib/pipelines/assets/publishDataFrameAsVersion");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "proj-1");
  await useDatasetStore.getState().load("proj-1");
  const dataset = await useDatasetStore.getState().addDataset({ name: "out", kind: "tabular", origin: "transform" });
  return { useDatasetStore, publish, dataset };
}

const PARQUET_LOOKING = new Uint8Array([0x50, 0x41, 0x52, 0x31, 0, 0, 0, 0, 0x50, 0x41, 0x52, 0x31]);
function engine(overrides: Partial<EngineHandle> = {}): EngineHandle {
  return {
    query: vi.fn(async (): Promise<EngineQueryResult> => ({ columns: [], rowCount: 0, rows: [] })),
    queryArrow: vi.fn(),
    registerFile: vi.fn(async () => {}),
    registerFileURL: vi.fn(async () => {}),
    readFile: vi.fn(async () => PARQUET_LOOKING),
    dropFile: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    ...overrides,
  };
}

const frame = {
  rowCount: 2,
  columns: [
    { name: "zip", type: "string" as const, values: ["00123", "98101"] },
    { name: "n", type: "int64" as const, values: [1, 2] },
  ],
};

describe("publishDataFrameAsVersion file format", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("saves typed Parquet when given an engine, with the declared column types in the write", async () => {
    const env = await freshEnv();
    const e = engine();
    const version = await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: env.dataset.id, df: frame, createdBy: "transform", engine: e });
    const asset = await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
    expect(asset?.formatId).toBe("parquet");
    expect(asset?.name).toBe("data.parquet");
    expect(asset?.headers).toEqual(["zip", "n"]);
    const copy = (e.query as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0])).find((q) => q.startsWith("COPY"));
    expect(copy).toContain('TRY_CAST("c1" AS BIGINT) AS "n"');
    expect(copy).toContain('"c0" AS "zip"'); // text stays text: no cast
  });

  it("saves CSV when there is no engine", async () => {
    const env = await freshEnv();
    const version = await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: env.dataset.id, df: frame, createdBy: "transform" });
    const asset = await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
    expect(asset?.formatId).toBe("csv");
  });

  it("saves CSV when the engine can't write the file, or hands back something that isn't Parquet", async () => {
    const env = await freshEnv();
    const throwing = await env.publish.publishDataFrameAsVersion({
      projectId: "proj-1",
      datasetId: env.dataset.id,
      df: frame,
      createdBy: "transform",
      engine: engine({ registerFile: vi.fn(async () => { throw new Error("out of memory"); }) }),
    });
    const junk = await env.publish.publishDataFrameAsVersion({
      projectId: "proj-1",
      datasetId: env.dataset.id,
      df: frame,
      createdBy: "transform",
      engine: engine({ readFile: vi.fn(async () => new Uint8Array([1, 2, 3])) }),
    });
    for (const v of [throwing, junk]) {
      const asset = await env.useDatasetStore.getState().getAsset(v.treeId, v.primaryAssetPath!);
      expect(asset?.formatId).toBe("csv");
    }
  });
});
