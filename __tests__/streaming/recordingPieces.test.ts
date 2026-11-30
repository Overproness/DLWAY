// A long recording written in pieces: the samples are written out as it goes and let go of, every piece keeps its place in the session, a version can be published while the recording goes
// on, and a recording cut short carries on in the same dataset. On the fake SQL engine, with real dataset storage (fake IndexedDB and OPFS).
import "fake-indexeddb/auto";
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { agentSqlEngine } from "../helpers/agentSqlEngine";
import { Recording } from "../../lib/dataHub/streaming/recording";
import { RecordingPieces, KEEP_ROWS } from "../../lib/dataHub/streaming/recordingPieces";
import { MemoryStagingStore, Stager, recoverRecording } from "../../lib/dataHub/streaming/staging";
import { isPartitionManifestAsset, manifestRowCount } from "../../lib/dataHub/partitions/manifest";
import { readManifest } from "../../lib/dataHub/partitions/read";
import { getBlobByHash } from "../../lib/dataHub/storage/opfs";
import { useDatasetStore } from "../../lib/dataHub/store/datasetStore";
import * as projectStore from "../../lib/project-store";

const PROJECT = "pieces-project";
const enc = new TextEncoder();

/** A recording of `count` samples on a fixed 100 Hz clock, two channels: x counts up, y is its square root. */
function record(count: number, from = 0, recording?: Recording): Recording {
  const r = recording ?? new Recording({ session: "run", format: "auto", time: { source: "rate", declaredRateHz: 100 } });
  let text = "";
  for (let i = from; i < from + count; i++) text += `x:${i},y:${Math.sqrt(i).toFixed(3)}\n`;
  // One chunk per few lines, so the samples arrive as they do from a port.
  const bytes = enc.encode(text);
  for (let i = 0; i < bytes.length; i += 64) r.push(bytes.slice(i, i + 64), 1_000_000 + i);
  return r;
}

/** The rows of every piece of a version, read back from the stored files (the fake engine writes "PAR1" + JSON + "PAR1"). */
async function piecesOf(datasetId: string, versionId?: string): Promise<{ headers: string[]; rows: unknown[][] }[]> {
  const store = useDatasetStore.getState();
  const dataset = store.datasets[datasetId];
  const version = store.versions[versionId ?? dataset.currentVersionId];
  const asset = await store.getAsset(version.treeId, version.primaryAssetPath!);
  expect(isPartitionManifestAsset(asset)).toBe(true);
  const manifest = await readManifest(PROJECT, asset!);
  const out: { headers: string[]; rows: unknown[][] }[] = [];
  for (const piece of manifest.partitions) {
    const file = await getBlobByHash(PROJECT, piece.hash);
    const text = await file!.text();
    out.push(JSON.parse(text.slice(4, -4)));
  }
  return out;
}

const column = (piece: { headers: string[]; rows: unknown[][] }, name: string): unknown[] => piece.rows.map((r) => r[piece.headers.indexOf(name)]);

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
});
afterEach(() => {
  uninstallLocalStorageShim();
});

afterAll(() => uninstallOpfsShim());

describe("a recording in pieces", () => {
  it("writes the samples out as pieces that keep their place in the session, and makes the dataset from them", async () => {
    const fake = agentSqlEngine();
    const recording = record(120);
    const pieces = new RecordingPieces({ projectId: PROJECT, datasetName: "Long run", session: "run" }, { engine: fake.engine });

    // The first half goes out as a piece, and the recording lets go of it, keeping only the latest.
    const first = await pieces.writePiece(recording);
    expect(first).toBe(recording.rowCount);
    const sampleCount = recording.rowCount;
    expect(pieces.progress).toMatchObject({ writtenRows: sampleCount, publishedRows: 0, pieces: 1, datasetId: null });
    recording.release(pieces.progress.writtenRows, { keep: 20, force: true });
    expect(recording.firstHeldRow).toBe(sampleCount - 20);
    expect(recording.rowCount).toBe(sampleCount);
    expect(recording.stats().rows).toBe(sampleCount);

    // More arrives and the sample numbers carry on from where they were.
    record(80, 120, recording);
    expect(recording.rowCount).toBeGreaterThan(sampleCount + 70);
    const saved = await pieces.finish(recording);
    expect(saved.rows).toBe(recording.rowCount);
    expect(saved.appended).toBe(false);

    const parts = await piecesOf(saved.datasetId, saved.versionId);
    expect(parts).toHaveLength(2);
    const seq = parts.flatMap((p) => column(p, "seq") as number[]);
    expect(seq).toEqual(Array.from({ length: recording.rowCount }, (_, i) => i));
    // The same session in every piece, and the channel values arrive in order across the join.
    expect(new Set(parts.flatMap((p) => column(p, "session")))).toEqual(new Set(["run"]));
    const x = parts.flatMap((p) => column(p, "x") as number[]);
    expect(x).toHaveLength(recording.rowCount);
    expect(x.slice(0, 5)).toEqual([1, 2, 3, 4, 5].map((v) => v)); // the first line is dropped (it can be cut off where a port opens)
    expect(x.every((v, i) => i === 0 || v === x[i - 1] + 1)).toBe(true);

    const store = useDatasetStore.getState();
    const dataset = store.datasets[saved.datasetId];
    expect(dataset.name).toBe("Long run");
    expect(dataset.tags).toContain("sensor-recording");
    expect(store.versions[saved.versionId].stats.rowCount).toBe(recording.rowCount);
    await fake.dispose();
  });

  it("publishes a version while the recording goes on, and a later version adds to it without rewriting the earlier pieces", async () => {
    const fake = agentSqlEngine();
    const recording = record(100);
    const pieces = new RecordingPieces({ projectId: PROJECT, datasetName: "Live run", session: "live" }, { engine: fake.engine });

    const early = await pieces.publish(recording);
    expect(early).not.toBeNull();
    const firstRows = recording.rowCount;
    expect(pieces.progress.publishedRows).toBe(firstRows);
    // Nothing new: publishing again does nothing.
    expect(await pieces.publish(recording)).toBeNull();

    record(60, 100, recording);
    const later = await pieces.publish(recording);
    expect(later!.datasetId).toBe(early!.datasetId);
    expect(later!.versionId).not.toBe(early!.versionId);

    const store = useDatasetStore.getState();
    expect(store.versions[early!.versionId].stats.rowCount).toBe(firstRows);
    expect(store.versions[later!.versionId].stats.rowCount).toBe(recording.rowCount);
    // The earlier version is untouched and still reads as it did; its piece is the very same file in the later one.
    const before = await piecesOf(early!.datasetId, early!.versionId);
    const after = await piecesOf(later!.datasetId, later!.versionId);
    expect(before).toHaveLength(1);
    expect(after).toHaveLength(2);
    expect(after[0]).toEqual(before[0]);
    expect(manifestRowCount(await readManifest(PROJECT, (await store.getAsset(store.versions[later!.versionId].treeId, store.versions[later!.versionId].primaryAssetPath!))!))).toBe(recording.rowCount);
    await pieces.close();
    await fake.dispose();
  });

  it("adds a recording as a new session to a dataset written in pieces", async () => {
    const fake = agentSqlEngine();
    const one = new RecordingPieces({ projectId: PROJECT, datasetName: "Two runs", session: "monday" }, { engine: fake.engine });
    const first = await one.finish(record(80));
    const two = new RecordingPieces({ projectId: PROJECT, datasetName: "ignored", appendToDatasetId: first.datasetId, session: "tuesday" }, { engine: fake.engine });
    const second = await two.finish(record(70));
    expect(second.appended).toBe(true);
    expect(second.datasetId).toBe(first.datasetId);
    const parts = await piecesOf(second.datasetId, second.versionId);
    expect(parts).toHaveLength(2);
    expect(new Set(parts.flatMap((p) => column(p, "session")))).toEqual(new Set(["monday", "tuesday"]));
    // Each session counts its own samples from 0.
    expect((column(parts[1], "seq") as number[])[0]).toBe(0);
    expect(useDatasetStore.getState().versions[second.versionId].stats.rowCount).toBe(first.rows + second.rows);
    await fake.dispose();
  });

  it("carries on in the same dataset when the recording was cut short, from what was last published", async () => {
    const fake = agentSqlEngine();
    const staging = new MemoryStagingStore();
    const recording = record(120);
    const stager = new Stager(staging, "rec-1", { projectId: PROJECT, datasetName: "Cut short", startedAt: Date.now() });
    await stager.flush(recording);
    const pieces = new RecordingPieces({ projectId: PROJECT, datasetName: "Cut short", session: "crash" }, { engine: fake.engine });
    const published = await pieces.publish(recording);
    const publishedRows = pieces.progress.publishedRows;
    await stager.published(recording, pieces.state!);

    // The tab is closed after more samples were staged but before they were published. What the dataset holds has been let go of in the safekeeping copy.
    record(50, 120, recording);
    await stager.flush(recording);
    const info = (await staging.listInfos(PROJECT)).find((i) => i.id === "rec-1")!;
    expect(info.sink).toMatchObject({ datasetId: published!.datasetId, session: "crash", publishedRows });
    expect([...staging.chunks.values()].every((c) => c.chunk.fromRow >= 0)).toBe(true);

    const recovered = await recoverRecording(staging, info);
    expect(recovered.rowCount).toBe(recording.rowCount);
    const resumed = new RecordingPieces({ projectId: PROJECT, datasetName: "Cut short", session: "ignored" }, { engine: fake.engine, resume: info.sink });
    const saved = await resumed.finish(recovered);
    expect(saved.datasetId).toBe(published!.datasetId);
    expect(saved.session).toBe("crash");
    const parts = await piecesOf(saved.datasetId, saved.versionId);
    const seq = parts.flatMap((p) => column(p, "seq") as number[]);
    // Every sample once, in order: none lost, none doubled.
    expect(seq).toEqual(Array.from({ length: recording.rowCount }, (_, i) => i));
    await fake.dispose();
  });

  it("refuses to carry on into a dataset that is gone, and says nothing was recorded for an empty recording", async () => {
    const fake = agentSqlEngine();
    const gone = new RecordingPieces({ projectId: PROJECT, datasetName: "x", session: "s" }, { engine: fake.engine, resume: { datasetId: "no-such", session: "s", publishedRows: 5 } });
    await expect(gone.finish(record(20))).rejects.toThrow(/no longer in the project/);
    const empty = new RecordingPieces({ projectId: PROJECT, datasetName: "Empty", session: "s" }, { engine: fake.engine });
    await expect(empty.finish(new Recording({ session: "s", format: "auto", time: "auto" }))).rejects.toThrow(/Nothing was recorded/);
    await fake.dispose();
  });
});

describe("letting go of written samples", () => {
  it("keeps the latest and never lets go of samples that are not yet in safekeeping", () => {
    const recording = record(200);
    const total = recording.rowCount;
    // Safekeeping has taken nothing yet: nothing is let go of, however much is asked.
    expect(recording.release(total, { keep: 10 })).toBe(0);
    expect(recording.firstHeldRow).toBe(0);
    const chunk = recording.takeChunk()!;
    expect(chunk.toRow).toBe(total);
    // Now it can go, down to the 10 kept.
    expect(recording.release(total, { keep: 10 })).toBe(total - 10);
    expect(recording.firstHeldRow).toBe(total - 10);
    expect(recording.snapshot().rows).toBe(10);
    // The recording goes on as if nothing had happened: the next sample is number `total`, and its chunk is cut from the right place.
    record(5, 200, recording);
    const next = recording.takeChunk()!;
    expect(next.fromRow).toBe(total);
    expect(next.toRow).toBe(recording.rowCount);
    expect(next.t).toHaveLength(recording.rowCount - total);
    // The latest of a channel is still readable for the live view.
    expect(recording.tail("x", 3).values).toHaveLength(3);
  });

  it("holds at most the samples it was asked to keep after a long run", () => {
    const recording = record(500);
    recording.takeChunk();
    recording.release(recording.rowCount, { keep: KEEP_ROWS });
    // Fewer rows than the default keep: nothing to let go of.
    expect(recording.firstHeldRow).toBe(0);
    recording.release(recording.rowCount, { keep: 100 });
    expect(recording.snapshot().rows).toBe(100);
    expect(recording.stats().elapsedSeconds).toBeGreaterThan(4);
  });
});
