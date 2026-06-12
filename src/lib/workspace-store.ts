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
