// The Studio Agent's attach list offers a dataset's versions ("qa.csv, v1") as well as the dataset. A model that hands the version's id to
// data.profile as the dataset was refused with `No dataset "dsv_…"` (found clicking Offline AI with qwen2.5:7b): it now reads that version.
import "fake-indexeddb/auto";
import { beforeEach, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";

beforeEach(() => {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
});

async function seedVersion() {
  const { openStudioDb } = await import("@/lib/idb/schema");
  const { put } = await import("@/lib/idb/db");
  await put(await openStudioDb(), "versions", { id: "dsv_abc_v1", datasetId: "ds_abc", projectId: "p", versionNumber: 1, status: "ready" });
}

it("reads a version id given as the dataset as that version of its dataset", async () => {
  await seedVersion();
  const { datasetAndVersionOf } = await import("@/lib/ai/agent/data-capabilities");
  expect(await datasetAndVersionOf("dsv_abc_v1")).toEqual({ datasetId: "ds_abc", versionId: "dsv_abc_v1" });
});

it("leaves a dataset id, and an explicit version, as they were", async () => {
  await seedVersion();
  const { datasetAndVersionOf } = await import("@/lib/ai/agent/data-capabilities");
  expect(await datasetAndVersionOf("ds_abc")).toEqual({ datasetId: "ds_abc" });
  expect(await datasetAndVersionOf("ds_abc", "dsv_abc_v1")).toEqual({ datasetId: "ds_abc", versionId: "dsv_abc_v1" });
  expect(await datasetAndVersionOf("ds_missing")).toEqual({ datasetId: "ds_missing" });
});
