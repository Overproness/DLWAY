import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach } from "vitest";
import { resetStudioDbHandle } from "../../lib/idb/schema";
import { putDiskHandle, getDiskHandle, deleteDiskHandle } from "../../lib/idb/diskHandles";

// Real FileSystemDirectoryHandle objects are structured-cloneable in a real browser; here we
// only need to prove the key scheme and read/write round-trip, so a plain object stands in.
function fakeHandle(name: string) {
  return { kind: "directory" as const, name };
}

describe("lib/idb/diskHandles", () => {
  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    resetStudioDbHandle();
  });

  it("returns null for a project with no stored handle", async () => {
    expect(await getDiskHandle("proj-1")).toBeNull();
  });

  it("round-trips a handle by project id", async () => {
    const handle = fakeHandle("my-folder");
    await putDiskHandle("proj-1", handle as unknown as FileSystemDirectoryHandle);
    expect(await getDiskHandle("proj-1")).toEqual(handle);
  });

  it("scopes handles per project id", async () => {
    await putDiskHandle("proj-1", fakeHandle("a") as unknown as FileSystemDirectoryHandle);
    await putDiskHandle("proj-2", fakeHandle("b") as unknown as FileSystemDirectoryHandle);
    expect(await getDiskHandle("proj-1")).toEqual(fakeHandle("a"));
    expect(await getDiskHandle("proj-2")).toEqual(fakeHandle("b"));
  });

  it("overwrites an existing handle for the same project", async () => {
    await putDiskHandle("proj-1", fakeHandle("old") as unknown as FileSystemDirectoryHandle);
    await putDiskHandle("proj-1", fakeHandle("new") as unknown as FileSystemDirectoryHandle);
    expect(await getDiskHandle("proj-1")).toEqual(fakeHandle("new"));
  });

  it("deletes a stored handle", async () => {
    await putDiskHandle("proj-1", fakeHandle("a") as unknown as FileSystemDirectoryHandle);
    await deleteDiskHandle("proj-1");
    expect(await getDiskHandle("proj-1")).toBeNull();
  });

  it("deleting a handle for a project that never had one does not throw", async () => {
    await expect(deleteDiskHandle("never-existed")).resolves.toBeUndefined();
  });
});
