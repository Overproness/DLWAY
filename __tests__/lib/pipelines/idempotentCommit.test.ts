// A step commits its output exactly once per run (plan §9.6 / PIPE-007). If a run and step already wrote a version to a
// dataset — an attempt that wrote and then failed, or a step executed twice after a session takeover — the second
// attempt gets that version back instead of leaving a duplicate. Runs, steps, datasets and uncommitted publishes stay apart.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";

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
  const other = await useDatasetStore.getState().addDataset({ name: "other", kind: "tabular", origin: "transform" });
  return { useDatasetStore, publish, dataset, other };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const frame = (value: number) => ({ rowCount: 1, columns: [{ name: "a", type: "int64" as const, values: [value] }] });
const commit = (runId: string, nodeId: string, attempt = 1) => ({ runId, nodeId, attemptId: `${runId}:${nodeId}:${attempt}` });
const versionsOf = (env: Env, datasetId: string) => Object.values(env.useDatasetStore.getState().versions).filter((v) => v.datasetId === datasetId);

describe("publishing a step's output exactly once", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("returns the version this run and step already committed, instead of writing a second", async () => {
    const env = await freshEnv();
    const before = versionsOf(env, env.dataset.id).length;
    const first = await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: env.dataset.id, df: frame(1), createdBy: "transform", commit: commit("run-1", "step", 1) });
    const second = await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: env.dataset.id, df: frame(1), createdBy: "transform", commit: commit("run-1", "step", 2) });
    expect(second.id).toBe(first.id);
    expect(versionsOf(env, env.dataset.id)).toHaveLength(before + 1);
  });

  it("keeps the first commit even when a retry computed something different. The recorded output is the output", async () => {
    const env = await freshEnv();
    const first = await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: env.dataset.id, df: frame(1), createdBy: "transform", commit: commit("run-1", "step") });
    const retry = await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: env.dataset.id, df: frame(999), createdBy: "transform", commit: commit("run-1", "step", 2) });
    expect(retry.id).toBe(first.id);
    expect(retry.stats.totalBytes).toBe(first.stats.totalBytes);
  });

  it("gives another step, another run, or another dataset a version of its own", async () => {
    const env = await freshEnv();
    const base = await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: env.dataset.id, df: frame(1), createdBy: "transform", commit: commit("run-1", "step") });
    const otherStep = await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: env.dataset.id, df: frame(2), createdBy: "transform", commit: commit("run-1", "step-2") });
    const otherRun = await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: env.dataset.id, df: frame(3), createdBy: "transform", commit: commit("run-2", "step") });
    const otherDataset = await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: env.other.id, df: frame(4), createdBy: "transform", commit: commit("run-1", "step") });
    expect(new Set([base.id, otherStep.id, otherRun.id, otherDataset.id]).size).toBe(4);
    expect(otherDataset.datasetId).toBe(env.other.id);
  });

  it("does not deduplicate a publish that is not a step's commit", async () => {
    const env = await freshEnv();
    const a = await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: env.dataset.id, df: frame(1), createdBy: "transform" });
    const b = await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: env.dataset.id, df: frame(1), createdBy: "transform" });
    expect(b.id).not.toBe(a.id);
  });

  it("publishes anew when the recorded version is gone", async () => {
    const env = await freshEnv();
    const first = await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: env.dataset.id, df: frame(1), createdBy: "transform", commit: commit("run-1", "step") });
    // The version row disappears (deleted meanwhile) while its stamped asset lingers.
    env.useDatasetStore.setState((state) => {
      const versions = { ...state.versions };
      delete versions[first.id];
      return { versions };
    });
    const again = await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: env.dataset.id, df: frame(1), createdBy: "transform", commit: commit("run-1", "step", 2) });
    expect(again.id).not.toBe(first.id);
  });
});
