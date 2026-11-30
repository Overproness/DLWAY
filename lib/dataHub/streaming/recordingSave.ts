// Saving a recording into the project: a new dataset, or a new session added under the ones a dataset already holds. The table is
// written as typed Parquet through the data engine, so channels stay numbers and `t` stays a time axis.

import { createEngine } from "@/lib/dataHub/engine";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { ensureDatasetStoreLoaded } from "@/lib/pipelines/assets/ensureDatasetStoreLoaded";
import { buildDataFrameVersionInput } from "@/lib/pipelines/assets/publishDataFrameAsVersion";
import { loadVersionFrame } from "@/lib/pipelines/assets/loadVersionFrame";
import type { Recording } from "./recording";
import { SENSOR_DATASET_TAG, appendFrames, recordingToDataFrame, uniqueSessionName } from "./recordingFrame";

/** The most rows a dataset may hold when a session is added to it: the table is rebuilt in memory to write the next version. */
export const MAX_APPEND_ROWS = 2_000_000;

export interface SavedRecording {
  datasetId: string;
  versionId: string;
  datasetName: string;
  /** The session name actually used (made unique when adding to a dataset). */
  session: string;
  rows: number;
  totalRows: number;
  appended: boolean;
}

/** The note a version of a recording carries: its name, how many samples, the rate and the lines left out. */
export function describeRecording(recording: Recording, session: string, rows: number): string {
  const stats = recording.stats();
  const rate = stats.sampleRateHz ? ` at ${Number(stats.sampleRateHz.toPrecision(4))} Hz` : "";
  const bad = recording.parseErrors > 0 ? ` · ${recording.parseErrors} unreadable line${recording.parseErrors === 1 ? "" : "s"} left out` : "";
  return `Recording "${session}" · ${rows.toLocaleString()} samples${rate}${bad}`;
}

export async function saveRecordingAsDataset(input: {
  projectId: string;
  recording: Recording;
  /** The name of a new dataset. Ignored when adding to an existing one. */
  datasetName: string;
  /** Add the recording as a new session to this dataset instead of making a new one. */
  appendToDatasetId?: string;
}): Promise<SavedRecording> {
  const { projectId, recording } = input;
  if (recording.rowCount === 0) throw new Error("Nothing was recorded, so there is nothing to save.");
  await ensureDatasetStoreLoaded(projectId);
  const store = useDatasetStore.getState();
  const columns = recording.snapshot();
  let engine: EngineHandle | undefined;
  try {
    engine = await createEngine();
  } catch {
    engine = undefined; // the table is then written as CSV and its types guessed on reading
  }
  try {
    if (input.appendToDatasetId) {
      const dataset = store.datasets[input.appendToDatasetId];
      if (!dataset) throw new Error("The dataset to add to is no longer in this project.");
      const current = store.versions[dataset.currentVersionId];
      const rowsBefore = current?.stats.rowCount ?? 0;
      if (rowsBefore + columns.rows > MAX_APPEND_ROWS) throw new Error(`The dataset would hold more than ${MAX_APPEND_ROWS.toLocaleString()} samples. Save this recording as a new dataset instead.`);
      if (!engine) throw new Error("The data engine could not start, so the earlier sessions cannot be read. Save this recording as a new dataset instead.");
      const loaded = await loadVersionFrame({
        projectId,
        ref: { kind: "Dataset", projectId, assetId: dataset.id, versionId: dataset.currentVersionId },
        engine,
        tableName: `recording-append-${Date.now()}`,
        label: `The dataset "${dataset.name}"`,
      });
      if (!loaded.ok) throw new Error(loaded.message);
      const session = uniqueSessionName(loaded.df, recording.session);
      const merged = appendFrames(loaded.df, recordingToDataFrame(columns, session));
      const versionInput = await buildDataFrameVersionInput({ projectId, df: merged, createdBy: "import", label: describeRecording(recording, session, columns.rows), engine });
      const version = await store.addVersion(dataset.id, versionInput);
      return { datasetId: dataset.id, versionId: version.id, datasetName: dataset.name, session, rows: columns.rows, totalRows: merged.rowCount, appended: true };
    }
    const df = recordingToDataFrame(columns, recording.session);
    const versionInput = await buildDataFrameVersionInput({ projectId, df, createdBy: "import", label: describeRecording(recording, recording.session, columns.rows), engine });
    const name = input.datasetName.trim() || "Sensor recording";
    const dataset = await store.addDataset({ name, kind: "tabular", origin: "data_hub", tags: [SENSOR_DATASET_TAG], initialVersion: versionInput });
    return { datasetId: dataset.id, versionId: dataset.currentVersionId, datasetName: name, session: recording.session, rows: columns.rows, totalRows: columns.rows, appended: false };
  } finally {
    await engine?.close().catch(() => {});
  }
}
