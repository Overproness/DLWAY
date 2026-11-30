// What several boards leave in the project, through the real dataset storage on the fake SQL engine: one table with a session for each board (new, and added to an existing one), and, for a long
// recording, a dataset written in pieces for each board.
import "fake-indexeddb/auto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";

const engines = vi.hoisted(() => ({ make: null as null | (() => unknown) }));
vi.mock("@/lib/dataHub/engine", () => ({ createEngine: async () => (engines.make as () => { engine: unknown })().engine }));

import { agentSqlEngine } from "../helpers/agentSqlEngine";
import { Recording } from "../../lib/dataHub/streaming/recording";
import { RecordingPieces } from "../../lib/dataHub/streaming/recordingPieces";
import { saveRecordingAsDataset } from "../../lib/dataHub/streaming/recordingSave";
import { useRecorder, getActiveRecording, setStagingStoreForTests } from "../../lib/dataHub/streaming/recorderService";
import { MemoryStagingStore, findRecoverable } from "../../lib/dataHub/streaming/staging";
import { isPartitionManifestAsset } from "../../lib/dataHub/partitions/manifest";
import { readManifest } from "../../lib/dataHub/partitions/read";
import { getBlobByHash } from "../../lib/dataHub/storage/opfs";
import { useDatasetStore } from "../../lib/dataHub/store/datasetStore";
import * as projectStore from "../../lib/project-store";

const PROJECT = "boards-project";
const staging = new MemoryStagingStore();

function recorded(session: string, count: number, channel = "x"): Recording {
  const recording = new Recording({ session, format: "auto", time: { source: "rate", declaredRateHz: 100 }, skipLines: 0 });
  recording.push(new TextEncoder().encode(Array.from({ length: count }, (_, i) => `${channel}:${i}`).join("\n") + "\n"), 1000);
  return recording;
}

/** Every row of a dataset's newest version, whether it is one file or pieces. */
async function rowsOf(datasetId: string): Promise<Record<string, unknown>[]> {
  const store = useDatasetStore.getState();
  const version = store.versions[store.datasets[datasetId].currentVersionId];
  const asset = (await store.getAsset(version.treeId, version.primaryAssetPath!))!;
  const hashes = isPartitionManifestAsset(asset) ? (await readManifest(PROJECT, asset)).partitions.map((p) => p.hash) : [asset.blob!.hash];
  const rows: Record<string, unknown>[] = [];
  for (const hash of hashes) {
    const text = await (await getBlobByHash(PROJECT, hash))!.text();
    const parsed = JSON.parse(text.slice(4, -4)) as { headers: string[]; rows: unknown[][] };
    rows.push(...parsed.rows.map((r) => Object.fromEntries(parsed.headers.map((h, i) => [h, r[i]]))));
  }
  return rows;
}

const countBy = (rows: Record<string, unknown>[]) => rows.reduce<Record<string, number>>((out, r) => ({ ...out, [String(r.session)]: (out[String(r.session)] ?? 0) + 1 }), {});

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
  engines.make = () => agentSqlEngine();
  staging.infos.clear();
  staging.chunks.clear();
  setStagingStoreForTests(staging);
});

afterEach(async () => {
  if (getActiveRecording()) await useRecorder.getState().discard();
  vi.useRealTimers();
  setStagingStoreForTests(undefined);
  uninstallLocalStorageShim();
});

afterAll(() => uninstallOpfsShim());

describe("saving the recordings of several boards", () => {
  it("makes one table with a session for each, their columns side by side", async () => {
    const saved = await saveRecordingAsDataset({ projectId: PROJECT, recording: recorded("run · left", 30, "ax"), others: [recorded("run · right", 20, "temp")], datasetName: "Two boards" });
    expect(saved).toMatchObject({ datasetName: "Two boards", session: "run · left, run · right", sessionCount: 2, rows: 50, totalRows: 50, appended: false });
    const rows = await rowsOf(saved.datasetId);
    expect(countBy(rows)).toEqual({ "run · left": 30, "run · right": 20 });
    expect(rows[0]).toMatchObject({ ax: 0, temp: null, seq: 0 });
    expect(rows[30]).toMatchObject({ ax: null, temp: 0, seq: 0 });
    const store = useDatasetStore.getState();
    expect(store.versions[store.datasets[saved.datasetId].currentVersionId].label).toBe("Recording of 2 boards · 50 samples");
  });
});

describe("a long recording of two simulated boards", () => {
  it("writes each into its own dataset, every sample once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    const simulated = (scenario: "motion" | "temperature") => ({ kind: "simulator" as const, config: { scenario, rateHz: 100, withClock: true } });
    await useRecorder.getState().start({ device: simulated("motion"), boardName: "one", extra: [{ name: "two", device: simulated("temperature") }], format: "auto", time: "auto", session: "long", datasetName: "Pair", labels: [], long: { publishEveryMinutes: null, pieceRows: 300, keepRows: 100 } });
    await vi.advanceTimersByTimeAsync(9000);
    await useRecorder.getState().publishNow();
    expect(useRecorder.getState().message).toMatch(/Published .*"Pair".*"Pair · two"/);
    await vi.advanceTimersByTimeAsync(3000);
    await useRecorder.getState().stop();
    const state = useRecorder.getState();
    expect(state.phase).toBe("saved");
    expect(state.saved).toMatchObject({ datasetName: "Pair", session: "long · one", otherDatasets: ["Pair · two"] });
    const datasets = Object.values(useDatasetStore.getState().datasets);
    for (const [name, session] of [["Pair", "long · one"], ["Pair · two", "long · two"]]) {
      const rows = await rowsOf(datasets.find((d) => d.name === name)!.id);
      expect(rows.length, name).toBeGreaterThan(900);
      expect(rows.map((r) => r.seq), name).toEqual(rows.map((_, i) => i));
      expect(new Set(rows.map((r) => r.session))).toEqual(new Set([session]));
    }
    expect(await findRecoverable(staging, PROJECT)).toEqual([]);
  });
});

describe("a long recording of two boards whose second save fails", () => {
  it("keeps only the failed board for recovery, so the first board's samples are not written twice", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    const finish = RecordingPieces.prototype.finish;
    let calls = 0;
    const failing = vi.spyOn(RecordingPieces.prototype, "finish").mockImplementation(async function (this: RecordingPieces, recording: Recording) {
      if (++calls === 2) throw new Error("the disk is full");
      return finish.call(this, recording);
    });
    try {
      const simulated = { kind: "simulator" as const, config: { scenario: "motion" as const, rateHz: 100, withClock: true } };
      await useRecorder.getState().start({ device: simulated, boardName: "one", extra: [{ name: "two", device: simulated }], format: "auto", time: "auto", session: "half", datasetName: "Half", labels: [], long: { publishEveryMinutes: null, pieceRows: 300, keepRows: 100 } });
      await vi.advanceTimersByTimeAsync(6000);
      await useRecorder.getState().stop();
      expect(useRecorder.getState().phase).toBe("error");
      expect(useRecorder.getState().message).toMatch(/the disk is full/);
      const left = await findRecoverable(staging, PROJECT);
      expect(left.map((i) => i.meta.session)).toEqual(["half · two"]);
    } finally {
      failing.mockRestore();
    }
  });
});
