// Opt-in: a long recording written in pieces, on a REAL DuckDB (DuckDB-WASM, the engine the tab runs): the pieces are real Parquet, the partitioned table reads back whole, a session added to it
// is found by name, and PrepFlow's own table loader (the one Signal Lab uses) reads the recording. Skipped unless DLWAY_LIVE_DUCKDB is set — see __tests__/helpers/duckdbNodeEngine.ts.
import "fake-indexeddb/auto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { Recording } from "../../lib/dataHub/streaming/recording";
import { RecordingPieces } from "../../lib/dataHub/streaming/recordingPieces";
import { useDatasetStore } from "../../lib/dataHub/store/datasetStore";
import { registerDatasetVersionTable } from "../../lib/pipelines/assets/registerDatasetVersionTable";
import * as projectStore from "../../lib/project-store";

const PROJECT = "live-pieces";
const enc = new TextEncoder();

function record(count: number, from = 0, recording?: Recording): Recording {
  const r = recording ?? new Recording({ session: "run", format: "auto", time: { source: "rate", declaredRateHz: 200 } });
  let text = "";
  for (let i = from; i < from + count; i++) text += `x:${i},y:${(i % 7) - 3}\n`;
  const bytes = enc.encode(text);
  for (let i = 0; i < bytes.length; i += 96) r.push(bytes.slice(i, i + 96), 2_000_000 + i);
  return r;
}

describe.skipIf(!DUCKDB_ENABLED)("a recording in pieces on a real DuckDB", { timeout: 180_000 }, () => {
  beforeAll(async () => {
    installLocalStorageShim();
    installOpfsShim();
    await projectStore.initProjectStore();
    projectStore.ensureProject(PROJECT, PROJECT);
    projectStore.setActiveProjectId(PROJECT);
    await useDatasetStore.getState().load(PROJECT);
  });
  afterAll(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("writes real Parquet pieces that read back as one table, with the types the recorder gives", async () => {
    const engine = await realEngine();
    const recording = record(900);
    const pieces = new RecordingPieces({ projectId: PROJECT, datasetName: "Real pieces", session: "first" }, { engine });
    await pieces.writePiece(recording);
    recording.takeChunk();
    recording.release(pieces.progress.writtenRows, { keep: 50 });
    record(600, 900, recording);
    const saved = await pieces.finish(recording);

    const store = useDatasetStore.getState();
    const version = store.versions[saved.versionId];
    const sql = await registerDatasetVersionTable(PROJECT, version, engine, "live-pieces-read");
    const types = await engine.query(`SELECT typeof(session), typeof(seq), typeof(t), typeof(received_at), typeof(x) FROM ${sql} LIMIT 1`);
    expect(types.rows[0]).toEqual(["VARCHAR", "BIGINT", "DOUBLE", "TIMESTAMP", "DOUBLE"]);
    const summary = await engine.query(`SELECT count(*), min(seq), max(seq), count(DISTINCT seq), min(x), max(x) FROM ${sql}`);
    const rows = recording.rowCount;
    // The first line is dropped (a port can open mid-line), so x runs from 1 to `rows`.
    expect(summary.rows[0].map(Number)).toEqual([rows, 0, rows - 1, rows, 1, rows]);
    await engine.close();
  });

  it("adds a session to a table written in pieces and finds the sessions already there", async () => {
    const engine = await realEngine();
    const first = await new RecordingPieces({ projectId: PROJECT, datasetName: "Real sessions", session: "monday" }, { engine }).finish(record(300));
    // The same name again must not be reused: the session names in the table are read through the engine.
    const second = await new RecordingPieces({ projectId: PROJECT, datasetName: "x", appendToDatasetId: first.datasetId, session: "monday" }, { engine }).finish(record(200));
    expect(second.session).toBe("monday (2)");
    const store = useDatasetStore.getState();
    const sql = await registerDatasetVersionTable(PROJECT, store.versions[second.versionId], engine, "live-pieces-read-2");
    const bySession = await engine.query(`SELECT session, count(*) FROM ${sql} GROUP BY session ORDER BY session`);
    expect(bySession.rows.map((r) => [r[0], Number(r[1])])).toEqual([["monday", first.rows], ["monday (2)", second.rows]]);
    await engine.close();
  });
});
