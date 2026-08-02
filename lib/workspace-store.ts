// Shared workspace state — a tiny module-level pub/sub store.
//
// CodeEditorView owns the canonical file state (Monaco models, tabs, the
// File System Access handles). It mirrors that state into this store so other
// studio modules (Source Control, command palette quick-open, Deployment,
// Account usage stats) can read and subscribe without lifting 2,500 lines of
// editor state into Studio.tsx.
//
// Mutations flow the other way through custom window events handled by the
// editor, so there is exactly one writer for file content:
//   studio:applyFileChanges  detail: { files: Record<string,string>, deletions?: string[] }

export interface WorkspaceSnapshot {
  projectName: string;
  projectOpened: boolean;
  /** path -> current content (editor buffer) */
  files: Record<string, string>;
  /** path -> last-saved content (disk / template state) */
  originals: Record<string, string>;
  /** true when the project is backed by a real directory handle (writable) */
  hasDiskAccess: boolean;
}

type Listener = (snap: WorkspaceSnapshot) => void;

let snapshot: WorkspaceSnapshot = {
  projectName: "my-project",
  projectOpened: false,
  files: {},
  originals: {},
  hasDiskAccess: false,
};

const listeners = new Set<Listener>();

export function getWorkspace(): WorkspaceSnapshot {
  return snapshot;
}

export function publishWorkspace(next: Partial<WorkspaceSnapshot>) {
  snapshot = { ...snapshot, ...next };
  listeners.forEach(l => l(snapshot));
}

export function subscribeWorkspace(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Ask the editor (single writer) to apply file changes to its state + disk. */
export function applyFileChanges(files: Record<string, string>, deletions: string[] = []) {
  window.dispatchEvent(new CustomEvent("studio:applyFileChanges", { detail: { files, deletions } }));
}

/** Ask the editor to open a file in a tab. */
export function openWorkspaceFile(path: string) {
  window.dispatchEvent(new CustomEvent("studio:openFile", { detail: { path } }));
}

// ── Monaco instance sharing (for the extension system) ──────────────────────
// The monaco namespace is captured in the editor's onMount and exposed here so
// extensions (themes, formatters, tokenizers) can register against it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let monacoInstance: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const monacoListeners = new Set<(m: any) => void>();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function setMonacoInstance(m: any) {
  monacoInstance = m;
  monacoListeners.forEach(l => l(m));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getMonacoInstance(): any {
  return monacoInstance;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function onMonacoReady(fn: (m: any) => void): () => void {
  if (monacoInstance) fn(monacoInstance);
  monacoListeners.add(fn);
  return () => monacoListeners.delete(fn);
}

// ── Saved-model registry sharing (Deployment gating, BuilderCanvas resume) ──
// CodeEditor is the sole owner of the real FileSystemDirectoryHandle
// (rootDirHandleRef) needed to read <project>/models and <project>/checkpoints
// off disk. Other modules can't read the filesystem directly, so this mirrors
// applyFileChanges' request/response shape: a module asks via a window event,
// CodeEditor answers by listing the disk and publishing the result here.
import type { ModelRegistryEntry } from "./ml/modelRegistry";

let savedModelsSnapshot: ModelRegistryEntry[] = [];
const savedModelsListeners = new Set<(models: ModelRegistryEntry[]) => void>();

export function getSavedModels(): ModelRegistryEntry[] {
  return savedModelsSnapshot;
}

export function publishSavedModels(models: ModelRegistryEntry[]) {
  savedModelsSnapshot = models;
  savedModelsListeners.forEach((l) => l(savedModelsSnapshot));
}

export function subscribeSavedModels(
  fn: (models: ModelRegistryEntry[]) => void,
): () => void {
  savedModelsListeners.add(fn);
  return () => savedModelsListeners.delete(fn);
}

/** Ask the editor (sole disk-access owner) to rescan the project's models/checkpoints on disk. */
export function requestSavedModels() {
  window.dispatchEvent(new CustomEvent("studio:requestSavedModels"));
}

// ── Full model artifact fetch (Deployment needs the actual weights to run it) ──
// listSavedModels/ModelRegistryEntry intentionally omit weight data (cheap to
// list many models). Loading one for real inference needs the full artifact,
// fetched on demand through the same request/response shape.
import type { ModelArtifactFile } from "./ml/modelArtifact";

export interface ModelArtifactSnapshot {
  path: string;
  file: ModelArtifactFile | null;
}

let modelArtifactSnapshot: ModelArtifactSnapshot | null = null;
const modelArtifactListeners = new Set<(snap: ModelArtifactSnapshot | null) => void>();

export function getModelArtifact(): ModelArtifactSnapshot | null {
  return modelArtifactSnapshot;
}

export function publishModelArtifact(path: string, file: ModelArtifactFile | null) {
  modelArtifactSnapshot = { path, file };
  modelArtifactListeners.forEach((l) => l(modelArtifactSnapshot));
}

export function subscribeModelArtifact(
  fn: (snap: ModelArtifactSnapshot | null) => void,
): () => void {
  modelArtifactListeners.add(fn);
  return () => modelArtifactListeners.delete(fn);
}

/** Ask the editor to read a specific model artifact (by project-relative path) off disk. */
export function requestModelArtifact(path: string) {
  window.dispatchEvent(new CustomEvent("studio:requestModelArtifact", { detail: { path } }));
}

// ── Disk handles for a second, independent TF.js run (Fine-Tune view) ──────
// Fine-Tune owns its own useTFJS() worker instance (so it can wire its own
// onMetrics callback into a live chart independent of whichever tab is
// active) but — like every other module — has no access to the real
// FileSystemDirectoryHandle, which only CodeEditor holds. Request/response
// via a same-realm CustomEvent works here (unlike a cross-worker postMessage,
// a CustomEvent's `detail` is just a plain object reference, so the real
// handle object passes through untouched) and mirrors requestModelArtifact's
// shape above.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface WorkspaceDiskHandles { modelsDirHandle: any; checkpointsDirHandle: any }

let diskHandlesSnapshot: WorkspaceDiskHandles | null = null;
const diskHandlesListeners = new Set<(handles: WorkspaceDiskHandles | null) => void>();

export function publishDiskHandles(handles: WorkspaceDiskHandles | null) {
  diskHandlesSnapshot = handles;
  diskHandlesListeners.forEach((l) => l(diskHandlesSnapshot));
}

export function subscribeDiskHandles(
  fn: (handles: WorkspaceDiskHandles | null) => void,
): () => void {
  diskHandlesListeners.add(fn);
  return () => diskHandlesListeners.delete(fn);
}

/** Ask the editor (sole disk-access owner) for the project's models/checkpoints directory handles. */
export function requestDiskHandles() {
  window.dispatchEvent(new CustomEvent("studio:requestDiskHandles"));
}
