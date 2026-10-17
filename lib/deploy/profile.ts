// The Data Hub's profile of the data a model was trained on: each column's range and middle, which a form needs to start from and to flag a
// value that lies outside what the model has seen. Read from the profile cache the Data Hub keeps; nothing is computed here, so a dataset
// that was never profiled gives no ranges, and the signature says so (a finding), instead of a number made up.

import type { ColumnProfile } from "@/lib/dataHub/eda";
import { getCachedProfile } from "@/lib/dataHub/profile/profileStore";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { getAsset } from "@/lib/project-store";
import { trainedOn } from "./lineage";

export interface ModelProfile {
  profile: ColumnProfile[];
  /** Where it came from, in words: "churn.csv, version 3". */
  source: string;
}

/** The profile of the dataset version a model was trained on, or null when it is not known (an imported model, a dataset that is gone or not yet profiled). */
export async function profileForModel(projectId: string, modelAssetId: string): Promise<ModelProfile | null> {
  const { datasetId, versionId } = trainedOn(projectId, modelAssetId);
  if (!datasetId) return null;
  const store = useDatasetStore.getState();
  // The Data Hub's store holds one project at a time; when it is on another, there is nothing to read here.
  if (store.projectId !== projectId) return null;
  const dataset = store.datasets[datasetId];
  if (!dataset) return null;
  const history = await store.loadVersionHistory(datasetId).catch(() => []);
  const wanted = versionId ?? dataset.currentVersionId;
  const version = history.find((v) => v.id === wanted) ?? history.find((v) => v.id === dataset.currentVersionId);
  if (!version?.primaryAssetPath) return null;
  const cached = await getCachedProfile(version.id, version.primaryAssetPath).catch(() => null);
  if (!cached || cached.profiles.length === 0) return null;
  return { profile: cached.profiles, source: `${dataset.name}, version ${version.versionNumber}` };
}

/** The profile of one dataset version by its id (the raw table a preprocessing pipeline was fitted on), or null when it is not known. */
export async function profileForVersion(projectId: string, versionId: string): Promise<ModelProfile | null> {
  const asset = getAsset(versionId, projectId);
  const datasetId = asset?.metadata?.datasetId;
  if (typeof datasetId !== "string") return null;
  const store = useDatasetStore.getState();
  if (store.projectId !== projectId) return null;
  const dataset = store.datasets[datasetId];
  if (!dataset) return null;
  const history = await store.loadVersionHistory(datasetId).catch(() => []);
  const version = history.find((v) => v.id === versionId);
  if (!version?.primaryAssetPath) return null;
  const cached = await getCachedProfile(version.id, version.primaryAssetPath).catch(() => null);
  if (!cached || cached.profiles.length === 0) return null;
  return { profile: cached.profiles, source: `${dataset.name}, version ${version.versionNumber}` };
}
