// A Hugging Face model's deployment, kept in a project: one per model and task, holding what to load and how rather than the model, its settings read back whole, and its
// builds kept as releases like any other deployment's.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { buildHubBundle } from "@/lib/deploy/hub/bundle";
import { runHubChecks } from "@/lib/deploy/hub/checks";
import { parseHubFacts } from "@/lib/deploy/hub/facts";
import { startingSource } from "@/lib/deploy/hub/start";
import { hubRuntimeFromDisk } from "./helpers";

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("@/lib/project-store");
  const records = await import("@/lib/deploy/records");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  return { projectStore, records };
}

const facts = parseHubFacts("Xenova/whisper-tiny.en", { id: "Xenova/whisper-tiny.en", sha: "abcdef1234567", pipeline_tag: "automatic-speech-recognition", tags: ["license:apache-2.0"], siblings: [{ rfilename: "config.json", size: 5 }, { rfilename: "onnx/model_quantized.onnx", size: 100 }] });
const source = (task: "automatic-speech-recognition" | "audio-classification" = "automatic-speech-recognition") => startingSource("Xenova/whisper-tiny.en", task, facts);

describe("a Hugging Face model's deployment", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("is made once for a model and a task, holds the source and no model, and is found again", async () => {
    const { records } = await freshEnv();
    const first = records.ensureHubDeployment("proj-1", { source: source() })!;
    expect(first).toMatchObject({ name: "whisper-tiny.en", modelAssetId: "", modelName: "Xenova/whisper-tiny.en", releases: [] });
    expect(first.hub?.source).toMatchObject({ modelId: "Xenova/whisper-tiny.en", task: "automatic-speech-recognition", revision: "abcdef1234567", weights: "hub", device: "auto" });
    expect(first.asset).toMatchObject({ type: "deploymentConfig", module: "deployment", status: "draft", inputs: [] });
    expect(records.ensureHubDeployment("proj-1", { source: source(), name: "ignored" })!.asset.id).toBe(first.asset.id);
    // The same model for another task is another page.
    const other = records.ensureHubDeployment("proj-1", { source: source("audio-classification") })!;
    expect(other.asset.id).not.toBe(first.asset.id);
    expect(records.listDeployments("proj-1")).toHaveLength(2);
    expect(records.findHubDeployment("proj-1", "Xenova/whisper-tiny.en", "audio-classification")?.asset.id).toBe(other.asset.id);
    expect(records.findHubDeployment("proj-1", "nobody/nothing", "audio-classification")).toBeNull();
  });

  it("is not found by a trained model's lookup, and does not take the place of one", async () => {
    const { records, projectStore } = await freshEnv();
    records.ensureHubDeployment("proj-1", { source: source() });
    expect(records.findDeploymentForModel("proj-1", "")).toBeNull();
    const model = projectStore.upsertAsset({ type: "modelArtifact", name: "m", status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
    const trained = records.ensureDeployment("proj-1", { modelAssetId: model.id, modelName: "m" })!;
    expect(trained.hub).toBeUndefined();
    expect(records.listDeployments("proj-1")).toHaveLength(2);
  });

  it("keeps what a person changes, read back whole and held to what the task allows", async () => {
    const { records } = await freshEnv();
    const made = records.ensureHubDeployment("proj-1", { source: source() })!;
    const id = made.asset.id;
    expect(records.saveHubSettings("proj-1", id, { source: { ...source(), device: "wasm", dtype: { cpu: "q8", gpu: "fp16" }, weights: "bundle", options: { language: "french", translate: true, timestamps: true } } })).toBe(true);
    const back = records.getDeployment("proj-1", id)!.hub!;
    expect(back.source).toMatchObject({ device: "wasm", dtype: { cpu: "q8", gpu: "fp16" }, weights: "bundle", options: { language: "french", translate: true, timestamps: true } });
    expect(records.saveHubSettings("proj-1", id, { strings: { record: "Grabar" } })).toBe(true);
    const words = records.getDeployment("proj-1", id)!.hub!;
    expect(words.strings).toEqual({ record: "Grabar" });
    expect(words.source.device).toBe("wasm");
    // A deployment that is not for a Hugging Face model has none of this to change.
    expect(records.saveHubSettings("proj-1", "nothing", { strings: {} })).toBe(false);
  });

  it("reads a damaged record as a deployment with no Hugging Face source, not as a broken one", async () => {
    const { records, projectStore } = await freshEnv();
    const made = records.ensureHubDeployment("proj-1", { source: source() })!;
    projectStore.upsertAsset({ ...made.asset, metadata: { hub: { source: { modelId: "a/b", task: "nonsense" } } } }, "proj-1");
    const damaged = records.getDeployment("proj-1", made.asset.id)!;
    expect(damaged.hub).toBeUndefined();
    expect(damaged.name).toBe("whisper-tiny.en");
  });

  it("keeps its builds as releases, trims them like any other deployment's, and is removed with them", async () => {
    const { records } = await freshEnv();
    const made = records.ensureHubDeployment("proj-1", { source: source() })!;
    const build = async (name: string) => {
      const bundle = await buildHubBundle({ source: made.hub!.source, name, runtime: await hubRuntimeFromDisk(), facts });
      return { bundle, report: runHubChecks({ source: bundle.manifest.hub, facts, bundle }) };
    };
    const a = await build("A");
    const release = (await records.saveRelease("proj-1", made.asset.id, a.bundle, a.report, { destination: "build" }))!;
    expect(release).toMatchObject({ bundleHash: a.bundle.hash, runtimeVersion: a.bundle.manifest.runtime.version, destination: "build" });
    expect(release.checks.ok).toBe(true);
    expect(records.stateOf(records.getDeployment("proj-1", made.asset.id)!)).toBe("ready");
    // The same bundle is the release that exists; another replaces it as the one unpublished build kept.
    expect((await records.saveRelease("proj-1", made.asset.id, a.bundle, a.report, { destination: "build" }))!.id).toBe(release.id);
    const b = await build("B");
    await records.saveRelease("proj-1", made.asset.id, b.bundle, b.report, { destination: "build" });
    await records.trimReleases("proj-1", made.asset.id);
    expect(records.getDeployment("proj-1", made.asset.id)!.releases.map((r) => r.bundleHash)).toEqual([b.bundle.hash]);
    const files = await records.readReleaseFiles("proj-1", records.getDeployment("proj-1", made.asset.id)!.releases[0]);
    expect(files?.find((f) => f.path === "hub.json")).toBeTruthy();
    expect(await records.removeDeployment("proj-1", made.asset.id)).toBe(true);
    expect(records.listDeployments("proj-1")).toEqual([]);
  });
});
