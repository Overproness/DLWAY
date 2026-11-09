import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ handle: vi.fn(), project: vi.fn(), sessions: vi.fn(), workspace: vi.fn(), probe: vi.fn() }));
vi.mock("@/lib/idb/diskHandles", () => ({ getDiskHandle: mocks.handle }));
vi.mock("@/lib/project-store", () => ({ peekProject: mocks.project, loadSavedProjects: mocks.sessions }));
vi.mock("@/lib/workspace-store", () => ({ getWorkspace: mocks.workspace }));
vi.mock("@/lib/studio/folderWatch", () => ({ probeDirectory: mocks.probe }));
import { readProjectDetails, viewProjectFolderLocation } from "@/lib/studio/projectDetails";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.handle.mockResolvedValue(null);
  mocks.project.mockReturnValue({ id: "p", name: "Sensor lab", createdAt: 1000, updatedAt: 2000, schemaVersion: 1, assets: { a: { type: "dataSource", status: "ready" }, b: { type: "modelGraph", status: "ready" }, c: { type: "dataSource", status: "archived" } } });
  mocks.sessions.mockReturnValue([{ id: "p", updatedAt: 2500, fileTree: [{ type: "folder", children: [{ type: "file" }, { type: "file" }] }], fileContents: { "a.py": "hello" } }]);
  mocks.workspace.mockReturnValue({ projectId: "p", projectOpened: true, projectName: "Sensor lab", files: { "a.py": "hello!" }, originals: { "a.py": "hello" }, hasDiskAccess: false });
  mocks.probe.mockResolvedValue("present");
});
afterEach(() => vi.unstubAllGlobals());

function folder(permission: "granted" | "denied" | "prompt" = "granted") {
  const getFile = vi.fn().mockResolvedValue({ lastModified: 3000 });
  const getFileHandle = vi.fn().mockResolvedValue({ getFile });
  const getDirectoryHandle = vi.fn().mockResolvedValue({ getFileHandle });
  return { name: "sensor-lab", queryPermission: vi.fn().mockResolvedValue(permission), requestPermission: vi.fn(), getDirectoryHandle, getFileHandle, getFile };
}

it("reports browser-only storage and separates unsaved editor changes from saved metadata", async () => {
  const result = await readProjectDetails("p");
  expect(result).toMatchObject({ name: "Sensor lab", folder: null, files: 2, datasets: 1, models: 1, editorTextBytes: 6, unsavedFiles: 1, createdAt: 1000, updatedAt: 2500 });
  expect(mocks.probe).not.toHaveBeenCalled();
});

it("reads the saved folder and actual metadata write timestamp without creating anything", async () => {
  const handle = folder(); mocks.handle.mockResolvedValue(handle);
  mocks.workspace.mockReturnValue({ projectId: "p", projectOpened: true, hasDiskAccess: true, files: {}, originals: {} });
  const result = await readProjectDetails("p");
  expect(result.folder).toMatchObject({ name: "sensor-lab", permission: "granted", presence: "present", editorConnected: true, manifest: "present", manifestModifiedAt: 3000 });
  expect(handle.getDirectoryHandle).toHaveBeenCalledExactlyOnceWith(".dlway");
  expect(handle.getFileHandle).toHaveBeenCalledExactlyOnceWith("project.json");
  expect(handle.requestPermission).not.toHaveBeenCalled();
});

it("retains the folder name when permission is needed and never prompts", async () => {
  const handle = folder("prompt"); mocks.handle.mockResolvedValue(handle); mocks.probe.mockResolvedValue("unknown");
  const result = await readProjectDetails("p");
  expect(result.folderMissing).toBe(false);
  expect(result.folder).toMatchObject({ name: "sensor-lab", permission: "prompt", presence: "unknown", manifest: "unknown", editorConnected: false });
  expect(handle.getDirectoryHandle).not.toHaveBeenCalled();
  expect(handle.requestPermission).not.toHaveBeenCalled();
});

it("distinguishes a missing folder from unreadable metadata", async () => {
  const handle = folder(); mocks.handle.mockResolvedValue(handle); mocks.probe.mockResolvedValue("missing");
  expect(await readProjectDetails("p")).toMatchObject({ folderMissing: true, folder: { presence: "missing", manifest: "unknown" } });
  expect(handle.getDirectoryHandle).not.toHaveBeenCalled();
  mocks.probe.mockResolvedValue("present");
  handle.getDirectoryHandle.mockRejectedValue(new DOMException("Permission lost", "NotAllowedError"));
  expect(await readProjectDetails("p")).toMatchObject({ folderMissing: false, folder: { manifest: "unknown" } });
});

it("does not label another project’s editor contents as this project’s data", async () => {
  mocks.workspace.mockReturnValue({ projectId: "another", projectOpened: true, files: { "private.py": "different project" }, originals: {}, hasDiskAccess: true });
  expect(await readProjectDetails("p")).toMatchObject({ editorTextBytes: 5, unsavedFiles: null });
});

it("opens location from the stored handle and ignores a different folder selected in the picker", async () => {
  const handle = folder() as unknown as FileSystemDirectoryHandle;
  const picker = vi.fn().mockResolvedValue({ name: "another-folder" });
  vi.stubGlobal("window", { showDirectoryPicker: picker });
  await viewProjectFolderLocation(handle);
  expect(picker).toHaveBeenCalledExactlyOnceWith({ startIn: handle, mode: "read", id: "dlway-project-location" });
  expect(mocks.handle).not.toHaveBeenCalled();
  picker.mockRejectedValue(new DOMException("Cancelled", "AbortError"));
  await expect(viewProjectFolderLocation(handle)).resolves.toBeUndefined();
});

it("surfaces storage failures instead of misreporting a disk project as browser-only", async () => {
  mocks.handle.mockRejectedValue(new Error("IndexedDB unavailable"));
  await expect(readProjectDetails("p")).rejects.toThrow("IndexedDB unavailable");
});
