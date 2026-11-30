// Reading a sensor dataset's current version back as a table, for the Signal Lab. The data engine reads the stored Parquet file; the
// table is held in memory, so a very large dataset is refused with a sentence that says what to do instead.

import { createEngine } from "@/lib/dataHub/engine";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { ensureDatasetStoreLoaded } from "@/lib/pipelines/assets/ensureDatasetStoreLoaded";
import { loadVersionFrame } from "@/lib/pipelines/assets/loadVersionFrame";
import type { DataFrame } from "@/lib/ml/preprocessing/types";

/** The most samples the lab loads. Past this the table is better processed by PrepFlow steps, which do not need it on screen. */
export const MAX_LAB_ROWS = 1_500_000;

export async function loadSensorTable(projectId: string, datasetId: string): Promise<{ df: DataFrame; name: string }> {
  await ensureDatasetStoreLoaded(projectId);
  const store = useDatasetStore.getState();
  const dataset = store.datasets[datasetId];
  if (!dataset) throw new Error("That dataset is no longer in this project.");
  const version = store.versions[dataset.currentVersionId];
  const rows = version?.stats.rowCount ?? 0;
  if (rows > MAX_LAB_ROWS) throw new Error(`This dataset has ${rows.toLocaleString()} samples, more than the lab holds at once (${MAX_LAB_ROWS.toLocaleString()}). Process it with the signal steps in PrepFlow instead.`);
  const engine = await createEngine();
  try {
    const loaded = await loadVersionFrame({
      projectId,
      ref: { kind: "Dataset", projectId, assetId: dataset.id, versionId: dataset.currentVersionId },
      engine,
      tableName: `signal-lab-${Date.now()}`,
      label: `The dataset "${dataset.name}"`,
    });
    if (!loaded.ok) throw new Error(loaded.message);
    return { df: loaded.df, name: dataset.name };
  } finally {
    await engine.close().catch(() => {});
  }
}
