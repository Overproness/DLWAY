import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { installOpfsShim, resetOpfsShim, uninstallOpfsShim } from "./opfsShim";
import { storeBlob, getBlob, deleteBlob, blobSize, listBlobs, isOPFSAvailable } from "../../lib/dataHub/storage";

describe("opfsShim + lib/dataHub/storage.ts", () => {
  beforeEach(() => {
    installOpfsShim();
  });

  afterEach(() => {
    uninstallOpfsShim();
  });

  it("reports OPFS as available once installed", async () => {
    expect(await isOPFSAvailable()).toBe(true);
  });

  it("round-trips a stored blob via the real streaming storeBlob()", async () => {
    const file = new File(["hello world"], "test.txt", { type: "text/plain" });
    await storeBlob("dataset-1", file);

    const back = await getBlob("dataset-1");
    expect(back).not.toBeNull();
    expect(await back!.text()).toBe("hello world");
    expect(await blobSize("dataset-1")).toBe("hello world".length);
  });

  it("returns null for a missing key", async () => {
    expect(await getBlob("does-not-exist")).toBeNull();
  });

  it("deletes a stored blob", async () => {
    await storeBlob("to-delete", new File(["x"], "x.txt"));
    await deleteBlob("to-delete");
    expect(await getBlob("to-delete")).toBeNull();
  });

  it("deleteBlob on a missing key does not throw", async () => {
    await expect(deleteBlob("never-existed")).resolves.toBeUndefined();
  });

  it("lists all stored blobs with sizes", async () => {
    await storeBlob("a", new File(["12345"], "a"));
    await storeBlob("b", new File(["1234567890"], "b"));

    const entries = await listBlobs();
    const byKey = Object.fromEntries(entries.map((e) => [e.key, e.size]));
    expect(byKey).toEqual({ a: 5, b: 10 });
  });

  it("resetOpfsShim wipes prior state", async () => {
    await storeBlob("persisted", new File(["x"], "x"));
    resetOpfsShim();
    expect(await getBlob("persisted")).toBeNull();
  });
});
