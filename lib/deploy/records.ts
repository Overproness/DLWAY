// What a project remembers about deploying a model: one `deploymentConfig` asset per model (metadata.source === "deploy"), listing
// its releases. A release is one built bundle, kept in the content-addressed blob store file by file, so two releases that share a
// file (the same weights, the same runtime) store it once, and an identical rebuild is recognised by its hash.
//
// A bundle takes one reference on each of its files and gives back exactly those when it is dropped. The blob store's own
// collection frees a file only when nothing references it any more, so dropping a release never breaks another.
//
// Pipeline packages (metadata.source === "pipeline", lib/ml/deploymentPackages.ts) are a different kind of record and are not
// touched here.

import { getBlobByHash, putBlob, releaseBlob } from "@/lib/dataHub/storage/opfs";
import { getAsset, getProjectAssets, removeAsset, upsertAsset, type ProjectAsset } from "@/lib/project-store";
import type { BuiltBundle } from "./bundle/build";
import type { BundleFile } from "./bundle/files";
import type { CheckReport } from "./checks/run";
import type { SignatureCorrections } from "./signature/types";

export interface ReleaseFileEntry {
  path: string;
  /** The blob store's hash of the file. */
  hash: string;
  size: number;
  contentType: string;
}

export interface ReleaseChecks {
  ok: boolean;
  summary: string;
}

/** Where a release has been sent. `build` is a bundle that has been built and not sent anywhere. */
export type ReleaseDestination = "build" | "download" | "huggingface-space" | "github-pages" | "project-folder";

export interface ReleaseRecord {
  id: string;
  /** "sha256-<hex>" of the bundle's dlway.json, which names every file by hash. It names the bundle. */
  bundleHash: string;
  /** The runtime build the bundle carries. */
  runtimeVersion: string;
  /** Which stored copy of the model the bundle was made from (the model asset's blob hash). */
  modelHash: string | null;
  builtAt: number;
  destination: ReleaseDestination;
  /** The address of a published release. */
  url?: string;
  checks: ReleaseChecks;
  files: ReleaseFileEntry[];
  totalBytes: number;
}

export interface Deployment {
  asset: ProjectAsset;
  name: string;
  modelAssetId: string;
  modelName: string;
  corrections: SignatureCorrections;
  /** Newest first. */
  releases: ReleaseRecord[];
}

export function isDeploymentAsset(asset: ProjectAsset | null | undefined): asset is ProjectAsset {
  return !!asset && asset.type === "deploymentConfig" && asset.metadata?.source === "deploy" && Array.isArray(asset.metadata?.releases);
}

export function describeDeployment(asset: ProjectAsset): Deployment | null {
  if (!isDeploymentAsset(asset)) return null;
  const m = asset.metadata;
  return {
    asset,
    name: typeof m.name === "string" ? m.name : asset.name,
    modelAssetId: String(m.modelAssetId ?? ""),
    modelName: typeof m.modelName === "string" ? m.modelName : "",
    corrections: (m.corrections as SignatureCorrections | undefined) ?? {},
    releases: [...(m.releases as ReleaseRecord[])].sort((a, b) => b.builtAt - a.builtAt),
  };
}

/** A project's deployments, most recently changed first. */
export function listDeployments(projectId: string): Deployment[] {
  return getProjectAssets(projectId)
    .map(describeDeployment)
    .filter((d): d is Deployment => d !== null)
    .sort((a, b) => b.asset.updatedAt - a.asset.updatedAt);
}

export function getDeployment(projectId: string, deploymentId: string): Deployment | null {
  const asset = getAsset(deploymentId, projectId);
  return asset ? describeDeployment(asset) : null;
}

export function findDeploymentForModel(projectId: string, modelAssetId: string): Deployment | null {
  return listDeployments(projectId).find((d) => d.modelAssetId === modelAssetId) ?? null;
}

/** The deployment of a model, made if it has none. A model has one deployment, with as many releases as it has been built. */
export function ensureDeployment(projectId: string, input: { modelAssetId: string; modelName: string; name?: string }): Deployment | null {
  const existing = findDeploymentForModel(projectId, input.modelAssetId);
  if (existing) return existing;
  const name = input.name?.trim() || input.modelName;
  const asset = upsertAsset(
    {
      type: "deploymentConfig",
      name,
      status: "draft",
      module: "deployment",
      inputs: getAsset(input.modelAssetId, projectId) ? [input.modelAssetId] : [],
      metadata: { source: "deploy", name, modelAssetId: input.modelAssetId, modelName: input.modelName, corrections: {}, releases: [] },
    },
    projectId,
  );
  return asset ? describeDeployment(asset) : null;
}

/** Keeps what a person edited about the signature. */
export function saveCorrections(projectId: string, deploymentId: string, corrections: SignatureCorrections): boolean {
  const asset = getAsset(deploymentId, projectId);
  if (!isDeploymentAsset(asset)) return false;
  return !!upsertAsset({ ...asset, metadata: { corrections } }, projectId);
}

function writeReleases(projectId: string, asset: ProjectAsset, releases: ReleaseRecord[], status?: ProjectAsset["status"]): void {
  upsertAsset({ ...asset, ...(status ? { status } : {}), metadata: { releases } }, projectId);
}

/**
 * Stores a built bundle as a release of a deployment. A bundle that is already a release (same hash) is not stored again: the
 * release that exists is returned. Returns null when the deployment is gone.
 */
export async function saveRelease(
  projectId: string,
  deploymentId: string,
  bundle: BuiltBundle,
  checks: CheckReport,
  options: { modelHash?: string | null; destination?: ReleaseDestination; url?: string } = {},
): Promise<ReleaseRecord | null> {
  const asset = getAsset(deploymentId, projectId);
  if (!isDeploymentAsset(asset)) return null;
  const releases = [...(asset.metadata.releases as ReleaseRecord[])];
  const destination = options.destination ?? "build";
  const existing = releases.find((r) => r.bundleHash === bundle.hash && r.destination === destination);
  if (existing) return existing;

  // Each file takes one reference. If storing one fails (a full disk), the references already taken are given back.
  const files: ReleaseFileEntry[] = [];
  try {
    for (const file of bundle.files) {
      const stored = await putBlob(projectId, new Blob([file.bytes as BlobPart], { type: file.contentType }));
      files.push({ path: file.path, hash: stored.hash, size: stored.size, contentType: file.contentType });
    }
  } catch (error) {
    for (const entry of files) await releaseBlob(projectId, entry.hash).catch(() => {});
    throw error;
  }

  const release: ReleaseRecord = {
    id: `rel_${bundle.hash.slice("sha256-".length, "sha256-".length + 10)}_${destination}`,
    bundleHash: bundle.hash,
    runtimeVersion: bundle.manifest.runtime.version,
    modelHash: options.modelHash ?? null,
    builtAt: Date.now(),
    destination,
    ...(options.url ? { url: options.url } : {}),
    checks: { ok: checks.ok, summary: checks.summary },
    files,
    totalBytes: files.reduce((sum, f) => sum + f.size, 0),
  };
  writeReleases(projectId, asset, [release, ...releases], checks.ok ? "ready" : "draft");
  return release;
}

/** A release's files, read back from browser storage. Null when any file has gone missing. */
export async function readReleaseFiles(projectId: string, release: ReleaseRecord): Promise<BundleFile[] | null> {
  const files: BundleFile[] = [];
  for (const entry of release.files) {
    const blob = await getBlobByHash(projectId, entry.hash);
    if (!blob) return null;
    files.push({ path: entry.path, bytes: new Uint8Array(await blob.arrayBuffer()), contentType: entry.contentType });
  }
  return files;
}

/** Drops a release and gives back the reference it held on each of its files. The files go when nothing else needs them. */
export async function dropRelease(projectId: string, deploymentId: string, releaseId: string): Promise<boolean> {
  const asset = getAsset(deploymentId, projectId);
  if (!isDeploymentAsset(asset)) return false;
  const releases = asset.metadata.releases as ReleaseRecord[];
  const release = releases.find((r) => r.id === releaseId);
  if (!release) return false;
  writeReleases(projectId, asset, releases.filter((r) => r.id !== releaseId));
  for (const entry of release.files) await releaseBlob(projectId, entry.hash).catch(() => {});
  return true;
}

/** How many releases of each kind a deployment keeps. The numbers are defaults; a deployment can change them. */
export interface TrimPolicy {
  /** Published releases kept per destination: the current one and the one before it, so a rollback is always possible. */
  publishedPerDestination: number;
  /** Unpublished builds kept: the latest. */
  unpublishedBuilds: number;
}
export const DEFAULT_TRIM_POLICY: TrimPolicy = { publishedPerDestination: 2, unpublishedBuilds: 1 };

/** Which releases a policy would drop (never one it needs to keep). Newest are kept first. Pure. */
export function releasesToTrim(releases: ReleaseRecord[], policy: TrimPolicy = DEFAULT_TRIM_POLICY): ReleaseRecord[] {
  const newestFirst = [...releases].sort((a, b) => b.builtAt - a.builtAt);
  const seen = new Map<string, number>();
  const drop: ReleaseRecord[] = [];
  for (const release of newestFirst) {
    const kept = seen.get(release.destination) ?? 0;
    const allowed = release.destination === "build" ? policy.unpublishedBuilds : policy.publishedPerDestination;
    if (kept >= allowed) drop.push(release);
    else seen.set(release.destination, kept + 1);
  }
  return drop;
}

/** Drops the releases a policy says are no longer needed. Returns what it dropped. */
export async function trimReleases(projectId: string, deploymentId: string, policy: TrimPolicy = DEFAULT_TRIM_POLICY): Promise<ReleaseRecord[]> {
  const deployment = getDeployment(projectId, deploymentId);
  if (!deployment) return [];
  const dropped = releasesToTrim(deployment.releases, policy);
  for (const release of dropped) await dropRelease(projectId, deploymentId, release.id);
  return dropped;
}

/** Removes a deployment and every release it held. */
export async function removeDeployment(projectId: string, deploymentId: string): Promise<boolean> {
  const deployment = getDeployment(projectId, deploymentId);
  if (!deployment) return false;
  for (const release of deployment.releases) await dropRelease(projectId, deploymentId, release.id);
  return removeAsset(deploymentId, projectId);
}
