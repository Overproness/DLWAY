import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { resetStudioDbHandle } from "../../../lib/idb/schema";

async function freshOpfs() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  resetStudioDbHandle();
  vi.resetModules();
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const legacyStorage = await import("../../../lib/dataHub/storage");
  return { opfs, legacyStorage };
}

describe("lib/dataHub/storage/opfs.ts", () => {
  beforeEach(() => {
    installOpfsShim();
  });

  afterEach(() => {
    uninstallOpfsShim();
  });

  it("putBlob streams content in and getBlobByHash reads the same content back", async () => {
    const { opfs } = await freshOpfs();
    const file = new File(["hello world"], "a.txt", { type: "text/plain" });
    const stored = await opfs.putBlob("proj-1", file);

    expect(stored.deduped).toBe(false);
    expect(stored.size).toBe(11);
    expect(stored.hash).toMatch(/^sha256-[0-9a-f]{64}$/);

    const back = await opfs.getBlobByHash("proj-1", stored.hash);
    expect(back).not.toBeNull();
    expect(await back!.text()).toBe("hello world");
  });

  it("getBlobHandle resolves a real handle for a stored blob", async () => {
    const { opfs } = await freshOpfs();
    const stored = await opfs.putBlob("proj-1", new File(["x"], "a.txt"));
    const handle = await opfs.getBlobHandle("proj-1", stored.hash);
    expect(handle).not.toBeNull();
    expect(await (await handle!.getFile()).text()).toBe("x");
  });

  it("getBlobByHash returns null for an unknown hash", async () => {
    const { opfs } = await freshOpfs();
    expect(await opfs.getBlobByHash("proj-1", "sha256-doesnotexist")).toBeNull();
  });

  it("dedupes identical content within a project: second putBlob reuses the first's opfsKey and bumps refCount", async () => {
    const { opfs } = await freshOpfs();
    const a = await opfs.putBlob("proj-1", new File(["same content"], "a.txt"));
    const b = await opfs.putBlob("proj-1", new File(["same content"], "b.txt"));

    expect(a.hash).toBe(b.hash);
    expect(b.deduped).toBe(true);
    expect(b.opfsKey).toBe(a.opfsKey);

    // Only ONE physical file should exist under this project's blobs/ dir.
    const root = await navigator.storage.getDirectory();
    const dlway = await root.getDirectoryHandle("dlway");
    const projects = await dlway.getDirectoryHandle("projects");
    const proj = await projects.getDirectoryHandle("proj-1");
    const blobsDir = await proj.getDirectoryHandle("blobs");
    const names: string[] = [];
    for await (const [name] of blobsDir as unknown as AsyncIterable<[string, unknown]>) names.push(name);
    expect(names).toEqual([a.opfsKey]);
  });

  it("a File marked as a stored blob is taken as another reference to it, without being read or written again; a clone or another project's is stored normally", async () => {
    const { opfs } = await freshOpfs();
    const first = await opfs.putBlob("proj-1", new File(["downloaded bytes"], "d.bin"));
    const back = (await opfs.getBlobByHash("proj-1", first.hash))!;
    const marked = opfs.markStoredFile(new File([back], "d.bin"), "proj-1", first.hash);
    const readSpy = vi.spyOn(marked, "stream");
    const progress: number[] = [];
    const again = await opfs.putBlob("proj-1", marked, { onProgress: (n) => progress.push(n) });
    expect(again).toEqual({ hash: first.hash, opfsKey: first.opfsKey, size: first.size, deduped: true });
    expect(readSpy).not.toHaveBeenCalled();
    expect(progress).toEqual([first.size]);
    const { openStudioDb } = await import("../../../lib/idb/schema");
    const { get } = await import("../../../lib/idb/db");
    expect((await get<{ refCount: number }>(await openStudioDb(), "blobs", ["proj-1", first.hash]))?.refCount).toBe(2);

    // the mark is for one project, and for that File object only
    const elsewhere = await opfs.putBlob("proj-2", marked);
    expect(elsewhere.deduped).toBe(false);
    const copy = await opfs.putBlob("proj-1", new File([marked], "copy.bin"));
    expect(copy).toMatchObject({ hash: first.hash, deduped: true });
  });

  it("stores the bytes again when the row is there but its file is gone, so importing again mends it", async () => {
    const { opfs } = await freshOpfs();
    const a = await opfs.putBlob("proj-1", new File(["kept bytes"], "a.txt"));
    const root = await navigator.storage.getDirectory();
    const blobsDir = await (await (await (await root.getDirectoryHandle("dlway")).getDirectoryHandle("projects")).getDirectoryHandle("proj-1")).getDirectoryHandle("blobs");
    await blobsDir.removeEntry(a.opfsKey); // the files went, the database stayed
    expect(await opfs.getBlobByHash("proj-1", a.hash)).toBeNull();

    const b = await opfs.putBlob("proj-1", new File(["kept bytes"], "b.txt"));
    expect(b.hash).toBe(a.hash);
    expect(b.deduped).toBe(false);
    expect(b.opfsKey).not.toBe(a.opfsKey);
    expect(await (await opfs.getBlobByHash("proj-1", a.hash))!.text()).toBe("kept bytes");
  });

  it("different content never dedupes, even if written by the same project", async () => {
    const { opfs } = await freshOpfs();
    const a = await opfs.putBlob("proj-1", new File(["content A"], "a.txt"));
    const b = await opfs.putBlob("proj-1", new File(["content B"], "b.txt"));
    expect(a.hash).not.toBe(b.hash);
    expect(b.deduped).toBe(false);
  });

  it("keeps two projects' blobs isolated even with identical content and no cross-project dedup", async () => {
    const { opfs } = await freshOpfs();
    const a = await opfs.putBlob("proj-1", new File(["shared text"], "a.txt"));
    const b = await opfs.putBlob("proj-2", new File(["shared text"], "a.txt"));
    expect(a.hash).toBe(b.hash); // same content -> same hash
    expect(b.deduped).toBe(false); // but proj-2 has never seen this hash before, so no dedup
    expect(a.opfsKey).not.toBe(b.opfsKey); // physically separate files
  });

  it("resolves a legacy-<opfsKey> hash by lazily adopting it from the flat dlway-datasets/ root", async () => {
    const { opfs, legacyStorage } = await freshOpfs();
    await legacyStorage.storeBlob("dataset-legacy1", new File(["legacy content"], "x"));

    const back = await opfs.getBlobByHash("proj-1", "legacy-dataset-legacy1");
    expect(back).not.toBeNull();
    expect(await back!.text()).toBe("legacy content");

    const handle = await opfs.getBlobHandle("proj-1", "legacy-dataset-legacy1");
    expect(await (await handle!.getFile()).text()).toBe("legacy content");
  });

  it("returns null for a legacy hash whose underlying flat blob doesn't actually exist", async () => {
    const { opfs } = await freshOpfs();
    expect(await opfs.getBlobByHash("proj-1", "legacy-never-stored")).toBeNull();
  });

  it("retainBlob and releaseBlob adjust refCount, clamped at 0", async () => {
    const { opfs } = await freshOpfs();
    const stored = await opfs.putBlob("proj-1", new File(["x"], "a.txt"));
    await opfs.retainBlob("proj-1", stored.hash);
    await opfs.retainBlob("proj-1", stored.hash);
    // refCount now 3 (1 initial + 2 retains) — release it back down past zero.
    await opfs.releaseBlob("proj-1", stored.hash);
    await opfs.releaseBlob("proj-1", stored.hash);
    await opfs.releaseBlob("proj-1", stored.hash);
    await opfs.releaseBlob("proj-1", stored.hash); // one extra release past 0

    // Still resolvable — releaseBlob never deletes, only gcProject does.
    expect(await opfs.getBlobByHash("proj-1", stored.hash)).not.toBeNull();

    const result = await opfs.gcProject("proj-1");
    expect(result.deletedKeys).toEqual([stored.opfsKey]);
    expect(await opfs.getBlobByHash("proj-1", stored.hash)).toBeNull();
  });

  it("gcProject leaves a blob with a positive refCount alone", async () => {
    const { opfs } = await freshOpfs();
    const stored = await opfs.putBlob("proj-1", new File(["kept"], "a.txt"));
    const result = await opfs.gcProject("proj-1");
    expect(result.deletedKeys).toEqual([]);
    expect(await opfs.getBlobByHash("proj-1", stored.hash)).not.toBeNull();
  });

  it("gcProject's reconciliation sweep deletes a physically-orphaned file with no tracking row", async () => {
    const { opfs } = await freshOpfs();
    // Simulate the crash-between-write-and-IDB-put case: write directly into the project's
    // blobs/ dir without ever creating a tracking row.
    const root = await navigator.storage.getDirectory();
    const dlway = await root.getDirectoryHandle("dlway", { create: true });
    const projects = await dlway.getDirectoryHandle("projects", { create: true });
    const proj = await projects.getDirectoryHandle("proj-1", { create: true });
    const blobsDir = await proj.getDirectoryHandle("blobs", { create: true });
    const orphanHandle = await blobsDir.getFileHandle("orphan-uuid", { create: true });
    const writable = await orphanHandle.createWritable();
    const writer = writable.getWriter();
    await writer.write(new TextEncoder().encode("orphaned bytes"));
    await writer.close();

    const result = await opfs.gcProject("proj-1");
    expect(result.deletedKeys).toEqual(["orphan-uuid"]);
    expect(result.freedBytes).toBe("orphaned bytes".length);
  });

  it("gcProject drops a legacy row at refCount 0 without touching the shared flat blob", async () => {
    const { opfs, legacyStorage } = await freshOpfs();
    await legacyStorage.storeBlob("dataset-shared", new File(["shared legacy content"], "x"));
    await opfs.getBlobByHash("proj-1", "legacy-dataset-shared"); // lazily adopts, refCount 1
    await opfs.releaseBlob("proj-1", "legacy-dataset-shared"); // refCount 0

    const result = await opfs.gcProject("proj-1");
    expect(result.deletedKeys).toEqual([]); // legacy bytes are never in deletedKeys — not touched

    // The shared flat blob must still be readable directly (sweepOrphanedBlobs owns its lifecycle).
    const stillThere = await legacyStorage.getBlob("dataset-shared");
    expect(stillThere).not.toBeNull();
    expect(await stillThere!.text()).toBe("shared legacy content");

    // But this project's tracking row for it is gone — a fresh touch re-adopts from scratch.
    const readopted = await opfs.getBlobByHash("proj-1", "legacy-dataset-shared");
    expect(readopted).not.toBeNull();
  });

  it("deleteProjectBlobs removes the whole project tree in one call", async () => {
    const { opfs } = await freshOpfs();
    await opfs.putBlob("proj-1", new File(["x"], "a.txt"));
    await opfs.deleteProjectBlobs("proj-1");
    // Re-creating fresh state after deletion should not find the old blob.
    const root = await navigator.storage.getDirectory();
    const dlway = await root.getDirectoryHandle("dlway", { create: true });
    const projects = await dlway.getDirectoryHandle("projects", { create: true });
    let hasProj1 = false;
    for await (const [name] of projects as unknown as AsyncIterable<[string, unknown]>) {
      if (name === "proj-1") hasProj1 = true;
    }
    expect(hasProj1).toBe(false);
  });

  it("deleteProjectBlobs on a project with no blobs at all does not throw", async () => {
    const { opfs } = await freshOpfs();
    await expect(opfs.deleteProjectBlobs("never-existed")).resolves.toBeUndefined();
  });

  it("openScratch returns a writable per-project scratch directory", async () => {
    const { opfs } = await freshOpfs();
    const scratch = await opfs.openScratch("proj-1");
    const handle = await scratch.getFileHandle("temp.bin", { create: true });
    const writable = await handle.createWritable();
    const writer = writable.getWriter();
    await writer.write(new TextEncoder().encode("scratch data"));
    await writer.close();
    expect(await (await handle.getFile()).text()).toBe("scratch data");
  });

  it("storageEstimate returns the shim's numbers without throwing", async () => {
    const { opfs } = await freshOpfs();
    const estimate = await opfs.storageEstimate();
    expect(estimate).toEqual({ usage: 0, quota: 1024 * 1024 * 1024, persisted: true });
  });

  it("canUseOpfs reports true once the shim is installed", async () => {
    const { opfs } = await freshOpfs();
    expect(opfs.canUseOpfs()).toBe(true);
  });
});
