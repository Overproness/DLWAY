// "A newer version of this model exists": only a model of the same line is offered, never one that merely has a similar name, because publishing a model over a
// page that is live is not a small thing.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("@/lib/project-store");
  const newer = await import("@/lib/deploy/newerModel");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  const model = (name: string, savedAt: string, metadata: Record<string, unknown> = {}) =>
    projectStore.upsertAsset({ type: "modelArtifact", name, status: "ready", module: "modelBuilder", inputs: [], metadata: { storage: "browser", hash: `h-${name}`, savedAt, ...metadata } }, "proj-1")!;
  const run = (graphId: string, metrics: Record<string, number>) =>
    projectStore.upsertAsset({ type: "trainingRun", name: "run", status: "ready", module: "modelBuilder", inputs: [], metadata: { kind: "train", modelGraphId: graphId, metrics } }, "proj-1")!;
  return { newer, model, run };
}

describe("findNewerModel", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("offers a model trained again from the same design, newest first, with the numbers of its run for putting them side by side", async () => {
    const { newer, model, run } = await freshEnv();
    const r1 = run("graph-1", { valAccuracy: 0.8 });
    const r2 = run("graph-1", { valAccuracy: 0.9 });
    const r3 = run("graph-1", { valAccuracy: 0.95 });
    const old = model("churn", "2026-10-01T00:00:00Z", { trainingRunId: r1.id });
    model("churn-2", "2026-10-05T00:00:00Z", { trainingRunId: r2.id });
    const latest = model("churn-3", "2026-10-09T00:00:00Z", { trainingRunId: r3.id });
    const found = newer.findNewerModel("proj-1", old.id);
    expect(found).toMatchObject({ assetId: latest.id, name: "churn-3", why: "trained again from the same design", metrics: { valAccuracy: 0.95 } });
  });

  it("offers a fine-tune of the model, and a fine-tune of that", async () => {
    const { newer, model } = await freshEnv();
    const base = model("base", "2026-10-01T00:00:00Z");
    const tuned = model("base-tuned", "2026-10-03T00:00:00Z", { fineTunedFrom: base.id });
    const again = model("base-tuned-again", "2026-10-04T00:00:00Z", { fineTunedFrom: tuned.id });
    expect(newer.findNewerModel("proj-1", base.id)).toMatchObject({ assetId: again.id, why: "tuned from this model" });
    expect(newer.findNewerModel("proj-1", tuned.id)).toMatchObject({ assetId: again.id });
  });

  it("does not offer a model from somewhere else because its name is similar, or one that is older, or the model itself", async () => {
    const { newer, model, run } = await freshEnv();
    const r1 = run("graph-1", {});
    const r2 = run("graph-2", {});
    const mine = model("churn", "2026-10-05T00:00:00Z", { trainingRunId: r1.id });
    model("churn", "2026-10-09T00:00:00Z", { trainingRunId: r2.id }); // same name, another design
    model("churn-old", "2026-10-01T00:00:00Z", { trainingRunId: r1.id }); // the same design, but older
    expect(newer.findNewerModel("proj-1", mine.id)).toBeNull();
  });

  it("offers nothing for a model with no line to follow, or one that is gone", async () => {
    const { newer, model } = await freshEnv();
    const lone = model("lone", "2026-10-01T00:00:00Z");
    model("other", "2026-10-09T00:00:00Z");
    expect(newer.findNewerModel("proj-1", lone.id)).toBeNull();
    expect(newer.findNewerModel("proj-1", "no-such-model")).toBeNull();
  });
});
