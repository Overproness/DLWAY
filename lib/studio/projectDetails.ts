import { getDiskHandle, type PermissionedDirectoryHandle, type FileSystemPermissionState } from "@/lib/idb/diskHandles";
import { peekProject, loadSavedProjects } from "@/lib/project-store";
import { getWorkspace } from "@/lib/workspace-store";
import { probeDirectory, type PathState } from "./folderWatch";
import type { FileItem } from "@/components/studio/explorer/files";

export interface ProjectDetails {
  id: string;
  name: string;
  createdAt: number | null;
  updatedAt: number | null;
  schemaVersion: number | null;
  files: number;
  datasets: number;
  models: number;
  editorTextBytes: number;
  unsavedFiles: number | null;
  folder: {
    handle: FileSystemDirectoryHandle;
    name: string;
    permission: FileSystemPermissionState | "unknown";
    presence: PathState;
    editorConnected: boolean;
    manifest: "present" | "missing" | "unknown";
    manifestModifiedAt: number | null;
  } | null;
  folderMissing: boolean;
}

function countFiles(items: FileItem[]): number {
  return items.reduce((count, item) => count + (item.type === "file" ? 1 : countFiles(item.children ?? [])), 0);
}

/** Read saved metadata and permission state only. Opening details must never prompt or write. */
export async function readProjectDetails(projectId: string): Promise<ProjectDetails> {
  const project = peekProject(projectId);
  const session = loadSavedProjects().find(item => item.id === projectId);
  const workspace = getWorkspace();
  const active = workspace.projectOpened && workspace.projectId === projectId;
  const assets = Object.values(project?.assets ?? {}).filter(asset => asset.status !== "archived");
  const contents = active ? workspace.files : session?.fileContents ?? {};
  const handle = await getDiskHandle(projectId) as PermissionedDirectoryHandle | null;
  let folder: ProjectDetails["folder"] = null;
  if (handle) {
    const permission = await handle.queryPermission?.({ mode: "readwrite" }).catch(() => "unknown" as const) ?? "unknown";
    const presence = session?.folderMissing ? "missing" : await probeDirectory(handle);
    let manifest: "present" | "missing" | "unknown" = "unknown";
    let manifestModifiedAt: number | null = null;
    if (presence === "present") {
      try {
        const metadata = await handle.getDirectoryHandle(".dlway");
        const file = await (await metadata.getFileHandle("project.json")).getFile();
        manifest = "present";
        manifestModifiedAt = file.lastModified;
      } catch (error) {
        if (error instanceof DOMException && error.name === "NotFoundError") manifest = "missing";
      }
    }
    folder = { handle, name: handle.name, permission, presence, editorConnected: active && workspace.hasDiskAccess && presence === "present", manifest, manifestModifiedAt };
  }
  return {
    id: projectId,
    name: project?.name ?? session?.projectName ?? (active ? workspace.projectName : "Project"),
    createdAt: project?.createdAt ?? null,
    updatedAt: Math.max(project?.updatedAt ?? 0, session?.updatedAt ?? 0) || null,
    schemaVersion: project?.schemaVersion ?? null,
    files: session?.fileTree ? countFiles(session.fileTree) : Object.keys(contents).length,
    datasets: assets.filter(asset => ["dataSource", "dataset", "predictionDataset"].includes(asset.type)).length,
    models: assets.filter(asset => ["modelGraph", "modelArtifact"].includes(asset.type)).length,
    editorTextBytes: Object.values(contents).reduce((bytes, text) => bytes + new TextEncoder().encode(text).byteLength, 0),
    unsavedFiles: active ? [...new Set([...Object.keys(workspace.files), ...Object.keys(workspace.originals)])].filter(path => workspace.files[path] !== workspace.originals[path]).length : null,
    folder,
    folderMissing: !!session?.folderMissing || folder?.presence === "missing",
  };
}

/** The picker is only a way to inspect the location. Its selection never replaces the project. */
export async function viewProjectFolderLocation(handle: FileSystemDirectoryHandle): Promise<void> {
  const picker = (window as Window & {
    showDirectoryPicker?: (options: { startIn: FileSystemDirectoryHandle; mode: "read"; id: string }) => Promise<FileSystemDirectoryHandle>;
  }).showDirectoryPicker;
  if (!picker) throw new Error("This browser cannot show a folder picker. Use the saved folder name to find it in your file manager.");
  try {
    await picker.call(window, { startIn: handle, mode: "read", id: "dlway-project-location" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    throw error;
  }
}
