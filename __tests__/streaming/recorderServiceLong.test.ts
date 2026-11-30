// A long recording through the recorder service: a simulated board on a fake clock, real dataset storage, the fake SQL engine. It is written out in pieces, the memory it holds stays small, the
// dataset can be published while it goes on, and what is in the dataset at the end is every sample once, in order.
import "fake-indexeddb/auto";
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";

const engines = vi.hoisted(() => ({ make: null as null | (() => unknown), made: [] as { engine: unknown; dispose: () => void }[] }));
vi.mock("@/lib/dataHub/engine", () => ({
  createEngine: async () => {
    const fake = (engines.make as () => { engine: unknown; dispose: () => void })();
    engines.made.push(fake);
    return fake.engine;
  },
}));

import { agentSqlEngine } from "../helpers/agentSqlEngine";
import { useRecorder, getActiveRecording, setStagingStoreForTests, type StartOptions } from "../../lib/dataHub/streaming/recorderService";
import { MemoryStagingStore, findRecoverable } from "../../lib/dataHub/streaming/staging";
import { readManifest } from "../../lib/dataHub/partitions/read";
import { getBlobByHash } from "../../lib/dataHub/storage/opfs";
import { useDatasetStore } from "../../lib/dataHub/store/datasetStore";
import { registerBrowserModel } from "../../lib/ml/browserModels";
import { listLiveModels, resolveLiveModel } from "../../lib/dataHub/streaming/liveModel";
import type { ModelArtifactFile } from "../../lib/ml/modelArtifact";
import * as projectStore from "../../lib/project-store";

const PROJECT = "long-project";
const staging = new MemoryStagingStore();

const options = (patch: Partial<StartOptions> = {}): StartOptions => ({
  device: { kind: "simulator", config: { scenario: "motion", rateHz: 100, withClock: true }, fragment: true },
  format: "auto",
  time: "auto",
  session: "marathon",
  datasetName: "Marathon",
  labels: [],
  long: { publishEveryMinutes: null, pieceRows: 400, keepRows: 150 },
  ...patch,
});

async function readAll(datasetId: string): Promise<{ seq: number[]; session: Set<unknown> }> {
  const store = useDatasetStore.getState();
  const version = store.versions[store.datasets[datasetId].currentVersionId];
  const asset = await store.getAsset(version.treeId, version.primaryAssetPath!);
  const manifest = await readManifest(PROJECT, asset!);
  const seq: number[] = [];
  const session = new Set<unknown>();
  for (const piece of manifest.partitions) {
    const text = await (await getBlobByHash(PROJECT, piece.hash))!.text();
    const { headers, rows } = JSON.parse(text.slice(4, -4)) as { headers: string[]; rows: unknown[][] };
    for (const r of rows) {
      seq.push(r[headers.indexOf("seq")] as number);
      session.add(r[headers.indexOf("session")]);
    }
  }
  return { seq, session };
}

beforeAll(async () => {
  installLocalStorageShim();
  installOpfsShim();
  await projectStore.initProjectStore();
  projectStore.ensureProject(PROJECT, PROJECT);
  projectStore.setActiveProjectId(PROJECT);
  await useDatasetStore.getState().load(PROJECT);
  uninstallLocalStorageShim();
});

beforeEach(() => {
  installLocalStorageShim();
  projectStore.ensureProject(PROJECT, PROJECT);
  projectStore.setActiveProjectId(PROJECT);
  // setImmediate stays real: the fake IndexedDB and storage run on it.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  engines.made.length = 0;
  engines.make = () => agentSqlEngine();
  staging.infos.clear();
  staging.chunks.clear();
  setStagingStoreForTests(staging);
  useRecorder.setState({ phase: "idle", stats: null, saved: null, storage: null, message: null, screenOpen: false, setupOpen: false, recoverable: [] });
});

afterEach(async () => {
  if (getActiveRecording()) await useRecorder.getState().discard();
  vi.useRealTimers();
  setStagingStoreForTests(undefined);
  uninstallLocalStorageShim();
});

afterAll(() => uninstallOpfsShim());

describe("a long recording", () => {
  it("is written out as it goes, holds only the latest samples, and ends as one session of every sample in order", async () => {
    await useRecorder.getState().start(options());
    await vi.advanceTimersByTimeAsync(14_000);
    const recording = getActiveRecording()!;
    const state = useRecorder.getState();
    expect(state.storage).not.toBeNull();
    expect(state.storage!.writtenRows).toBeGreaterThan(400);
    // The recording has far more samples than it holds.
    expect(recording.rowCount).toBeGreaterThan(1000);
    expect(recording.snapshot().rows).toBeLessThan(recording.rowCount - 400);
    expect(recording.snapshot().rows).toBeLessThan(700);
    // The numbers on screen are refreshed four times a second.
    expect(Math.abs(state.stats!.rows - recording.rowCount)).toBeLessThan(100);
    // Nothing is in the dataset yet: pieces are not a version until published.
    expect(state.storage!.datasetId).toBeNull();

    await useRecorder.getState().stop();
    const after = useRecorder.getState();
    expect(after.phase).toBe("saved");
    expect(after.saved).toMatchObject({ datasetName: "Marathon", session: "marathon", appended: false });
    const { seq, session } = await readAll(after.saved!.datasetId);
    expect(seq).toEqual(Array.from({ length: seq.length }, (_, i) => i));
    expect(seq.length).toBe(after.saved!.rows);
    expect(seq.length).toBeGreaterThan(1000);
    expect(session).toEqual(new Set(["marathon"]));
    // The safekeeping copy and the engine are let go of.
    expect(await findRecoverable(staging, PROJECT)).toEqual([]);
    expect(getActiveRecording()).toBeNull();
  });

  it("publishes the dataset on the person's Publish button, and the recording goes on", async () => {
    await useRecorder.getState().start(options());
    await vi.advanceTimersByTimeAsync(6000);
    expect(useRecorder.getState().storage!.publishedRows).toBe(0);
    await useRecorder.getState().publishNow();
    const mid = useRecorder.getState();
    expect(mid.phase).toBe("recording");
    expect(mid.storage!.datasetId).not.toBeNull();
    expect(mid.storage!.publishedRows).toBeGreaterThan(300);
    expect(mid.message).toMatch(/Published/);
    const datasetId = mid.storage!.datasetId!;
    const versionsMid = Object.values(useDatasetStore.getState().versions).filter((v) => v.datasetId === datasetId).length;
    const publishedMid = mid.storage!.publishedRows;
    // The dataset can be read now, while the recording is still going.
    expect((await readAll(datasetId)).seq.length).toBe(publishedMid);

    await vi.advanceTimersByTimeAsync(5000);
    await useRecorder.getState().stop();
    const done = useRecorder.getState();
    expect(done.saved!.datasetId).toBe(datasetId);
    const versionsEnd = Object.values(useDatasetStore.getState().versions).filter((v) => v.datasetId === datasetId).length;
    expect(versionsEnd).toBeGreaterThan(versionsMid);
    const { seq } = await readAll(datasetId);
    expect(seq).toEqual(Array.from({ length: seq.length }, (_, i) => i));
    expect(seq.length).toBeGreaterThan(publishedMid + 300);
  });

  it("makes the dataset current by itself at the interval chosen", async () => {
    await useRecorder.getState().start(options({ long: { publishEveryMinutes: 1, pieceRows: 400, keepRows: 150 } }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(useRecorder.getState().storage!.publishedRows).toBe(0);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(useRecorder.getState().storage!.publishedRows).toBeGreaterThan(1000);
    expect(useRecorder.getState().storage!.datasetId).not.toBeNull();
    await useRecorder.getState().stop();
    expect(useRecorder.getState().phase).toBe("saved");
  });

  it("a recording that is cut short after a publish is picked up where it was and finished in the same dataset", async () => {
    await useRecorder.getState().start(options());
    await vi.advanceTimersByTimeAsync(6000);
    await useRecorder.getState().publishNow();
    const datasetId = useRecorder.getState().storage!.datasetId!;
    await vi.advanceTimersByTimeAsync(4000);
    const found = await findRecoverable(staging, PROJECT);
    expect(found).toHaveLength(1);
    const info = structuredClone(found[0]);
    expect(info.sink).toMatchObject({ datasetId, session: "marathon" });
    // The staged chunks the dataset already holds were let go of; what is left is what a crash would leave.
    const publishedRows = info.sink!.publishedRows;
    expect([...staging.chunks.values()].every((c) => c.chunk.toRow > publishedRows)).toBe(true);
    const keptChunks = [...staging.chunks.entries()].map(([key, c]) => [key, structuredClone(c)] as const);
    // Safekeeping is as of its last write, a couple of seconds behind the recording.
    const stagedThrough = Math.max(...keptChunks.map(([, c]) => c.chunk.toRow));
    expect(stagedThrough).toBeGreaterThan(publishedRows);

    // The tab dies: the recording is gone and only the safekeeping copy is left.
    await useRecorder.getState().discard();
    staging.infos.set(info.id, info);
    for (const [key, c] of keptChunks) staging.chunks.set(key, c);

    const saved = await useRecorder.getState().recover(info);
    expect(saved.datasetId).toBe(datasetId);
    expect(saved.session).toBe("marathon");
    const { seq, session } = await readAll(datasetId);
    // Every sample once and in order: those published before, and those staged after.
    expect(seq).toEqual(Array.from({ length: seq.length }, (_, i) => i));
    expect(seq.length).toBe(stagedThrough);
    expect(session).toEqual(new Set(["marathon"]));
    expect(await findRecoverable(staging, PROJECT)).toEqual([]);
  });
});

describe("a model on the live signal, through the service", () => {
  it("needs a recording to run on, says when the model is gone, and is cleared when the recording ends", async () => {
    await expect(useRecorder.getState().startLive("any", { input: { kind: "latest" }, everySeconds: 1, sendBack: null })).rejects.toThrow(/Start a recording first/);
    await useRecorder.getState().start(options({ long: undefined }));
    await vi.advanceTimersByTimeAsync(1500);
    await useRecorder.getState().startLive("no-such-model", { input: { kind: "latest" }, everySeconds: 1, sendBack: null });
    const live = useRecorder.getState().live;
    expect(live?.status).toBe("error");
    expect(live?.message).toMatch(/no longer in the project/);
    useRecorder.getState().stopLive();
    expect(useRecorder.getState().live).toBeNull();
    await useRecorder.getState().stop();
    expect(useRecorder.getState().live).toBeNull();
  });
});

describe("finding a model the board can drive", () => {
  const artifact = (patch: Partial<ModelArtifactFile> = {}): ModelArtifactFile => ({
    formatVersion: 1, kind: "model", modelName: "activity-net", savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs",
    modality: { input: "tabular", output: "classification" }, inputShape: [1],
    featureNames: ["ax_std"], classNames: ["calm", "active"], topology: { m: 1 }, weightSpecs: [], weightDataBase64: "",
    ...patch,
  });

  it("offers the project's trained models, loads one with its inputs and classes, and refuses what a board cannot drive", async () => {
    const good = await registerBrowserModel(PROJECT, artifact(), { metadata: { targetColumn: "state" } });
    const noInputs = await registerBrowserModel(PROJECT, artifact({ modelName: "no-inputs", featureNames: undefined, weightDataBase64: "AA==" }), { metadata: {} });
    const text = await registerBrowserModel(PROJECT, artifact({ modelName: "text-head", weightDataBase64: "AQ==", encoder: { kind: "text", modelId: "x/y" } as never }), { metadata: { taskType: "classification" } });

    const offered = listLiveModels(PROJECT).map((m) => m.name);
    expect(offered).toContain(good!.asset.name);

    const loaded = await resolveLiveModel(PROJECT, good!.asset.id);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.model.featureNames).toEqual(["ax_std"]);
      expect(loaded.model.head).toMatchObject({ index: 0, taskType: "classification", classNames: ["calm", "active"] });
    }
    const none = await resolveLiveModel(PROJECT, noInputs!.asset.id);
    expect(none.ok).toBe(false);
    expect(!none.ok && none.message).toMatch(/does not record which inputs/);
    const encoder = await resolveLiveModel(PROJECT, text!.asset.id);
    expect(encoder.ok).toBe(false);
    expect(!encoder.ok && encoder.message).toMatch(/reads text/);
    const gone = await resolveLiveModel(PROJECT, "nothing");
    expect(!gone.ok && gone.message).toMatch(/no longer in the project/);
  });
});

