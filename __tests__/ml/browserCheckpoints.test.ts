import { describe, expect, it } from "vitest";
import { browserCheckpointDir, browserCheckpointsEnabled, deleteBrowserCheckpoint, deleteProjectCheckpoints, describeSlot, listBrowserCheckpoints, resumableSlot, setBrowserCheckpoints, type DirectoryLike } from "@/lib/ml/browserCheckpoints";

/** A directory tree in memory with just enough of the file-system API. */
class FakeDir implements DirectoryLike {
  dirs = new Map<string, FakeDir>();
  files = new Map<string, { text: string; lastModified: number }>();
  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryLike> {
    let dir = this.dirs.get(name);
    if (!dir) {
      if (!options?.create) throw new DOMException("not found", "NotFoundError");
      dir = new FakeDir();
      this.dirs.set(name, dir);
    }
    return dir;
  }
  async getFileHandle(name: string) {
    const file = this.files.get(name);
    if (!file) throw new DOMException("not found", "NotFoundError");
    return { getFile: async () => ({ size: file.text.length, lastModified: file.lastModified, text: async () => file.text }) };
  }
  async removeEntry(name: string) {
    if (!this.dirs.delete(name) && !this.files.delete(name)) throw new DOMException("not found", "NotFoundError");
  }
  async *entries(): AsyncIterable<[string, { kind: "file" | "directory" }]> {
    for (const name of this.dirs.keys()) yield [name, { kind: "directory" }];
    for (const name of this.files.keys()) yield [name, { kind: "file" }];
  }
}

async function save(root: FakeDir, project: string, model: string, epoch: number, total: number, at: number) {
  const dir = (await browserCheckpointDir(project, async () => root)) as FakeDir;
  const slot = (await dir.getDirectoryHandle(model, { create: true })) as FakeDir;
  slot.files.set("latest.json", { text: JSON.stringify({ weightDataBase64: "AAAA", trainingState: { epoch, totalEpochs: total, metrics: {}, optimizerNote: "weights-and-topology-only" } }), lastModified: at });
}

describe("checkpoint slots in this browser", () => {
  it("keeps a project's slots apart from another project's, under one directory", async () => {
    const root = new FakeDir();
    await save(root, "p1", "fashion-cnn", 7, 20, 1000);
    await save(root, "p2", "other", 3, 5, 2000);
    expect((await listBrowserCheckpoints("p1", async () => root)).map((s) => s.name)).toEqual(["fashion-cnn"]);
    expect((await listBrowserCheckpoints("p2", async () => root)).map((s) => s.name)).toEqual(["other"]);
    expect([...root.dirs.keys()]).toEqual(["dlway-checkpoints"]);
  });

  it("reads the epoch a run stopped at, newest first", async () => {
    const root = new FakeDir();
    await save(root, "p", "old", 2, 10, 1000);
    await save(root, "p", "new", 7, 20, 5000);
    const slots = await listBrowserCheckpoints("p", async () => root);
    expect(slots.map((s) => [s.name, s.epoch, s.totalEpochs, s.finished])).toEqual([["new", 7, 20, false], ["old", 2, 10, false]]);
    expect(slots[0].bytes).toBeGreaterThan(20);
  });

  it("offers Resume only for a run that stopped before its last epoch", async () => {
    const root = new FakeDir();
    await save(root, "p", "stopped", 7, 20, 1000);
    await save(root, "p", "done", 20, 20, 1000);
    const slots = await listBrowserCheckpoints("p", async () => root);
    expect(resumableSlot(slots, "stopped")).toMatchObject({ epoch: 7, totalEpochs: 20 });
    expect(resumableSlot(slots, "done")).toBeNull();
    expect(resumableSlot(slots, "never-trained")).toBeNull();
  });

  it("ignores a slot whose save was cut off, rather than failing the list", async () => {
    const root = new FakeDir();
    await save(root, "p", "good", 4, 8, 1000);
    const dir = (await browserCheckpointDir("p", async () => root)) as FakeDir;
    const broken = (await dir.getDirectoryHandle("broken", { create: true })) as FakeDir;
    broken.files.set("latest.json", { text: '{"weightDataBase64": "AAA', lastModified: 1 });
    (await dir.getDirectoryHandle("empty", { create: true }));
    expect((await listBrowserCheckpoints("p", async () => root)).map((s) => s.name)).toEqual(["good"]);
  });

  it("discards a slot, and only that one", async () => {
    const root = new FakeDir();
    await save(root, "p", "a", 1, 5, 1);
    await save(root, "p", "b", 2, 5, 2);
    expect(await deleteBrowserCheckpoint("p", "a", async () => root)).toBe(true);
    expect((await listBrowserCheckpoints("p", async () => root)).map((s) => s.name)).toEqual(["b"]);
    expect(await deleteBrowserCheckpoint("p", "a", async () => root)).toBe(false);
  });

  it("removes a deleted project's slots and nobody else's", async () => {
    const root = new FakeDir();
    await save(root, "gone", "m", 1, 5, 1);
    await save(root, "kept", "m", 1, 5, 1);
    await deleteProjectCheckpoints("gone", async () => root);
    expect(await listBrowserCheckpoints("gone", async () => root)).toEqual([]);
    expect((await listBrowserCheckpoints("kept", async () => root)).map((s) => s.name)).toEqual(["m"]);
    // Nothing kept at all is not an error.
    await expect(deleteProjectCheckpoints("x", async () => new FakeDir())).resolves.toBeUndefined();
  });

  it("is simply unavailable where the browser has no private file storage", async () => {
    const none = async () => {
      throw new Error("no storage");
    };
    expect(await browserCheckpointDir("p", none)).toBeNull();
    expect(await listBrowserCheckpoints("p", none)).toEqual([]);
    expect(await deleteBrowserCheckpoint("p", "a", none)).toBe(false);
  });

  it("is on unless the person turns it off, and says what a slot holds", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(browserCheckpointsEnabled(storage)).toBe(true);
    expect(setBrowserCheckpoints(false, storage)).toBe(true);
    expect(browserCheckpointsEnabled(storage)).toBe(false);
    setBrowserCheckpoints(true, storage);
    expect(browserCheckpointsEnabled(storage)).toBe(true);
    expect(describeSlot({ name: "m", epoch: 7, totalEpochs: 20, bytes: 3 * 1024 * 1024, savedAt: 0, finished: false }, 5 * 60000)).toBe("epoch 7 of 20 · 3.0 MB · 5 min ago");
  });
});
