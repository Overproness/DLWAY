// Project persistence and asset registry for DLWAY Studio.
//
// Editor sessions remain intentionally separate: CodeEditor owns live file
// buffers and this module owns the durable, serializable project manifest used
// by every Studio surface. The manifest is stored in browser storage for now
// and is mirrored to .dlway/project.json by CodeEditor for disk-backed folders.

import type { FileItem } from "@/components/studio/CodeEditor";
import { deleteBlob, listBlobs } from "@/lib/dataHub/storage";

export interface SavedSession {
  id?: string;
  projectName: string;
  fileTree: FileItem[];
  fileContents: Record<string, string>;
  openTabs: string[];
  activeFile: string;
  expandedFolders: string[];
  updatedAt?: number;
  sourceKey?: string;
}

export interface RecentProject {
  key: string;
  name: string;
  timestamp: number;
  projectId?: string;
}

export type ProjectAssetType =
  | "sourceFile"
  | "dataSource"
  | "dataset"
  | "prepFlow"
  | "semanticModel"
  | "visualReport"
  | "visualPage"
  | "visualTile"
  | "modelGraph"
  | "generatedCode"
  | "trainingRun"
  | "modelArtifact"
  | "evaluationRun"
  | "predictionDataset"
  | "deploymentConfig";

export type ProjectAssetModule =
  | "explorer"
  | "dataHub"
  | "prepFlow"
  | "visuals"
  | "modelBuilder"
  | "code"
  | "deployment"
  | "git"
  | "fineTune";

export type ProjectAssetStatus =
  | "draft"
  | "ready"
  | "running"
  | "failed"
  | "stale"
  | "archived";

export interface ProjectAsset {
  id: string;
  type: ProjectAssetType;
  name: string;
  createdAt: number;
  updatedAt: number;
  version: number;
  status: ProjectAssetStatus;
  module: ProjectAssetModule;
  /** Assets that this asset was derived from. */
  inputs: string[];
  /** Assets derived from this asset. Maintained together with inputs. */
  outputs: string[];
  metadata: Record<string, unknown>;
}

export type ActiveAssetKind =
  | "datasetId"
  | "prepFlowId"
  | "semanticModelId"
  | "visualReportId"
  | "modelGraphId"
  | "trainingRunId"
  | "modelArtifactId"
  | "evaluationRunId"
  | "deploymentId";

export interface ProjectActivity {
  id: string;
  at: number;
  action: string;
  message: string;
  assetId?: string;
}

export interface StudioProject {
  id: string;
  name: string;
  schemaVersion: number;
  createdAt: number;
  updatedAt: number;
  assets: Record<string, ProjectAsset>;
  active: Partial<Record<ActiveAssetKind, string>>;
  layout: Record<string, unknown>;
  settings: Record<string, unknown>;
  git: Record<string, unknown>;
  activity: ProjectActivity[];
}

export type ProjectAssetDraft = Omit<
  ProjectAsset,
  "id" | "createdAt" | "updatedAt" | "version" | "inputs" | "outputs"
> & {
  id?: string;
  createdAt?: number;
  updatedAt?: number;
  version?: number;
  inputs?: string[];
  outputs?: string[];
};

const PROJECTS_KEY = "studio:projects";
const ACTIVE_PROJECT_KEY = "studio:activeProjectId";
const RECENTS_KEY = "studio:recentProjects";
const SESSION_KEY = "studio:lastSession";
const MANIFEST_KEY_PREFIX = "studio:projectManifest:";
const SCHEMA_VERSION = 1;
const MAX_MANIFEST_BYTES = 4.5 * 1024 * 1024;
const MAX_ACTIVITY = 100;

const canUseStorage = () => typeof window !== "undefined";
const manifestKey = (projectId: string) => `${MANIFEST_KEY_PREFIX}${projectId}`;

// ─── In-memory read cache for the saved-projects list ──────────────────────
// Every debounced autosave (CodeEditor's persistSession -> upsertProject)
// used to re-parse the ENTIRE saved-projects list — including every
// project's full fileContents, easily several MB combined — just to filter
// one entry out and prepend the updated one, all on the main thread while
// the user is typing. Caching the parsed list turns repeat reads within a
// tab into an O(1) lookup. saveProjectList keeps the cache in sync with
// this tab's own writes; a `storage` event (which only fires for changes
// made by a *different* tab/window — same-tab writes never trigger it)
// invalidates it so another tab's changes aren't missed.
let projectsListCache: SavedSession[] | null = null;
if (canUseStorage()) {
  window.addEventListener("storage", (event) => {
    if (event.key === PROJECTS_KEY || event.key === null) projectsListCache = null;
  });
}

function notifyProjectsChanged() {
  if (canUseStorage()) {
    window.dispatchEvent(new CustomEvent("studio:projectsChanged"));
  }
}

function notifyProjectChanged(project: StudioProject) {
  if (canUseStorage()) {
    window.dispatchEvent(
      new CustomEvent("studio:projectChanged", { detail: { project } }),
    );
    // CodeEditor is the only component that owns a File System Access handle.
    // It listens for this event and mirrors the canonical manifest to disk.
    window.dispatchEvent(
      new CustomEvent("studio:writeProjectManifest", { detail: { project } }),
    );
  }
  notifyProjectsChanged();
}

function unique(ids: string[]) {
  return Array.from(new Set(ids.filter(Boolean)));
}

function createEmptyProject(id: string, name: string): StudioProject {
  const now = Date.now();
  return {
    id,
    name: name || "Untitled project",
    schemaVersion: SCHEMA_VERSION,
    createdAt: now,
    updatedAt: now,
    assets: {},
    active: {},
    layout: {},
    settings: {},
    git: {},
    activity: [],
  };
}

function normalizeAsset(raw: Partial<ProjectAsset>): ProjectAsset | null {
  if (!raw.id || !raw.type || !raw.name) return null;
  const now = Date.now();
  return {
    id: raw.id,
    type: raw.type,
    name: raw.name,
    createdAt: raw.createdAt || now,
    updatedAt: raw.updatedAt || now,
    version: raw.version || 1,
    status: raw.status || "draft",
    module: raw.module || "explorer",
    inputs: unique(raw.inputs || []),
    outputs: unique(raw.outputs || []),
    metadata:
      raw.metadata && typeof raw.metadata === "object" ? raw.metadata : {},
  };
}

function normalizeProject(
  raw: Partial<StudioProject>,
  fallbackId: string,
  fallbackName: string,
): StudioProject {
  const base = createEmptyProject(raw.id || fallbackId, raw.name || fallbackName);
  const assets: Record<string, ProjectAsset> = {};
  Object.values(raw.assets || {}).forEach((asset) => {
    const normalized = normalizeAsset(asset);
    if (normalized) assets[normalized.id] = normalized;
  });

  // Older manifests may only have `inputs`. Rebuild the reverse edges to make
  // stale propagation and the lineage viewer deterministic.
  Object.values(assets).forEach((asset) => {
    asset.outputs = asset.outputs.filter((outputId) => !!assets[outputId]);
    asset.inputs = asset.inputs.filter((inputId) => !!assets[inputId]);
  });
  Object.values(assets).forEach((asset) => {
    asset.inputs.forEach((inputId) => {
      const input = assets[inputId];
      if (input) input.outputs = unique([...input.outputs, asset.id]);
    });
  });

  return {
    ...base,
    ...raw,
    id: raw.id || fallbackId,
    name: raw.name || fallbackName || base.name,
    schemaVersion: SCHEMA_VERSION,
    assets,
    active: raw.active || {},
    layout: raw.layout || {},
    settings: raw.settings || {},
    git: raw.git || {},
    activity: Array.isArray(raw.activity)
      ? raw.activity.slice(0, MAX_ACTIVITY)
      : [],
  };
}

function readManifest(projectId: string): StudioProject | null {
  if (!canUseStorage() || !projectId) return null;
  try {
    const raw = localStorage.getItem(manifestKey(projectId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StudioProject>;
    return normalizeProject(parsed, projectId, parsed.name || "Untitled project");
  } catch {
    return null;
  }
}

function writeManifest(project: StudioProject, notify = true): StudioProject {
  const next = normalizeProject(
    { ...project, updatedAt: Date.now() },
    project.id,
    project.name,
  );
  if (canUseStorage()) {
    try {
      const serialized = JSON.stringify(next);
      // Fast approximate byte-size check instead of constructing a real
      // Blob just to measure one — JS strings are UTF-16 internally, so
      // `.length * 2` is a cheap (no encoding pass) upper bound that's
      // exact for ASCII content (the overwhelming majority of a project
      // manifest: ids, names, timestamps) and still safely conservative
      // for the rest. This is a soft pre-check, not the sole guard — the
      // try/catch around setItem below still catches an actual quota error.
      if (serialized.length * 2 <= MAX_MANIFEST_BYTES) {
        localStorage.setItem(manifestKey(next.id), serialized);
      } else {
        console.warn(
          `Project manifest for ${next.id} is too large to store in localStorage.`,
        );
        window.dispatchEvent(
          new CustomEvent("studio:manifestWriteFailed", {
            detail: { projectId: next.id },
          }),
        );
      }
    } catch (err) {
      console.warn(`Project manifest write failed for ${next.id}:`, err);
      window.dispatchEvent(
        new CustomEvent("studio:manifestWriteFailed", {
          detail: { projectId: next.id },
        }),
      );
    }
  }
  if (notify) notifyProjectChanged(next);
  return next;
}

function sessionName(projectId: string): string {
  return (
    loadSavedProjects().find((project) => project.id === projectId)
      ?.projectName || "Untitled project"
  );
}

function appendActivity(
  project: StudioProject,
  action: string,
  message: string,
  assetId?: string,
) {
  project.activity = [
    {
      id: `activity_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      at: Date.now(),
      action,
      message,
      assetId,
    },
    ...project.activity,
  ].slice(0, MAX_ACTIVITY);
}

function mutateProject(
  projectId: string | null | undefined,
  mutate: (project: StudioProject) => void,
) {
  const id = projectId || getActiveProjectId();
  if (!id) return null;
  // Read-only lookup on purpose: a stale/deleted active project id must not
  // resurrect a phantom manifest just because something tried to write to it.
  const project = readManifest(id);
  if (!project) return null;
  mutate(project);
  return writeManifest(project);
}

export function createProjectId(name: string): string {
  const slug =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "project";
  const suffix =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : String(Date.now()).slice(-8);
  return `${slug}-${suffix}`;
}

export function createAssetId(type: ProjectAssetType): string {
  const prefix = type.replace(/[A-Z]/g, (match) => `-${match.toLowerCase()}`);
  const suffix =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return `${prefix}-${suffix}`;
}

export function getActiveProjectId(): string | null {
  if (!canUseStorage()) return null;
  try {
    return localStorage.getItem(ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function setActiveProjectId(id: string | null) {
  if (!canUseStorage()) return;
  try {
    if (id) {
      localStorage.setItem(ACTIVE_PROJECT_KEY, id);
      ensureProject(id, sessionName(id));
    } else {
      localStorage.removeItem(ACTIVE_PROJECT_KEY);
    }
  } catch {
    /* ignore */
  }
  notifyProjectsChanged();
}

/** Ensures a project manifest exists without replacing its existing assets. */
export function ensureProject(projectId: string, name: string): StudioProject {
  const current = readManifest(projectId);
  if (current) {
    if (name && current.name !== name) {
      return writeManifest({ ...current, name }, false);
    }
    return current;
  }
  return writeManifest(createEmptyProject(projectId, name), false);
}

/** Loads (and migrates/creates) a manifest for a saved project. */
export function loadProject(projectId: string): StudioProject | null {
  if (!projectId) return null;
  return readManifest(projectId) || ensureProject(projectId, sessionName(projectId));
}

/**
 * Reads the currently active project *without* creating one. Intentionally
 * does not fall back to `loadProject`'s get-or-create behavior: the Studio
 * shell's project-gating (see UNGATED_VIEWS in app/studio/page.tsx) relies on
 * this returning null when the active project id points at a manifest that
 * no longer exists (deleted project, corrupted/cleared storage, or a
 * disk-backed project whose folder was never actually opened this session) —
 * otherwise every gated view would silently unlock against a fabricated,
 * empty, unsaved project.
 */
export function getActiveProject(): StudioProject | null {
  const id = getActiveProjectId();
  return id ? readManifest(id) : null;
}

export function saveProject(project: StudioProject): StudioProject {
  return writeManifest(project);
}

export function subscribeProject(
  listener: (project: StudioProject | null) => void,
) {
  if (!canUseStorage()) return () => undefined;
  const handler = (event: Event) => {
    const changed = (
      event as CustomEvent<{ project?: StudioProject }>
    ).detail?.project;
    const activeId = getActiveProjectId();
    if (changed && changed.id === activeId) {
      listener(changed);
      return;
    }
    listener(getActiveProject());
  };
  window.addEventListener("studio:projectChanged", handler);
  window.addEventListener("studio:projectsChanged", handler);
  return () => {
    window.removeEventListener("studio:projectChanged", handler);
    window.removeEventListener("studio:projectsChanged", handler);
  };
}

export function getAsset(
  assetId: string,
  projectId?: string,
): ProjectAsset | null {
  return (
    (projectId ? readManifest(projectId) : getActiveProject())?.assets[assetId] ||
    null
  );
}

export function getAssetsByType(
  type: ProjectAssetType,
  projectId?: string,
): ProjectAsset[] {
  const project = projectId ? readManifest(projectId) : getActiveProject();
  return Object.values(project?.assets || {})
    .filter((asset) => asset.type === type)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getProjectAssets(projectId?: string): ProjectAsset[] {
  const project = projectId ? readManifest(projectId) : getActiveProject();
  return Object.values(project?.assets || {}).sort(
    (a, b) => b.updatedAt - a.updatedAt,
  );
}

export function upsertAsset(
  draft: ProjectAssetDraft | ProjectAsset,
  projectId?: string,
): ProjectAsset | null {
  let result: ProjectAsset | null = null;
  mutateProject(projectId, (project) => {
    const existing = draft.id ? project.assets[draft.id] : undefined;
    const now = Date.now();
    const asset: ProjectAsset = {
      id: draft.id || createAssetId(draft.type),
      type: draft.type,
      name: draft.name,
      createdAt: existing?.createdAt || draft.createdAt || now,
      updatedAt: now,
      version: existing ? existing.version + 1 : draft.version || 1,
      status: draft.status || existing?.status || "draft",
      module: draft.module || existing?.module || "explorer",
      inputs: unique(draft.inputs || existing?.inputs || []),
      outputs: unique(draft.outputs || existing?.outputs || []),
      metadata: { ...(existing?.metadata || {}), ...(draft.metadata || {}) },
    };
    project.assets[asset.id] = asset;
    // Keep bidirectional lineage valid when a caller provides inputs directly.
    asset.inputs.forEach((inputId) => {
      if (project.assets[inputId]) {
        project.assets[inputId].outputs = unique([
          ...project.assets[inputId].outputs,
          asset.id,
        ]);
      }
    });
    appendActivity(
      project,
      existing ? "asset.updated" : "asset.created",
      `${existing ? "Updated" : "Added"} ${asset.type} “${asset.name}”`,
      asset.id,
    );
    result = asset;
  });
  return result;
}

export function removeAsset(assetId: string, projectId?: string): boolean {
  let removed = false;
  mutateProject(projectId, (project) => {
    const asset = project.assets[assetId];
    if (!asset) return;
    Object.values(project.assets).forEach((candidate) => {
      candidate.inputs = candidate.inputs.filter((id) => id !== assetId);
      candidate.outputs = candidate.outputs.filter((id) => id !== assetId);
    });
    Object.entries(project.active).forEach(([kind, id]) => {
      if (id === assetId) delete project.active[kind as ActiveAssetKind];
    });
    delete project.assets[assetId];
    appendActivity(
      project,
      "asset.removed",
      `Removed ${asset.type} “${asset.name}”`,
      assetId,
    );
    removed = true;
  });
  return removed;
}

export function archiveAsset(
  assetId: string,
  projectId?: string,
): ProjectAsset | null {
  const asset = getAsset(assetId, projectId);
  if (!asset) return null;
  return upsertAsset({ ...asset, status: "archived" }, projectId);
}

export function setActiveAsset(
  kind: ActiveAssetKind,
  assetId: string | null,
  projectId?: string,
) {
  mutateProject(projectId, (project) => {
    if (assetId && project.assets[assetId]) project.active[kind] = assetId;
    else delete project.active[kind];
  });
}

export function recordLineage(
  inputIds: string[],
  outputId: string,
  projectId?: string,
) {
  mutateProject(projectId, (project) => {
    const output = project.assets[outputId];
    if (!output) return;
    const validInputs = unique(
      inputIds.filter((id) => !!project.assets[id] && id !== outputId),
    );
    output.inputs = unique([...output.inputs, ...validInputs]);
    validInputs.forEach((inputId) => {
      project.assets[inputId].outputs = unique([
        ...project.assets[inputId].outputs,
        outputId,
      ]);
    });
    appendActivity(
      project,
      "lineage.recorded",
      `Linked ${validInputs.length} input${validInputs.length === 1 ? "" : "s"} to “${output.name}”`,
      outputId,
    );
  });
}

/** Marks every downstream, non-archived asset stale and returns their IDs. */
export function markDependentsStale(
  assetId: string,
  projectId?: string,
): string[] {
  const stale: string[] = [];
  mutateProject(projectId, (project) => {
    const visited = new Set<string>();
    const visit = (id: string) => {
      const asset = project.assets[id];
      if (!asset) return;
      asset.outputs.forEach((outputId) => {
        if (visited.has(outputId)) return;
        visited.add(outputId);
        const dependent = project.assets[outputId];
        if (dependent && dependent.status !== "archived") {
          dependent.status = "stale";
          dependent.updatedAt = Date.now();
          stale.push(outputId);
        }
        visit(outputId);
      });
    };
    visit(assetId);
    if (stale.length) {
      appendActivity(
        project,
        "asset.stale",
        `Marked ${stale.length} dependent asset${stale.length === 1 ? "" : "s"} stale`,
        assetId,
      );
    }
  });
  return stale;
}

export function exportProjectManifest(projectId?: string): string | null {
  const project = projectId ? readManifest(projectId) : getActiveProject();
  return project ? JSON.stringify(project, null, 2) : null;
}

export function importProjectManifest(
  manifest: string | StudioProject,
): StudioProject | null {
  try {
    const parsed =
      typeof manifest === "string"
        ? (JSON.parse(manifest) as Partial<StudioProject>)
        : manifest;
    if (!parsed?.id) return null;
    const existing = readManifest(parsed.id);
    const project = normalizeProject(
      {
        ...existing,
        ...parsed,
        assets: { ...(existing?.assets || {}), ...(parsed.assets || {}) },
      },
      parsed.id,
      parsed.name || existing?.name || "Imported project",
    );
    appendActivity(project, "project.imported", "Imported project manifest");
    return writeManifest(project);
  } catch {
    return null;
  }
}

export function loadSavedProjects(): SavedSession[] {
  if (!canUseStorage()) return [];
  if (projectsListCache) return projectsListCache;
  try {
    const projects = JSON.parse(
      localStorage.getItem(PROJECTS_KEY) || "[]",
    ) as SavedSession[];
    projectsListCache = Array.isArray(projects)
      ? projects
          .filter((project) => project.id && project.fileContents)
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      : [];
    return projectsListCache;
  } catch {
    return [];
  }
}

export function saveProjectList(projects: SavedSession[]) {
  if (!canUseStorage()) return;
  const trimmed = projects.slice(0, 20);
  try {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(trimmed));
    // Keep the cache in sync with what we just wrote instead of waiting for
    // the next loadSavedProjects() to re-parse it back out of storage.
    projectsListCache = trimmed;
  } catch {
    /* quota */
  }
}

export function upsertProject(session: SavedSession) {
  const id = session.id || createProjectId(session.projectName);
  const projects = loadSavedProjects();
  const saved = { ...session, id, updatedAt: session.updatedAt || Date.now() };
  saveProjectList([saved, ...projects.filter((project) => project.id !== id)]);
  ensureProject(id, saved.projectName);
  notifyProjectsChanged();
}

// The metadata fields any asset can carry an OPFS blob key under — shared by deleteProject and
// sweepOrphanedBlobs so the two "what blobs does this project actually reference" scans can't
// silently drift apart and re-open the same leak from a different angle.
const DATASET_BLOB_METADATA_FIELDS = ["blobKey", "rowIndexKey", "inlineSpillKey"] as const;

function collectBlobKeys(project: StudioProject): Set<string> {
  const keys = new Set<string>();
  for (const asset of Object.values(project.assets)) {
    for (const field of DATASET_BLOB_METADATA_FIELDS) {
      const value = asset.metadata[field];
      if (typeof value === "string") keys.add(value);
    }
  }
  return keys;
}

/** Remove a saved project, its manifest, recents/active references, and every OPFS blob any of
 *  its assets ever wrote (`dataset-<id>`, materialize's `inline-spill-<id>`, query-backed row
 *  indexes, …). Without this, deleting a project only dropped its metadata — the underlying blobs
 *  DataHub/materialize.ts wrote via storeBlob() were never referenced again but stayed in OPFS
 *  forever, since nothing else in the app enumerates a project's assets to clean them up (compare
 *  DataHub.tsx's own removeFile, which does the equivalent for a single dataset). */
export async function deleteProject(id: string) {
  const project = readManifest(id);
  if (project) {
    await Promise.allSettled([...collectBlobKeys(project)].map((key) => deleteBlob(key)));
  }
  saveProjectList(loadSavedProjects().filter((p) => p.id !== id));
  if (canUseStorage()) {
    try {
      localStorage.removeItem(manifestKey(id));
      const recents: RecentProject[] = JSON.parse(
        localStorage.getItem(RECENTS_KEY) || "[]",
      );
      localStorage.setItem(
        RECENTS_KEY,
        JSON.stringify(recents.filter((recent) => recent.projectId !== id)),
      );
      const raw = localStorage.getItem(SESSION_KEY);
      if (raw && (JSON.parse(raw) as SavedSession).id === id) {
        localStorage.removeItem(SESSION_KEY);
      }
    } catch {
      /* ignore */
    }
  }
  if (getActiveProjectId() === id) setActiveProjectId(null);
  notifyProjectsChanged();
}

export interface OrphanedBlobsResult {
  deletedKeys: string[];
  freedBytes: number;
  failedKeys: string[];
}

/** Deletes every OPFS blob that isn't referenced by ANY saved project's assets — the actual
 *  guarantee behind "no leakages," independent of which bug produced the orphan. removeFile()
 *  (DataHub.tsx) and deleteProject() above both clean up prospectively at the moment of deletion,
 *  by construction they can only clean up blob keys the app itself still correctly remembers at
 *  that moment. A key that was ever silently dropped from a reconstructed asset's metadata (the
 *  exact class of bug this project has hit more than once — see DataSource.inlineSpillKey's
 *  history in app/studio/page.tsx's dataSourceFromAsset) leaks *permanently*, and no future,
 *  correctly-written deletion path can retroactively find a reference that was already lost. This
 *  sweep works from the other direction: read every blob that actually exists, read every blob
 *  key every saved project's assets actually reference (across ALL projects, not just the active
 *  one — OPFS is one shared "dlway-datasets" namespace, not scoped per project), and remove
 *  anything in the first set that isn't in the second. Deliberately does NOT attempt to also
 *  reconcile per-row `media_ref` blobs (manifest/image-audio-video datasets) — that would require
 *  reading every inline dataset's full row data just to sweep, which defeats the point; those are
 *  cleaned up correctly at delete time already (DataHub.tsx's removeFile) and aren't the leak class
 *  this exists for. */
export async function sweepOrphanedBlobs(): Promise<OrphanedBlobsResult> {
  const [blobs, referenced] = await Promise.all([
    listBlobs(),
    (async () => {
      const keys = new Set<string>();
      // Scans manifest keys directly rather than loadSavedProjects()'s PROJECTS_KEY index — a
      // project only ever gets a PROJECTS_KEY entry via upsertProject() (CodeEditor's session
      // save), but setActiveProjectId()/ensureProject() alone (e.g. CodeEditor's openFolder for
      // a disk-backed folder) creates a real manifest without ever touching PROJECTS_KEY. Trusting
      // that index here would have made this "safe" cleanup delete blobs a currently-open,
      // legitimately-referenced project was still using — caught by a test that opens a project
      // exactly that way and asserts its blob survives the sweep.
      if (canUseStorage()) {
        for (let i = 0; i < localStorage.length; i++) {
          const storageKey = localStorage.key(i);
          if (!storageKey || !storageKey.startsWith(MANIFEST_KEY_PREFIX)) continue;
          const project = readManifest(storageKey.slice(MANIFEST_KEY_PREFIX.length));
          if (!project) continue;
          for (const key of collectBlobKeys(project)) keys.add(key);
        }
      }
      return keys;
    })(),
  ]);

  const orphans = blobs.filter((b) => !referenced.has(b.key));
  const results = await Promise.allSettled(orphans.map((b) => deleteBlob(b.key)));

  const deletedKeys: string[] = [];
  const failedKeys: string[] = [];
  let freedBytes = 0;
  results.forEach((result, i) => {
    if (result.status === "fulfilled") {
      deletedKeys.push(orphans[i].key);
      freedBytes += orphans[i].size;
    } else {
      failedKeys.push(orphans[i].key);
    }
  });

  return { deletedKeys, freedBytes, failedKeys };
}

export function renameProject(id: string, name: string): SavedSession | null {
  const projects = loadSavedProjects();
  const target = projects.find((project) => project.id === id);
  if (!target) return null;
  const updated: SavedSession = {
    ...target,
    projectName: name,
    updatedAt: Date.now(),
  };
  saveProjectList([updated, ...projects.filter((project) => project.id !== id)]);
  const project = readManifest(id);
  if (project) writeManifest({ ...project, name });
  notifyProjectsChanged();
  return updated;
}

export function saveRecentProject(
  key: string,
  name: string,
  projectId?: string,
) {
  if (!canUseStorage()) return;
  try {
    const previous: RecentProject[] = JSON.parse(
      localStorage.getItem(RECENTS_KEY) || "[]",
    );
    const filtered = previous.filter((recent) =>
      projectId ? recent.projectId !== projectId : recent.key !== key,
    );
    localStorage.setItem(
      RECENTS_KEY,
      JSON.stringify(
        [{ key, name, projectId, timestamp: Date.now() }, ...filtered].slice(
          0,
          8,
        ),
      ),
    );
  } catch {
    /* ignore */
  }
}

export function loadRecentProjects(): RecentProject[] {
  if (!canUseStorage()) return [];
  try {
    return JSON.parse(localStorage.getItem(RECENTS_KEY) || "[]");
  } catch {
    return [];
  }
}

export function formatTimeAgo(ts: number): string {
  const seconds = Math.floor((Date.now() - ts) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}
